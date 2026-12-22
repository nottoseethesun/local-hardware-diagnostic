"use strict";

/**
 * @file tests/helpers/fan-scene.js
 * @description What the tests of `bin/diagnose-fans.sh` share. That
 *   script says why the laptop's fans are running. This file gives the
 *   tests a made-up laptop for the script, called a scene. `runFans` runs
 *   the script against a scene, in a sandbox (`tests/helpers/sandbox.js`).
 *
 *   The script reads the system's own files under `/proc` and `/sys`. A
 *   test cannot have the computer's own counters and sensors say what it
 *   needs. So `runFans` writes two made-up copies of those files into the
 *   sandbox, from the scene. `fan-before/` is for the start of the watch,
 *   and `fan-after/` for its end. A link, `fan-now`, points at the first.
 *
 *   The script keeps those files' folders in two variables, `PROC_ROOT`
 *   and `SYS_ROOT`. A small script in the sandbox reads
 *   `bin/diagnose-fans.sh` in with `source`. It points the two variables
 *   at `fan-now/proc` and `fan-now/sys`. Then it calls the script's
 *   `main`, as the script's own last lines do.
 *
 *   The stand-in for `sleep` returns at once, and points the link at
 *   `fan-after/`. So the script reads the sensors once from `fan-before/`,
 *   before its first sleep. After each sleep, it reads them from
 *   `fan-after/`. The watch thus ends at its first second, and no test
 *   waits a real one.
 *
 *   `tests/helpers/fan-laptop.js` writes the made-up files from the scene.
 *   The stand-ins for the commands that ask the system answer from the
 *   scene too. These are `system76-power`, `powerprofilesctl`,
 *   `nvidia-smi` and `journalctl`. A test plays `powerprofilesctl` only
 *   when it names it among its stand-ins.
 *   In every sandbox, the clock reads 2026-03-14 13:05:44, which names the
 *   report.
 *
 *   It is a file of its own because two test files use it. They are
 *   `tests/diagnose-fans.test.js` and
 *   `tests/diagnose-fans-reasons.test.js`.
 */

const fs = require("node:fs");
const path = require("node:path");
const { put, writeLaptop } = require("./fan-laptop");
const { makeSandbox } = require("./sandbox");

/** The script under test. */
const SCRIPT = path.join(__dirname, "..", "..", "bin", "diagnose-fans.sh");

/** The commands the script runs that a sandbox plays with the stand-in. */
const STAND_INS = [
  "date",
  "id",
  "journalctl",
  "nvidia-smi",
  "sleep",
  "system76-power",
];

/** The system tools the script and the stand-in run for real. */
const REAL_TOOLS = [
  "awk",
  "cat",
  "find",
  "getconf",
  "getopt",
  "grep",
  "ln",
  "mkdir",
  "readlink",
  "sort",
  "tee",
  "timeout",
];

/** The report's path below the home folder, at the sandbox's time. */
const REPORT = "logs/fans/2026-03-14-130544-diagnose-fans.txt";

/** The control group of the user's own services, as the system names it. */
const USER = "/user.slice/user-1000.slice/user@1000.service";

/** A terminal tab's control group. Its ID must not reach the report. */
const TAB = `${USER}/app.slice/app-org.gnome.Terminal.slice/vte-spawn-0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.scope`;

/**
 * The computer's name in the made-up system log. It must not reach the
 * report.
 */
const HOST = "host-7f3a";

/** A file named in the made-up system log. It must not reach the report. */
const LOGGED_FILE = "/home/someone/Documents/secret.txt";

