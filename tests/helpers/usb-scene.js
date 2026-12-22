"use strict";

/**
 * @file tests/helpers/usb-scene.js
 * @description What the tests of `bin/restore-usb-controller.sh` share.
 *   Two test files use it: `tests/restore-usb-controller.test.js` and
 *   `tests/restore-usb-controller-wait.test.js`. Its one call,
 *   `runRestore`, runs the script in a sandbox
 *   (`tests/helpers/sandbox.js`). There the script reads a made-up kernel
 *   log and a made-up list of USB devices. Its constants hold the
 *   kernel's lines, the devices and the script's own lines.
 *
 *   The reset is two writes made with `sudo`, which cut off every USB
 *   device. So no test makes them. A stand-in records what `sudo` was
 *   asked to write, and writes nothing. The kernel log is a fixture the
 *   test gives.
 *
 *   After a reset, the system finds the devices one after another over
 *   several seconds. The script waits until their list has stopped
 *   changing. A test cannot have the computer's own devices come and go.
 *   So every test that reaches the list gives the script a made-up one
 *   (`usb`). `runRestore` then runs the script through a short script of
 *   its own. That one reads the script in with `source`. It points the
 *   script's paths for the controller and its devices into the sandbox.
 *   Then it calls the script's `main`, as the script's own last lines do.
 *
 *   The stand-ins for `sudo` and `sleep` then change the list second by
 *   second. `tests/stand-ins/commands.sh` describes how. The stand-in for
 *   `sleep` returns at once, so no test waits a real second. Without a
 *   made-up list, `runRestore` runs the script's file itself. That suits
 *   a test whose run never reaches the list. So no test reads the
 *   computer's own devices.
 *
 *   The controller can fail again within seconds of a reset, while the
 *   script waits. So the stand-ins also let the kernel log grow after the
 *   reset. The write that resets the controller adds the line of its
 *   start. A test can name more lines for any second (`kernelAfter`). It
 *   can also give the seconds that the wait for the device manager takes
 *   (`settleSeconds`).
 *
 *   In every sandbox the clock reads 2026-03-14 13:05. That time names the
 *   file the script saves the controller's state in.
 */

const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("./sandbox");

/** The script under test. */
const SCRIPT = path.join(
  __dirname,
  "..",
  "..",
  "bin",
  "restore-usb-controller.sh",
);

/** The script's line that sets the controller's address. */
const SETTING = 'controller="0000:00:14.0"';

/** The commands the script runs that a sandbox plays with the stand-in. */
const STAND_INS = [
  "date",
  "id",
  "journalctl",
  "lspci",
  "sleep",
  "sudo",
  "udevadm",
  "uptime",
];

/** The system tools the script and the stand-in run for real. */
const REAL_TOOLS = [
  "awk",
  "basename",
  "cat",
  "grep",
  "ln",
  "mkdir",
  "node",
  "readlink",
  "tail",
  "timeout",
];

/** The kernel's line when the controller starts. */
const STARTED = "xhci_hcd 0000:00:14.0: xHCI Host Controller";

/** The kernel's line when the controller stops itself. */
const STOPPED = "xhci_hcd 0000:00:14.0: WARNING: Host System Error";

/** The kernel's line when the system gives up on the controller. */
const DIED = "xhci_hcd 0000:00:14.0: HC died; cleaning up";

/**
 * The kernel's line when the laptop's memory protection blocks a memory
 * access by the controller. The address is made up.
 */
const BLOCKED =
  "DMAR: [DMA Read NO_PASID] Request device [0000:00:14.0] fault addr 0x400ff000000 [fault reason 0x04] Access beyond MGAW";

/** A line of the kernel's report of a task stuck in a USB device reset. */
const STUCK = " __usb_queue_reset_device+0x2c/0x50";

/** The two writes of the reset, as sudo is asked to make them. */
const WRITES = [
  "sudo tee /sys/bus/pci/drivers/xhci_hcd/unbind",
  "sudo was given: 0000:00:14.0",
  "sudo tee /sys/bus/pci/drivers/xhci_hcd/bind",
  "sudo was given: 0000:00:14.0",
];

/**
 * A read of this boot's kernel log. The script makes two after the reset.
 * The first is for the kernel's last line about the controller. The
 * second looks for a blocked memory access since the controller started.
 */
