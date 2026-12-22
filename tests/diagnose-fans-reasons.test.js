"use strict";

/**
 * @file tests/diagnose-fans-reasons.test.js
 * @description Tests of what `bin/diagnose-fans.sh` says of the laptop it
 *   watched. That script says why the laptop's fans are running. These
 *   tests check the measurements in its report. They also check the
 *   reasons it gives for the fans, and their order. The script's options,
 *   and what it asks the system, are tested in
 *   `tests/diagnose-fans.test.js`.
 *
 *   Each test runs the script in a sandbox, against a made-up laptop
 *   (`tests/helpers/fan-scene.js`). The laptop's numbers make every figure
 *   in the report easy to work out by hand. The watch lasts 20 seconds. In
 *   that time, a process that used 2,000 more processor ticks kept one
 *   thread busy. So did a control group that used 20,000,000 more
 *   microseconds.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { busyScene, quietScene, runFans } = require("./helpers/fan-scene");

/**
 * The lines of one section of a report. They run from its heading to the
 * blank line that ends it.
 * @param {string} report  The report.
 * @param {string} heading  How the section's heading starts.
 * @returns {string[]}
 */
function section(report, heading) {
  const start = report.indexOf(`\n${heading}`);
  assert.notEqual(start, -1, `the report has no section ${heading}`);
  const end = report.indexOf("\n\n", start + 1);
  return report.slice(start + 1, end === -1 ? undefined : end).split("\n");
}

/**
 * The first line of each reason the report gives, in order.
 * @param {string} report  The report.
 * @returns {string[]}
 */
function reasons(report) {
  return report.split("\n").filter((line) => /^\d+\. /.test(line));
}

/**
 * One reason the report gives, with what could help, as one line of text.
 * @param {string} report  The report.
 * @param {number} number  The reason's number.
 * @returns {string}
 */
function reason(report, number) {
  const start = report.indexOf(`\n${number}. `);
  assert.notEqual(start, -1, `the report has no reason ${number}`);
  const end = report.indexOf("\n\n", start + 1);
  return report
    .slice(start + 1, end)
    .split("\n")
    .map((line) => line.trim())
    .join(" ");
}