/** What `nvidia-smi pmon` prints over three seconds, in the scene. */
const PMON = [
  "# gpu         pid   type     sm    mem    enc    dec    jpg    ofa    command",
  "# Idx           #    C/G      %      %      %      %      %      %    name",
  ...[36, 30, 33].flatMap((xorg, second) => [
    `    0       1500     G     ${xorg}     14      -      -      -      -    Xorg`,
    `    0       2000     G      ${second === 1 ? 9 : 6}      2      -      -      -      -    gnome-shell`,
    "    0       4300     G      3      1      -      -      -      -    Web Content",
    "    0       4242     G      -      -      -      -      -      -    browser",
  ]),
  "",
].join("\n");

/**
 * Lines of the made-up system log, in the form `journalctl -o short-unix`
 * gives them.
 * @param {number} count  How many lines.
 * @param {string} writer  The program's name and process ID, as the log
 *   gives them, such as `file-indexer[7000]`.
 * @param {string} message  The text of each line.
 * @returns {string}
 */
function logLines(count, writer, message) {
  return Array.from(
    { length: count },
    (_, i) => `${1773493000 + i}.000001 ${HOST} ${writer}: ${message}\n`,
  ).join("");
}

/**
 * A process in a scene.
 * @typedef {object} Process
 * @property {number} pid  Its ID.
 * @property {string} comm  Its program's name.
 * @property {string} group  Its control group's path, `/` for a thread
 *   of the kernel.
 * @property {Array<number|null>} ticks  The processor ticks it has used
 *   at the watch's start and at its end. Each is null when it is not
 *   running then.
 * @property {number} [start]  When it started, in ticks since the laptop
 *   started. 1000 when left out.
 * @property {boolean} [kernel]  Whether it is a thread of the kernel.
 */

/**
 * A laptop that is warm and busy. It has every reason for the fans but
 * two: a charging battery and busy disks. Each pair of numbers holds the
 * value at the watch's start, then at its end. Temperatures are in
 * thousandths of a °C, as the system gives them. Speeds are in kHz.
 * @returns {object}  A new scene, which a test may change before running.
 */