const LAST_WORD = "journalctl -k -b -o cat --no-pager";

/** The wait for the device manager, which follows the wait for devices. */
const SETTLE = "udevadm settle --timeout=15";

/** The whole reset: both writes, then the wait for the device manager. */
const RESET = [...WRITES, SETTLE];

/** The saved state's path below the home folder, at the sandbox's time. */
const STATE =
  "logs/usb-evidence/2026-03-14-1305-state-before-controller-reset.txt";

/** What the script prints before it waits for the devices. */
const WAITING = "Waiting up to 30 seconds for the USB devices to come back.\n";

/** What the script prints after a list of the devices that came back. */
const SLOWER =
  "A device missing from this list may be slower to come back. Run this with --check to list them again.\n";

/**
 * What the script prints, on standard error, when the controller failed
 * again. The kernel log says so, or the devices are gone again.
 */
const FAILED_AGAIN =
  "The controller failed again after the reset, so USB is down. Run this again to reset it once more, or restart the laptop.\n";

/**
 * What the script prints, on standard error, when the controller's memory
 * access was blocked. The kernel log shows such a block since the
 * controller started.
 */
const BLOCKED_AGAIN =
  "The controller failed again after the reset: the kernel log shows a memory access by it that was blocked. Its devices have stopped or soon will. Run this with --check in a minute. If it then says the controller can be restored, run this again. If not, restart the laptop.\n";

/**
 * A device in a made-up list of USB devices.
 * @typedef {object} UsbDevice
 * @property {string} port  Its port, such as `1-6.2.2`.
 * @property {string} id  Its ID, as `vendor:product`.
 * @property {string|null} name  Its name, or null for a device that
 *   gives none.
 */

/** @type {UsbDevice} The Bluetooth radio, which gives no name. */
const BLUETOOTH = Object.freeze({ port: "1-14", id: "8087:0036", name: null });

/** @type {UsbDevice} The hub, as the controller's first bus has it. */
const HUB = Object.freeze({
  port: "1-6",
  id: "14b0:0151",
  name: "USB 2.0 HUB 1",
});

/** @type {UsbDevice} The microphone, behind the hub. */
const YETI = Object.freeze({
  port: "1-6.2.2",
  id: "046d:0aaf",
  name: "Yeti X",
});

/** @type {UsbDevice} The hub, as the controller's second bus has it. */
const FAST_HUB = Object.freeze({
  port: "2-2",
  id: "14b0:0150",
  name: "USB 3.1 Gen 2 HUB 1",
});

/** Every made-up device, in the order the script lists them. */
const ALL = [BLUETOOTH, HUB, YETI, FAST_HUB];

/**
 * A made-up list of USB devices, and how it changes after the reset.
 * @typedef {object} Usb
 * @property {UsbDevice[]} before  The devices the system has on the
 *   controller until the reset.
 * @property {Object<number, UsbDevice[]>} [after]  How the list changes
 *   after the reset. Each key is a second after the reset. Its devices
 *   make up the list from that second until the next given one. Until the
 *   first given second, the list stays as it was before the reset.
 */

/**
 * The lines in which the script lists some devices.
 * @param {UsbDevice[]} devices  The devices, in the order it lists them.
 * @returns {string}
 */
function listed(devices) {
  if (devices.length === 0) return "  none\n";
  return devices
    .map(
      ({ port, id, name }) =>
        `  ${port.padEnd(8)} ${id}  ${name ?? "(no name given)"}\n`,
    )
    .join("");
}

/**
 * Writes one folder of devices, in the form the system lists them. Each
 * device gets a folder named for its port, with its IDs and its name.
 *
 * The folder also holds what the system lists there, besides the devices
 * the script lists. The script must leave these out. They are the
 * controller's own two hubs, `usb1` and `usb2`. Each hub and device also
 * has an interface, such as `1-0:1.0` and `1-6:1.0`. And a second
 * controller's hub, `usb3`, has a device on it, `3-1`.
 * @param {string} folder  The folder to make.
 * @param {UsbDevice[]} devices  The devices to put in it.
 */
