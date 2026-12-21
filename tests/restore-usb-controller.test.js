"use strict";

/**
 * @file tests/restore-usb-controller.test.js
 * @description When `bin/restore-usb-controller.sh` resets the laptop's
 *   main USB controller, when it leaves it alone, and how it waits for
 *   the devices after a reset. The script decides from this boot's
 *   kernel log: it resets after the kernel's "HC died" or "Host System
 *   Error" about the controller, asks for a typed YES first after the
 *   second, and changes nothing in every other case. The reset itself is
 *   two writes made with `sudo`, which cut off every USB device, so no
 *   test makes them: each runs the script in a sandbox
 *   (`tests/helpers/sandbox.js`) in which a stand-in records what `sudo`
 *   was asked to write and writes nothing, and the kernel log is a
 *   fixture the test gives.
 *
 *   After a reset the system finds the devices one after another over
 *   several seconds, and the script waits until their list has stopped
 *   changing. A test cannot have the laptop's own devices come and go,
 *   so every test that reaches the list gives the script a made-up one
 *   (`usb`). Such a test reads the script in with `source`, points its
 *   two paths for the controller and for the list of devices at folders
 *   inside the sandbox, and calls its `main`, as the script's own last
 *   lines do. The stand-ins for `sudo` and `sleep` then change the list
 *   second by second, as `tests/stand-ins/commands.sh` describes, and no
 *   test waits a real second. The other tests run the script's file
 *   itself, and none of them reaches the list, so no test reads the
 *   laptop's own devices. In every sandbox the clock reads 2026-03-14
 *   13:05, which names the file the script saves the controller's state
 *   in.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("./helpers/sandbox");

/** The script under test. */
const SCRIPT = path.join(__dirname, "..", "bin", "restore-usb-controller.sh");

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

/** A line of the kernel's report of a task stuck in a USB device reset. */
const STUCK = " __usb_queue_reset_device+0x2c/0x50";

/** The two writes of the reset, as sudo is asked to make them. */
const WRITES = [
  "sudo tee /sys/bus/pci/drivers/xhci_hcd/unbind",
  "sudo was given: 0000:00:14.0",
  "sudo tee /sys/bus/pci/drivers/xhci_hcd/bind",
  "sudo was given: 0000:00:14.0",
];

/** The read of this boot's kernel log for its last line on the controller. */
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

describe("restore-usb-controller.sh, reading its options", () => {
  it("prints its opening comment for --help and for -h, and runs nothing", () => {
    const long = runRestore({ args: ["--help"] });
    const short = runRestore({ args: ["-h"] });
    assert.equal(long.status, 0);
    assert.equal(long.stderr, "");
    assert.match(
      long.stdout,
      /^restore-usb-controller\.sh\n\nBrings the laptop's main USB controller back/,
    );
    assert.equal(short.stdout, long.stdout);
    assert.deepEqual(long.calls, []);
  });

  it("gives in its help the two figures of the wait for the devices: 3 seconds without a change, and 30 seconds in all", () => {
    const help = runRestore({ args: ["--help"] }).stdout.replace(/\s+/g, " ");
    assert.match(
      help,
      / takes it as complete when it has stayed the same for 3 seconds\. It waits up to 30 seconds\. /,
    );
    assert.match(
      help,
      / or no device came back after it\. 2 An unknown option, or it was run with sudo\. /,
    );
  });

  it("refuses an unknown option with exit status 2, on standard error", () => {
    const run = runRestore({ args: ["--bogus"], kernel: [STARTED, DIED] });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      "Unknown option: --bogus. Run it with --help to see its options.\n",
    );
    assert.deepEqual(run.calls, []);
  });

  it("refuses to run as root, before it reads the kernel log", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      env: { STUB_UID: "0" },
    });
    assert.equal(run.status, 2);
    assert.equal(
      run.stderr,
      "Run this as yourself, not with sudo. It asks for sudo itself.\n",
    );
    assert.deepEqual(run.calls, ["id -u"]);
  });
});