describe("diagnose-fans.sh, what it measured", () => {
  const run = runFans();

  it("ends with exit status 0 and saves the report", () => {
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.notEqual(run.report, null);
  });

  it("gives each fan's lowest, average and highest speed, its share of full speed, and the temperatures it follows", () => {
    assert.deepEqual(section(run.report, "FANS"), [
      "FANS, over 20.0 seconds (lowest / average / highest)",
      "  CPU fan: 5,800 / 5,990 / 6,000 RPM, at 90% of full speed on average",
      "  GPU fan: 6,400 / 6,400 / 6,400 RPM, at 92% of full speed on average",
      "  The laptop sets their speed from these temperatures: CPU temp 84 / 84 /",
      "    84°C, GPU temp 68 / 68 / 68°C.",
    ]);
  });

  it("gives how busy, fast and hot the processor was, how long heat slowed it, and its settings", () => {
    assert.deepEqual(section(run.report, "PROCESSOR"), [
      "PROCESSOR",
      "  Busy: 1.92 of its 8 threads on average (24.0%): apps 20.0%, the system's own",
      "    work 3.0%, hardware events 1.0%. Waiting for a disk: 1.0%.",
      "  Speed: 1,893 MHz on average, at most 5,000 MHz. Its top speed is 5,800 MHz.",
      "  Temperature: 81 / 94 / 95°C. Heat slows it from 92°C: its critical mark of",
      "    100°C less an offset of 8.",
      "  Slowed by heat: 10% of these 20.0 seconds, and 18% of the time since the",
      "    laptop started 1.2 days ago (5.0 hours).",
      "  Power profile: Balanced. Turbo: on. Top speed allowed: 100%. Its own energy",
      "    setting: balance_performance.",
    ]);
  });

  it("names the busiest apps and services plainly, each with its control groups together and its busiest programs, up to eight", () => {
    assert.deepEqual(section(run.report, "BUSIEST APPS"), [
      "BUSIEST APPS AND SERVICES, in threads kept busy on average",
      "  1.10  browser: Web Content 0.80, browser 0.30",
      "  0.50  org.example.Chat: chat-app 0.50",
      "  0.15  terminal tab: cc1 0.10, bash 0.05, ld 0.02",
      "  0.10  org.gnome.Shell: gnome-shell 0.10",
      "  0.05  login session: Xorg 0.05",
      "  0.04  tray-clock: tray-clock 0.04",
      "  0.03  kernel threads: kworker/0:1 0.03",
      "  0.02  systemd-journald: systemd-journal 0.02",
    ]);
  });

  it("gives a program no more threads than its app, whose count is read a moment apart", () => {
    const scene = busyScene();
    const chat = scene.processes.find((process) => process.pid === 5000);
    chat.ticks = [7000, 8000];
    const counted = runFans({ scene });
    assert.match(
      counted.report,
      /\n {2}0\.50 {2}org\.example\.Chat: chat-app 0\.50\n/,
    );
  });

  it("gives the graphics mode, the NVIDIA card's state and users, and the screens", () => {
    assert.deepEqual(section(run.report, "GRAPHICS"), [
      "GRAPHICS",
      "  Graphics mode: nvidia",
      "  NVIDIA Laptop GPU: awake, performance state P0, 31.7 W, 54% busy, clock",
      "    2,670 of 3,105 MHz, 68°C.",
      "  Busiest on it: Xorg 33%, gnome-shell 7%, Web Content 3%.",
      "  Screens: DP-1 (Intel graphics, on), built-in eDP-1 (Intel graphics, off),",
      "    HDMI-A-3 (NVIDIA card).",
    ]);
  });

  it("gives the charger, the laptop's own battery and the lid, and leaves out a mouse's battery", () => {
    assert.deepEqual(section(run.report, "POWER AND LID"), [
      "POWER AND LID",
      "  Plugged in. Battery: 92%, Not charging. Lid: closed.",
    ]);
  });

  it("lists the other warm parts hottest first, by plain names, without marks a disk does not set or a sensor that gives no reading", () => {
    assert.deepEqual(section(run.report, "OTHER WARM PARTS"), [
      "OTHER WARM PARTS, 60°C or more at their highest",
      "  disk nvme0 (Sensor 2): 73°C",
      "  memory module: 72°C (its high mark 55°C, critical 85°C)",
      "  network chip: 70°C",
      "  wireless device: 61°C",
    ]);
  });

  it("lists two parts that are as hot by their names, not by the system's order of its sensors", () => {
    const scene = busyScene();
    const network = scene.parts.find((part) => part.name.startsWith("r8169"));
    network.milli = [72000, 72000];
    const tied = runFans({ scene });
    assert.deepEqual(section(tied.report, "OTHER WARM PARTS").slice(1, 4), [
      "  disk nvme0 (Sensor 2): 73°C",
      "  network chip: 72°C",
      "  memory module: 72°C (its high mark 55°C, critical 85°C)",
    ]);
  });

  it("lists the busy disks, leaving out partitions, loop devices and disks that did nothing", () => {
    assert.deepEqual(section(run.report, "DISKS"), [
      "DISKS, those that read or wrote 0.1 MB a second or more",
      "  nvme0n1: wrote 14.3 MB/s, read 0.1 MB/s",
    ]);
  });

  it("counts the system log's lines and names the programs that wrote the most", () => {
    assert.deepEqual(section(run.report, "SYSTEM LOG"), [
      "SYSTEM LOG, the last 10 minutes",
      "  1,530 lines. The most from: file-indexer 1,500, kernel 20, systemd 10.",
    ]);
  });
});