function writeDevices(folder, devices) {
  const others = [
    { port: "usb1", id: "1d6b:0002", name: "xHCI Host Controller" },
    { port: "usb2", id: "1d6b:0003", name: "xHCI Host Controller" },
    { port: "usb3", id: "1d6b:0002", name: "xHCI Host Controller" },
    { port: "3-1", id: "0bda:8153", name: "USB 10/100/1000 LAN" },
  ];
  for (const { port, id, name } of [...others, ...devices]) {
    const device = path.join(folder, port);
    const [vendor, product] = id.split(":");
    const parent = port.startsWith("usb") ? `${port.slice(3)}-0` : port;
    fs.mkdirSync(path.join(folder, `${parent}:1.0`), { recursive: true });
    fs.mkdirSync(device);
    fs.writeFileSync(path.join(device, "idVendor"), `${vendor}\n`);
    fs.writeFileSync(path.join(device, "idProduct"), `${product}\n`);
    if (name !== null) {
      fs.writeFileSync(path.join(device, "product"), `${name}\n`);
    }
  }
}

/**
 * Writes a copy of `bin/restore-usb-controller.sh` into a sandbox, with
 * another address in its one setting. Only that line changes. So a test
 * can check that the script takes the address from that line alone. The
 * copy is in a `bin/` folder, beside a link to the project's `lib/`.
 * @param {import("./sandbox").Sandbox} sandbox  The sandbox.
 * @param {string} address  The address to set, such as `0000:00:0d.0`.
 * @returns {string}  The copy's path.
 */
function writeCopy(sandbox, address) {
  const lines = fs.readFileSync(SCRIPT, "utf8").split("\n");
  const at = lines.indexOf(SETTING);
  if (at === -1 || lines.lastIndexOf(SETTING) !== at) {
    throw new Error(`The script must hold the line ${SETTING} once.`);
  }
  lines[at] = `controller="${address}"`;
  const project = path.join(sandbox.dir, "project");
  fs.mkdirSync(path.join(project, "bin"), { recursive: true });
  fs.symlinkSync(
    path.join(SCRIPT, "..", "..", "lib"),
    path.join(project, "lib"),
  );
  const copy = path.join(project, "bin", "restore-usb-controller.sh");
  fs.writeFileSync(copy, lines.join("\n"));
  return copy;
}

/**
 * Writes a made-up controller and list of USB devices into a sandbox. It
 * also writes a script that runs `bin/restore-usb-controller.sh` on them.
 * @param {import("./sandbox").Sandbox} sandbox  The sandbox.
 * @param {Usb} usb  The list, and how it changes after the reset.
 * @param {string} script  The script to run: the real one, or a copy.
 * @param {string} address  The controller's address. Its made-up folder
 *   is named for it, as the system's is.
 * @returns {string}  The path of the script to run in place of
 *   `bin/restore-usb-controller.sh`. It reads that script in, and points
 *   its paths at the made-up folders. Then it calls its `main` with the
 *   arguments it was given.
 */
function writeUsb(sandbox, usb, script, address) {
  const controller = path.join(sandbox.dir, "pci", address);
  fs.mkdirSync(path.join(controller, "usb1"), { recursive: true });
  fs.mkdirSync(path.join(controller, "usb2"));
  fs.symlinkSync("../drivers/xhci_hcd", path.join(controller, "driver"));
  fs.writeFileSync(path.join(controller, "power_state"), "D0\n");
  writeDevices(path.join(sandbox.dir, "usb-before-reset"), usb.before);
  for (const [second, devices] of Object.entries(usb.after ?? {})) {
    writeDevices(path.join(sandbox.dir, "usb-after-reset", second), devices);
  }
  fs.symlinkSync("usb-before-reset", path.join(sandbox.dir, "usb-now"));
  sandbox.write(
    "run-restore.sh",
    [
      `source "${script}"`,
      'pci_devices="${SANDBOX}/pci"',
      'usb_devices="${SANDBOX}/usb-now"',
      'main "$@"',
      "exit $?",
      "",
    ].join("\n"),
  );
  return path.join(sandbox.dir, "run-restore.sh");
}