function busyScene() {
  return {
    threads: 8,
    uptime: [100000, 100020],
    cpu: [
      [10000, 20000, 5000, 300000, 1000, 100, 200, 0],
      [10800, 22400, 5480, 312000, 1160, 180, 280, 0],
    ],
    throttleMs: [18000000, 18002000],
    disks: [
      {
        name: "nvme0n1",
        read: [1000000, 1004000],
        written: [2000000, 2560000],
      },
      { name: "nvme0n1p1", read: [500000, 900000], written: [1e6, 9e6] },
      { name: "loop0", read: [100, 90000], written: [0, 0] },
      { name: "sda", read: [300, 300], written: [400, 400] },
    ],
    groups: {
      "/": [1e12, 1e12 + 4e7],
      "/init.scope": [5e6, 5e6],
      "/system.slice": [2e7, 2.04e7],
      "/system.slice/systemd-journald.service": [9e6, 9.4e6],
      "/user.slice": [1e9, 1.04e9],
      "/user.slice/user-1000.slice": [1e9, 1.04e9],
      "/user.slice/user-1000.slice/session-2.scope": [5e7, 5.1e7],
      [USER]: [9e8, 9.4e8],
      [`${USER}/init.scope`]: [1e6, 1e6],
      [`${USER}/session.slice`]: [8e7, 8.2e7],
      [`${USER}/session.slice/org.gnome.Shell@x11.service`]: [8e7, 8.2e7],
      [`${USER}/app.slice`]: [5e8, 5.4e8],
      [`${USER}/app.slice/app-gnome-browser-4242.scope`]: [4e8, 4.22e8],
      [`${USER}/app.slice/app-flatpak-org.example.Chat-5000.scope`]: [
        7e7, 7.8e7,
      ],
      [`${USER}/app.slice/app-flatpak-org.example.Chat-5100.scope`]: [
        1e7, 1.2e7,
      ],
      [`${USER}/app.slice/app-gnome-tray\\x2dclock-7000.scope`]: [1e6, 1.8e6],
      [`${USER}/app.slice/app-org.gnome.Terminal.slice`]: [3e7, 3.3e7],
      [TAB]: [3e7, 3.3e7],
      [`${USER}/app.slice/app-dbus\\x2d:1.4\\x2dorg.example.Sync.slice`]: [
        1e6, 1.2e6,
      ],
      [`${USER}/app.slice/app-dbus\\x2d:1.4\\x2dorg.example.Sync.slice/dbus-:1.4-org.example.Sync@0.service`]:
        [1e6, 1.2e6],
    },
    processes: [
      { pid: 1, comm: "systemd", group: "/init.scope", ticks: [500, 500] },
      { pid: 2, comm: "kthreadd", group: "/", ticks: [10, 10], kernel: true },
      {
        pid: 20,
        comm: "kworker/0:1",
        group: "/",
        ticks: [1000, 1060],
        kernel: true,
      },
      {
        pid: 800,
        comm: "systemd-journal",
        group: "/system.slice/systemd-journald.service",
        ticks: [900, 940],
      },
      {
        pid: 1500,
        comm: "Xorg",
        group: "/user.slice/user-1000.slice/session-2.scope",
        ticks: [5000, 5100],
      },
      {
        pid: 2000,
        comm: "gnome-shell",
        group: `${USER}/session.slice/org.gnome.Shell@x11.service`,
        ticks: [8000, 8200],
      },
      {
        pid: 4242,
        comm: "browser",
        group: `${USER}/app.slice/app-gnome-browser-4242.scope`,
        ticks: [10000, 10600],
      },
      {
        pid: 4300,
        comm: "Web Content",
        group: `${USER}/app.slice/app-gnome-browser-4242.scope`,
        ticks: [30000, 31600],
      },
      {
        pid: 5000,
        comm: "chat-app",
        group: `${USER}/app.slice/app-flatpak-org.example.Chat-5000.scope`,
        ticks: [7000, 7800],
      },
      {
        pid: 5100,
        comm: "chat-app",
        group: `${USER}/app.slice/app-flatpak-org.example.Chat-5100.scope`,
        ticks: [1000, 1200],
      },
      { pid: 6000, comm: "bash", group: TAB, ticks: [3000, 3100] },
      { pid: 6001, comm: "make", group: TAB, ticks: [2000, null] },
      { pid: 6001, comm: "ld", group: TAB, ticks: [null, 40], start: 10000800 },
      {
        pid: 9000,
        comm: "cc1",
        group: TAB,
        ticks: [null, 200],
        start: 10000500,
      },
      {
        pid: 7000,
        comm: "tray-clock",
        group: `${USER}/app.slice/app-gnome-tray\\x2dclock-7000.scope`,
        ticks: [100, 180],
      },
      {
        pid: 7100,
        comm: "sync-agent",
        group: `${USER}/app.slice/app-dbus\\x2d:1.4\\x2dorg.example.Sync.slice/dbus-:1.4-org.example.Sync@0.service`,
        ticks: [50, 70],
      },
    ],
    fans: [
      { label: "CPU fan", rpm: [5800, 6000], pwm: [220, 230] },
      { label: "GPU fan", rpm: [6400, 6400], pwm: [235, 235] },
    ],
    fanTemps: [
      { label: "CPU temp", milli: [84000, 84000] },
      { label: "GPU temp", milli: [68000, 68000] },
    ],
    packageTemp: [81000, 95000],
    packageCrit: 100000,
    tccOffset: 8,
    speeds: [Array(8).fill(1000000), [5000000, ...Array(7).fill(1500000)]],
    topSpeeds: [5800000, ...Array(7).fill(4100000)],
    parts: [
      {
        dir: "hwmon2",
        name: "spd5118",
        milli: [72000, 72000],
        max: 55000,
        crit: 85000,
      },
      {
        dir: "hwmon3",
        name: "nvme",
        device: "nvme0",
        label: "Composite",
        milli: [47000, 47000],
        max: 81850,
        crit: 84850,
      },
      {
        dir: "hwmon3",
        name: "nvme",
        device: "nvme0",
        label: "Sensor 2",
        sensor: 3,
        milli: [73000, 73000],
        max: 65261850,
      },
      { dir: "hwmon4", name: "r8169_0_300:00", milli: [69600, 69600] },
      {
        dir: "hwmon5",
        name: "hid_HIDSERIAL123_battery_1",
        milli: [61000, 61000],
      },
      { dir: "hwmon6", name: "iwlwifi_1", unreadable: true },
      { dir: "hwmon7", name: "acpitz", milli: [45000, 45000] },
    ],
    noTurbo: 0,
    maxPerfPct: 100,
    epp: "balance_performance",
    platformProfile: "balanced",
    gpuStatus: "active",
    screens: [
      {
        card: "card1",
        connector: "DP-1",
        status: "connected",
        enabled: "enabled",
      },
      {
        card: "card1",
        connector: "eDP-1",
        status: "connected",
        enabled: "disabled",
      },
      {
        card: "card1",
        connector: "HDMI-A-1",
        status: "disconnected",
        enabled: "disabled",
      },
      {
        card: "card2",
        connector: "HDMI-A-3",
        status: "connected",
        enabled: "disabled",
      },
    ],
    drivers: { card1: "i915", card2: "nvidia" },
    lid: "closed",
    acOnline: 1,
    battery: { capacity: 92, status: "Not charging" },
    profileText: "Power Profile: Balanced\nCPU: 0% - 100%, Turbo\n",
    powerProfilesText: "balanced\n",
    graphicsText: "nvidia\n",
    nvidiaQuery: "NVIDIA Laptop GPU, P0, 31.68, 54, 2670, 3105, 68\n",
    pmon: PMON,
    journal:
      logLines(
        1500,
        "file-indexer[7000]",
        `(file-indexer:7000): GLib-GIO-CRITICAL **: assertion failed on ${LOGGED_FILE}`,
      ) +
      logLines(
        20,
        "kernel",
        "usb 1-6: reset high-speed USB device number 4 using xhci_hcd",
      ) +
      logLines(10, "systemd[1]", "Started a made-up service."),
  };
}