describe("diagnose-fans.sh, its reasons for the fans", () => {
  it("opens with the fans' speed and the temperatures they follow", () => {
    const run = runFans();
    assert.match(
      run.report,
      /\nWHY THE FANS ARE RUNNING\n\nThe fans ran at 91% of full speed on average: CPU fan 5,990 RPM, GPU fan 6,400\nRPM\. The laptop sets their speed from these temperatures, on average: CPU temp\n84°C, GPU temp 68°C\.\n/,
    );
  });

  it("gives the reasons largest first, each with what could help", () => {
    const run = runFans();
    assert.deepEqual(reasons(run.report), [
      "1. The processor ran hot: up to 95°C, where heat slows it from 92°C. Heat",
      "2. The NVIDIA graphics card drew 31.7 W and was 54% busy, at performance state",
      "3. The processor was busy with 1.92 of its 8 threads on average. The busiest:",
      "4. Since the laptop started 1.2 days ago, heat slowed the processor for 18% of",
      "5. Other parts are hot as well: disk nvme0 (Sensor 2) 73°C, memory module",
      "6. The lid is closed.",
      "7. file-indexer wrote 1,500 lines to the system log in the last 10 minutes: it",
    ]);
    assert.equal(
      reason(run.report, 1),
      "1. The processor ran hot: up to 95°C, where heat slows it from 92°C. Heat slowed it for 10% of these 20.0 seconds. It sped up to 5,000 MHz at times, near its top speed of 5,800 MHz: turbo is on in the Balanced power profile, and those bursts make the most heat. What could help: As a test, switch to the Battery power profile for ten minutes, from the top bar's menu or with: system76-power profile battery. It caps the processor at half speed with no turbo, so it runs cooler and slower. Then run this again, and switch back with: system76-power profile balanced.",
    );
    assert.equal(
      reason(run.report, 2),
      "2. The NVIDIA graphics card drew 31.7 W and was 54% busy, at performance state P0, its fastest. The graphics mode is NVIDIA, so this card draws the whole desktop, here on 2 outside screens. Busiest on it: Xorg 33%, gnome-shell 7%, Web Content 3%. What could help: In hybrid graphics mode the Intel graphics draws the desktop and the NVIDIA card can rest, though a screen on one of the card's own ports, here HDMI-A-3, keeps it awake. Switch with: system76-power graphics hybrid, then restart, and run this again to compare.",
    );
    assert.match(
      reason(run.report, 3),
      /^3\. The processor was busy with 1\.92 of its 8 threads on average\. The busiest: browser 1\.10, org\.example\.Chat 0\.50, terminal tab 0\.15\. What could help: An app you are not using/,
    );
  });

  it("puts first a program computing on the NVIDIA card, and says to stop it", () => {
    const scene = busyScene();
    scene.nvidiaQuery = "NVIDIA Laptop GPU, P0, 80.40, 99, 2670, 3105, 83\n";
    scene.pmon +=
      "    0       8800     C     95     60      -      -      -      -    compute-job\n".repeat(
        3,
      );
    const run = runFans({ scene });
    assert.match(
      reason(run.report, 1),
      /^1\. The NVIDIA graphics card drew 80\.4 W and was 99% busy, .* Busiest on it: compute-job 95%, Xorg 33%, gnome-shell 7%, Web Content 3%\. Computing on it: compute-job\. What could help: Stop compute-job when you do not need it\. In hybrid graphics mode/,
    );
  });

  it("says nothing stands out on a laptop that is cool and nearly idle", () => {
    const run = runFans({ scene: quietScene() });
    assert.equal(run.status, 0);
    assert.deepEqual(reasons(run.report), []);
    assert.match(
      run.report,
      /\nWHY THE FANS ARE RUNNING\n\nThe fans ran at 30% of full speed on average: CPU fan 2,500 RPM, GPU fan 2,400\nRPM\. The laptop sets their speed from these temperatures, on average: CPU temp\n52°C, GPU temp 45°C\.\n\nNothing measured here stands out as a cause: /,
    );
    assert.match(run.report, /\n {2}0\.05 {2}browser\n/);
  });

  it("does not suggest the Battery profile to a laptop already in it", () => {
    const scene = busyScene();
    scene.profileText = "Power Profile: Battery\nCPU: 0% - 50%\n";
    const run = runFans({ scene });
    assert.match(
      reason(run.report, 1),
      /What could help: The power profile already holds the processor back\. Close what keeps it busy, and keep the vents clear\.$/,
    );
    assert.doesNotMatch(run.report, /system76-power profile battery/);
  });

  it("counts a charging battery and busy disks among the reasons", () => {
    const scene = busyScene();
    scene.battery = { capacity: 40, status: "Charging" };
    scene.disks[0].written[1] = scene.disks[0].written[0] + 1200000;
    const run = runFans({ scene });
    assert.deepEqual(reasons(run.report).slice(5), [
      "6. The battery is charging, at 40%.",
      "7. The lid is closed.",
      "8. The disks wrote 30.7 MB a second.",
      "9. file-indexer wrote 1,500 lines to the system log in the last 10 minutes: it",
    ]);
  });

  it("says when nvidia-smi is not installed, and gives no reason about the card", () => {
    const run = runFans({
      standIns: ["date", "id", "journalctl", "sleep", "system76-power"],
    });
    assert.equal(run.status, 0);
    assert.match(
      run.report,
      /\n {2}The NVIDIA card is awake\. nvidia-smi, NVIDIA's tool, is not installed, so\n {4}its power draw and use cannot be read\.\n/,
    );
    assert.doesNotMatch(run.report, /\n\d\. The NVIDIA graphics card/);
  });

  it("falls back on the firmware's power profile when no power tool is installed", () => {
    const run = runFans({
      standIns: ["date", "id", "journalctl", "nvidia-smi", "sleep"],
    });
    assert.equal(run.status, 0);
    assert.match(run.report, /\n {2}Graphics mode: unknown\n/);
    assert.match(run.report, /\n {2}Power profile: balanced\. Turbo: on\./);
    assert.match(
      reason(run.report, 1),
      /What could help: As a test, choose a power-saving mode for ten minutes, in the system's power settings\. Then run this again, and switch back afterwards\.$/,
    );
    assert.doesNotMatch(run.report, /system76-power profile|powerprofilesctl/);
  });

  it("asks Ubuntu's powerprofilesctl when System76's power tool is missing, and suggests its own command", () => {
    const run = runFans({
      standIns: [
        "date",
        "id",
        "journalctl",
        "nvidia-smi",
        "powerprofilesctl",
        "sleep",
      ],
    });
    assert.equal(run.status, 0);
    assert.ok(run.calls.includes("powerprofilesctl get"), run.calls.join());
    assert.match(run.report, /\n {2}Power profile: balanced\. Turbo: on\./);
    assert.match(
      reason(run.report, 1),
      /What could help: As a test, switch to the Power Saver mode for ten minutes, from the top bar's menu or with: powerprofilesctl set power-saver\. It tells the processor to save power before speed, so it runs cooler and slower\. Then run this again, and switch back with: powerprofilesctl set balanced\.$/,
    );
    assert.doesNotMatch(run.report, /system76-power profile/);
  });

  it("says so when the system shows no fan speeds, and still gives the reasons", () => {
    const scene = busyScene();
    scene.fans = [];
    const run = runFans({ scene });
    assert.equal(run.status, 0);
    assert.match(run.report, /\n {2}The system shows no fan speeds\.\n/);
    assert.match(
      run.report,
      /\nWHY THE FANS ARE RUNNING\n\nThe system shows no fan speeds, so this cannot say how fast the fans ran\. What\nfollows is what made heat in the laptop\.\n\n1\. The processor ran hot/,
    );
  });
});
