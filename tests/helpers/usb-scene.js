"use strict";

/**
 * @file tests/helpers/usb-scene.js
 * @description What the tests of `bin/restore-usb-controller.sh` share:
 *   one call, `runRestore`, that runs the script in a sandbox
 *   (`tests/helpers/sandbox.js`) against a made-up kernel log and a
 *   made-up list of USB devices, with the kernel's lines, the devices and
 *   the script's own lines that the tests name.
 *
 *   The reset is two writes made with `sudo`, which cut off every USB
 *   device, so no test makes them: a stand-in records what `sudo` was
 *   asked to write and writes nothing, and the kernel log is a fixture
 *   the test gives.
 *
 *   After a reset the system finds the devices one after another over
 *   several seconds, and the script waits until their list has stopped
 *   changing. A test cannot have the laptop's own devices come and go,
 *   so every test that reaches the list gives the script a made-up one
 *   (`usb`). `runRestore` then reads the script in with `source`, points
 *   its two paths for the controller and for the list of devices at
 *   folders inside the sandbox, and calls its `main`, as the script's own
 *   last lines do. The stand-ins for `sudo` and `sleep` change the list
 *   second by second, as `tests/stand-ins/commands.sh` describes, and no
 *   test waits a real second. Without a made-up list, `runRestore` runs
 *   the script's file itself, which suits a test whose run never reaches
 *   the list, so no test reads the laptop's own devices.
 *
 *   The controller can fail again within seconds of a reset, while the
 *   script is still waiting. So the stand-ins also let the kernel log
 *   grow after the reset: the write that resets the controller adds the
 *   line of its start, and a test can name more lines for any second
 *   (`kernelAfter`), and seconds for the wait for the device manager to
 *   take (`settleSeconds`).
 *
 *   In every sandbox the clock reads 2026-03-14 13:05, which names the
 *   file the script saves the controller's state in.
 *
 *   It is a file of its own because two test files use it:
 *   `tests/restore-usb-controller.test.js` and
 *   `tests/restore-usb-controller-wait.test.js`.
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
 * A read of this boot's kernel log. After the reset the script makes two:
 * for the kernel's last line about the controller, then for a blocked
 * memory access since the controller started.
 */
const LAST_WORD = "journalctl -k -b -o cat --no-pager";

/** The wait for the device manager, which follows the wait for devices. */
const SETTLE = "udevadm settle --timeout=15";

/** The whole reset: the two writes, then the wait for the device manager. */
const RESET = [...WRITES, SETTLE];

/** The saved state's path below the home folder, at the sandbox's time. */
const STATE =
  "logs/usb-evidence/2026-03-14-1305-state-before-controller-reset.txt";

/** What the script prints before it waits for the devices. */
const WAITING = "Waiting up to 30 seconds for the USB devices to come back.\n";

/** What the script prints after a list of the devices that came back. */
const SLOWER =
  "A device missing from this list may be slower to come back. Run this with --check to list them again.\n";

/** What the script prints, on standard error, when the kernel log says the controller failed again or the devices are gone again. */
const FAILED_AGAIN =
  "The controller failed again after the reset, so USB is down. Run this again to reset it once more, or restart the laptop.\n";

/** What it prints, on standard error, when the kernel log shows a blocked memory access since the controller started. */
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
 * @property {Object<number, UsbDevice[]>} [after]  The devices it has
 *   from each given second after the reset on, until the next given
 *   second. With none given, the list stays as it was before the reset.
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
 * Writes one folder of devices, in the form the system lists them: a
 * folder per device, named for its port, that holds its IDs and its
 * name. Beside the devices it writes what the system also lists there
 * and the script leaves out: the controller's own two hubs, `usb1` and
 * `usb2`, an interface of each hub and device, such as `1-0:1.0` and
 * `1-6:1.0`, and a second controller's hub, `usb3`, with a device on
 * it, `3-1`.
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
 * Writes a made-up controller and list of USB devices into a sandbox,
 * with a script that runs `bin/restore-usb-controller.sh` on them.
 * @param {import("./helpers/sandbox").Sandbox} sandbox  The sandbox.
 * @param {Usb} usb  The list, and how it changes after the reset.
 * @returns {string}  The path of the script to run in place of
 *   `bin/restore-usb-controller.sh`. It reads that script in, points its
 *   paths at the made-up folders, and calls its `main` with the
 *   arguments it was given.
 */
function writeUsb(sandbox, usb) {
  const controller = path.join(sandbox.dir, "controller");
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
      `source "${SCRIPT}"`,
      'device="${SANDBOX}/controller"',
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
 *   kernel logs at each given second after the reset, besides the line
 *   of the controller's start, which the reset itself adds.
 * @param {number} [setup.settleSeconds]  The seconds that the wait for
 *   the device manager takes. None when left out.
 * @param {string} [setup.input]  What is typed at the script's question.
 *   Nothing when left out.
 * @param {string[]} [setup.markers]  Markers to write into the sandbox,
 *   such as `fail-unbind`.
 * @param {Object<string, string>} [setup.env]  Variables to add to the
 *   run's environment.
 * @param {Usb} [setup.usb]  A made-up list of USB devices for the script
 *   to read. When left out, the script's file itself is run, which
 *   suits a test whose run never reaches the list.
 * @returns {RestoreRun}
 */
function runRestore(setup = {}) {
  const sandbox = makeSandbox({
    purpose: "restore-usb-controller",
    standIns: STAND_INS,
    realTools: REAL_TOOLS,
  });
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
  const script =
    setup.usb === undefined ? SCRIPT : writeUsb(sandbox, setup.usb);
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