/**
 * A laptop in which nothing stands out as a reason for the fans. It is
 * cool and nearly idle, with its NVIDIA card asleep and its lid open.
 * @returns {object}  A new scene.
 */
function quietScene() {
  const scene = busyScene();
  scene.cpu[1] = [10080, 20080, 5040, 315760, 1040, 100, 200, 0];
  scene.throttleMs = [100000, 100000];
  for (const process of scene.processes) {
    if (process.ticks[1] !== null) process.ticks[1] = process.ticks[0] ?? 0;
  }
  for (const usage of Object.values(scene.groups)) usage[1] = usage[0];
  scene.groups[`${USER}/app.slice/app-gnome-browser-4242.scope`][1] += 1e6;
  scene.disks[0].written[1] = scene.disks[0].written[0] + 4000;
  scene.fans = [
    { label: "CPU fan", rpm: [2500, 2500], pwm: [77, 77] },
    { label: "GPU fan", rpm: [2400, 2400], pwm: [77, 77] },
  ];
  scene.fanTemps = [
    { label: "CPU temp", milli: [52000, 52000] },
    { label: "GPU temp", milli: [45000, 45000] },
  ];
  scene.packageTemp = [50000, 55000];
  scene.speeds = [Array(8).fill(800000), Array(8).fill(900000)];
  scene.parts = scene.parts.map((part) =>
    part.milli ? { ...part, milli: [45000, 45000] } : part,
  );
  scene.gpuStatus = "suspended";
  scene.graphicsText = "hybrid\n";
  scene.lid = "open";
  scene.journal = logLines(30, "systemd[1]", "Started a made-up service.");
  return scene;
}