describe("restore-usb-controller.sh, leaving the controller alone", () => {
  it("leaves a working controller alone, and lists its devices by port, ID and name", () => {
    const run = runRestore({ kernel: [STARTED], usb: { before: ALL } });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.equal(
      run.stdout,
      `The main USB controller has not failed, so this leaves it alone. Devices connected to it:\n${listed(ALL)}`,
    );
    assert.deepEqual(run.reset, []);
    assert.deepEqual(run.sleeps, []);
    assert.deepEqual(run.saved, []);
  });

  it("lists none for a controller with no device, leaving out the controller's own two hubs and a device on another controller", () => {
    const run = runRestore({ kernel: [STARTED], usb: { before: [] } });
    assert.equal(run.status, 0);
    assert.ok(run.stdout.endsWith("Devices connected to it:\n  none\n"));
  });

  it("goes by the kernel's last line: a controller that started again after it died is working", () => {
    const run = runRestore({
      kernel: [STARTED, DIED, STARTED],
      usb: { before: ALL },
    });
    assert.equal(run.status, 0);
    assert.match(run.stdout, /^The main USB controller has not failed/);
    assert.deepEqual(run.reset, []);
  });

  it("exits 1 when this boot's kernel log says nothing about the controller", () => {
    const run = runRestore({
      kernel: ["usb 1-6.3.1: USB disconnect, device number 12"],
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "The kernel log for this boot says nothing about the main USB controller, so this can't tell whether it failed. Nothing changed.\n",
    );
    assert.deepEqual(run.reset, []);
    assert.deepEqual(run.saved, []);
  });

  it("with --check says a failed controller can be restored, lists the devices the system still has, and changes nothing", () => {
    for (const failure of [STOPPED, DIED]) {
      const run = runRestore({
        args: ["--check"],
        kernel: [STARTED, failure],
        input: "YES\n",
        usb: { before: ALL, after: { 0: [] } },
      });
      assert.equal(run.status, 0);
      assert.ok(
        run.stdout.endsWith(
          `\nDevices the system still has on it:\n${listed(ALL)}Run it without --check to restore the controller.\n`,
        ),
      );
      assert.deepEqual(run.reset, []);
      assert.deepEqual(run.sleeps, []);
      assert.deepEqual(run.saved, []);
    }
  });

  it("after a Host System Error, changes nothing unless exactly YES is typed", () => {
    for (const typed of ["no\n", "yes\n", "YES please\n", "\n", ""]) {
      const run = runRestore({ kernel: [STARTED, STOPPED], input: typed });
      assert.equal(run.status, 0, `typed: ${JSON.stringify(typed)}`);
      assert.ok(run.stdout.endsWith("\nNothing changed.\n"));
      assert.deepEqual(run.reset, []);
      assert.deepEqual(run.saved, []);
    }
  });

  it("refuses the reset when a device reset has been stuck in the kernel since the controller stopped", () => {
    const run = runRestore({
      kernel: [STARTED, STOPPED, STUCK],
      input: "YES\n",
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "A USB device reset is stuck in the kernel. The controller reset would wait on it and never finish, so restart the laptop instead. Nothing changed.\n",
    );
    assert.deepEqual(run.reset, []);
    assert.deepEqual(run.saved, []);
  });
});

describe("restore-usb-controller.sh, resetting the controller", () => {
  it("after a Host System Error and a typed YES, saves the controller's state with the devices the system still lists, then unbinds the controller and binds it", () => {
    const run = runRestore({
      kernel: [STARTED, STOPPED],
      input: "YES\n",
      usb: { before: ALL },
    });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.match(
      run.stdout,
      /^The main USB controller stopped itself\. The kernel's last line about it: xhci_hcd 0000:00:14\.0: WARNING: Host System Error\n/,
    );
    assert.deepEqual(run.reset, RESET);
    assert.deepEqual(run.saved, [STATE]);
    const state = fs.readFileSync(path.join(run.home, STATE), "utf8");
    assert.match(
      state,
      /^Read at 2026-03-14 13:05:44 UTC, before the controller was reset\./,
    );
    assert.match(
      state,
      /\nThe kernel's last line about the controller: xhci_hcd 0000:00:14\.0: WARNING: Host System Error\n/,
    );
    assert.ok(
      state.endsWith(
        `\ndriver: xhci_hcd, power state: D0\n\nUSB devices still connected to it:\n${listed(ALL)}`,
      ),
    );
    assert.ok(
      run.calls.indexOf("date +%Y-%m-%d-%H%M") < run.calls.indexOf(RESET[0]),
      "the state was not saved before the reset",
    );
  });

  it("after HC died, resets without asking", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after: { 0: ALL } },
    });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /^The system gave up on the main USB controller\. The kernel's last line about it: xhci_hcd 0000:00:14\.0: HC died; cleaning up\n/,
    );
    assert.deepEqual(run.reset, RESET);
    assert.deepEqual(run.saved, [STATE]);
  });

  it("takes no account of a stuck device reset logged before the controller stopped", () => {
    const run = runRestore({
      kernel: [STARTED, STUCK, STOPPED],
      input: "YES\n",
      usb: { before: ALL },
    });
    assert.equal(run.status, 0);
    assert.deepEqual(run.reset, RESET);
  });

  it("stops before the bind when the unbind fails", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      markers: ["fail-unbind"],
      usb: { before: ALL },
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "Could not disconnect the controller from its driver. Nothing changed.\n",
    );
    assert.deepEqual(run.reset, WRITES.slice(0, 2));
    assert.deepEqual(run.sleeps, []);
  });

  it("exits 1, without waiting for devices, when the bind fails", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      markers: ["fail-bind"],
      usb: { before: ALL },
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "The controller did not come back. A restart will reset it.\n",
    );
    assert.deepEqual(run.reset, WRITES);
    assert.deepEqual(run.sleeps, []);
  });
});