/**
 * What one run of `bin/restore-usb-controller.sh` gave.
 * @typedef {object} RestoreRun
 * @property {number|null} status  The exit status.
 * @property {string} stdout  What it printed to standard output.
 * @property {string} stderr  What it printed to standard error.
 * @property {string[]} calls  Every call a stand-in recorded, in order.
 * @property {string[]} reset  Those of the calls that belong to the
 *   reset: to `sudo`, and to `udevadm`.
 * @property {string[]} sleeps  Those of the calls that are to `sleep`.
 * @property {string} home  The folder the script saw as the home folder.
 * @property {string[]} saved  The files it left under that folder.
 */

/**
 * Runs `bin/restore-usb-controller.sh` in a new sandbox.
 * @param {object} [setup]
 * @param {string[]} [setup.args]  The script's arguments.
 * @param {string[]} [setup.kernel]  This boot's kernel log, a line each.
 *   Empty when left out.
 * @param {Object<number, string[]>} [setup.kernelAfter]  The lines the
 *   kernel logs at each given second after the reset. The reset itself
 *   adds the line of the controller's start.
 * @param {number} [setup.settleSeconds]  The seconds that the wait for
 *   the device manager takes. None when left out.
 * @param {string} [setup.input]  What is typed at the script's question.
 *   Nothing when left out.
 * @param {string[]} [setup.markers]  Markers to write into the sandbox,
 *   such as `fail-unbind`.
 * @param {Object<string, string>} [setup.env]  Variables to add to the
 *   run's environment.
 * @param {Usb} [setup.usb]  A made-up list of USB devices for the script
 *   to read. When left out, the script's file itself is run. That suits a
 *   test whose run never reaches the list.
 * @param {string} [setup.controller]  Another address for the script's
 *   one setting. When given, a copy of the script with that setting runs.
 * @param {object|string} [setup.settings]  A settings file to write into
 *   the home folder, as `Sandbox.writeSettings` takes it.
 * @returns {RestoreRun}
 */
function runRestore(setup = {}) {
  const sandbox = makeSandbox({
    purpose: "restore-usb-controller",
    standIns: STAND_INS,
    realTools: REAL_TOOLS,
  });
  if (setup.settings !== undefined) sandbox.writeSettings(setup.settings);
  const address =
    setup.controller ?? setup.settings?.usbController ?? "0000:00:14.0";
  const lines = (setup.kernel ?? []).map((line) => `${line}\n`);
  sandbox.write("kernel.log", lines.join(""));
  for (const marker of setup.markers ?? []) sandbox.write(marker, "");
  const logged = path.join(sandbox.dir, "kernel-after-reset");
  for (const [second, after] of Object.entries(setup.kernelAfter ?? {})) {
    fs.mkdirSync(logged, { recursive: true });
    fs.writeFileSync(
      path.join(logged, second),
      after.map((line) => `${line}\n`).join(""),
    );
  }
  if (setup.settleSeconds !== undefined) {
    sandbox.write("settle-seconds", `${setup.settleSeconds}\n`);
  }
  const chosen =
    setup.controller === undefined
      ? SCRIPT
      : writeCopy(sandbox, setup.controller);
  const script =
    setup.usb === undefined
      ? chosen
      : writeUsb(sandbox, setup.usb, chosen, address);
  const result = sandbox.run(script, setup.args ?? [], {
    input: setup.input,
    env: setup.env,
  });
  const calls = sandbox.calls();
  return {
    ...result,
    calls,
    reset: calls.filter((call) => /^(sudo|udevadm)\b/.test(call)),
    sleeps: calls.filter((call) => /^sleep\b/.test(call)),
    home: sandbox.home,
    saved: sandbox.homeFiles(),
  };
}

/**
 * The calls to `sleep` that a wait of some seconds makes, one a second.
 * @param {number} count  The seconds waited.
 * @returns {string[]}
 */
function seconds(count) {
  return Array.from({ length: count }, () => "sleep 1");
}

module.exports = {
  ALL,
  BLOCKED,
  BLOCKED_AGAIN,
  DIED,
  FAILED_AGAIN,
  FAST_HUB,
  HUB,
  LAST_WORD,
  RESET,
  SCRIPT,
  SETTING,
  SETTLE,
  SLOWER,
  STARTED,
  STATE,
  STOPPED,
  STUCK,
  WAITING,
  WRITES,
  YETI,
  listed,
  runRestore,
  seconds,
};