/**
 * What one run of `bin/diagnose-fans.sh` gave.
 * @typedef {object} FanRun
 * @property {number|null} status  The exit status.
 * @property {string} stdout  What it printed to standard output.
 * @property {string} stderr  What it printed to standard error.
 * @property {string[]} calls  Every call a stand-in recorded, in order.
 * @property {string[]} saved  The files it left under its home folder.
 * @property {string|null} report  The text of the report it saved, or
 *   null when it saved none.
 */

/**
 * Makes a sandbox with the stand-ins and tools that the script needs.
 * @param {string[]} [standIns]  The commands to play with the stand-in.
 *   `STAND_INS` when left out.
 * @returns {import("./sandbox").Sandbox}
 */
function makeFanSandbox(standIns = STAND_INS) {
  return makeSandbox({
    purpose: "diagnose-fans",
    standIns,
    realTools: REAL_TOOLS,
  });
}

/**
 * Runs `bin/diagnose-fans.sh` in a new sandbox.
 * @param {object} [setup]
 * @param {string[]} [setup.args]  The script's arguments.
 * @param {object} [setup.scene]  The made-up laptop, `busyScene()` when
 *   left out. With null, the script's file itself is run. That suits a
 *   test whose run ends before it reads the laptop.
 * @param {string[]} [setup.standIns]  The commands to play with the
 *   stand-in, `STAND_INS` when left out. A test leaves a command out to
 *   have it seem not installed.
 * @param {string[]} [setup.markers]  Markers to write into the sandbox,
 *   such as `no-journal`.
 * @param {Object<string, string>} [setup.homeFiles]  Files to write
 *   under the home folder before the run, by path.
 * @param {Object<string, string>} [setup.env]  Variables to add to the
 *   run's environment.
 * @returns {FanRun}
 */
function runFans(setup = {}) {
  const sandbox = makeFanSandbox(setup.standIns);
  const scene = setup.scene === undefined ? busyScene() : setup.scene;
  for (const marker of setup.markers ?? []) sandbox.write(marker, "");
  for (const [file, text] of Object.entries(setup.homeFiles ?? {})) {
    put(path.join(sandbox.home, file), text);
  }
  let script = SCRIPT;
  if (scene !== null) {
    writeLaptop(path.join(sandbox.dir, "fan-before"), scene, 0);
    writeLaptop(path.join(sandbox.dir, "fan-after"), scene, 1);
    fs.symlinkSync("fan-before", path.join(sandbox.dir, "fan-now"));
    sandbox.write("system76-power-profile.txt", scene.profileText);
    sandbox.write("powerprofilesctl-get.txt", scene.powerProfilesText);
    sandbox.write("system76-power-graphics.txt", scene.graphicsText);
    sandbox.write("nvidia-smi-query.txt", scene.nvidiaQuery);
    sandbox.write("nvidia-smi-pmon.txt", scene.pmon);
    sandbox.write("journal-recent.log", scene.journal);
    sandbox.write(
      "run-fans.sh",
      [
        `source "${SCRIPT}"`,
        'PROC_ROOT="${SANDBOX}/fan-now/proc"',
        'SYS_ROOT="${SANDBOX}/fan-now/sys"',
        'main "$@"',
        "exit $?",
        "",
      ].join("\n"),
    );
    script = path.join(sandbox.dir, "run-fans.sh");
  }
  const result = sandbox.run(script, setup.args ?? [], { env: setup.env });
  const report = path.join(sandbox.home, REPORT);
  return {
    ...result,
    calls: sandbox.calls(),
    saved: sandbox.homeFiles(),
    report: fs.existsSync(report) ? fs.readFileSync(report, "utf8") : null,
  };
}

module.exports = {
  HOST,
  LOGGED_FILE,
  REPORT,
  SCRIPT,
  TAB,
  busyScene,
  makeFanSandbox,
  quietScene,
  runFans,
};