describe("restore-usb-controller.sh, waiting for the devices after the reset", () => {
  it("reads the list once a second from the moment of the reset, when the system has found no device yet, and prints it once it has stayed the same for 3 seconds", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: {
        before: [],
        after: { 0: [], 1: [HUB], 2: [HUB, FAST_HUB], 3: ALL },
      },
    });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.equal(
      run.stdout,
      [
        `The system gave up on the main USB controller. The kernel's last line about it: ${DIED}\n`,
        `Saved the controller's state to ${path.join(run.home, STATE)}\n`,
        "Resetting the main USB controller. sudo will ask for your password.\n",
        WAITING,
        `The kernel's last line about the controller: ${DIED}\n`,
        "USB devices connected to it now:\n",
        listed(ALL),
        SLOWER,
      ].join(""),
    );
    assert.deepEqual(run.sleeps, seconds(6));
    assert.deepEqual(
      run.calls.slice(run.calls.indexOf(WRITES[2]) + 2),
      [...seconds(6), LAST_WORD, SETTLE],
      "after the bind, the script did not wait for the devices, then read the kernel's last line, then wait for the device manager",
    );
  });

  it("does not take a pause between two devices for the end of the list", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after: { 0: [HUB], 3: [HUB, YETI] } },
    });
    assert.equal(run.status, 0);
    assert.ok(
      run.stdout.endsWith(
        `USB devices connected to it now:\n${listed([HUB, YETI])}${SLOWER}`,
      ),
    );
    assert.deepEqual(run.sleeps, seconds(6));
  });

  it("takes devices that are all there at the first reading as back after 3 seconds", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after: { 0: ALL } },
    });
    assert.equal(run.status, 0);
    assert.ok(
      run.stdout.endsWith(
        `USB devices connected to it now:\n${listed(ALL)}${SLOWER}`,
      ),
    );
    assert.deepEqual(run.sleeps, seconds(3));
  });

  it("stops waiting after 30 seconds, lists the devices that are there and says their list was still changing", () => {
    const after = {};
    for (let second = 0; second <= 30; second += 1) {
      after[second] = second % 2 === 0 ? [HUB] : [HUB, YETI];
    }
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after },
    });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.ok(
      run.stdout.endsWith(
        `USB devices connected to it after 30 seconds, with their list still changing:\n${listed([HUB])}${SLOWER}`,
      ),
    );
    assert.deepEqual(run.sleeps, seconds(30));
    assert.deepEqual(run.reset, RESET);
  });

  it("exits 1 and says USB is still down when no device comes back within 30 seconds", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after: { 0: [] } },
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "No USB device came back within 30 seconds, so USB is still down. Restart the laptop.\n",
    );
    assert.ok(
      run.stdout.endsWith(
        `${WAITING}The kernel's last line about the controller: ${DIED}\n`,
      ),
    );
    assert.deepEqual(run.sleeps, seconds(30));
    assert.deepEqual(run.reset, WRITES);
  });
});
