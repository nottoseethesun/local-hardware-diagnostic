"use strict";

/**
 * @file tests/restore-usb-controller.test.js
 * @description When `bin/restore-usb-controller.sh` resets the laptop's
 *   main USB controller, and when it leaves it alone. The script decides
 *   from this boot's kernel log: it resets after the kernel's "HC died"
 *   or "Host System Error" about the controller, asks for a typed YES
 *   first after the second, and changes nothing in every other case. The
 *   reset itself is two writes made with `sudo`, which cut off every USB
 *   device, so no test makes them: each runs the script in a sandbox
 *   (`tests/helpers/sandbox.js`) in which a stand-in records what `sudo`
 *   was asked to write and writes nothing, and the kernel log is a
 *   fixture the test gives. The script still reads the list of USB
 *   devices from the laptop itself, read-only, so no test checks that
 *   list. In every sandbox the clock reads 2026-03-14 13:05, which names
 *   the file the script saves the controller's state in.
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

/** The reset: what sudo is asked to write, then the wait for devices. */
const RESET = [
  "sudo tee /sys/bus/pci/drivers/xhci_hcd/unbind",
  "sudo was given: 0000:00:14.0",
  "sudo tee /sys/bus/pci/drivers/xhci_hcd/bind",
  "sudo was given: 0000:00:14.0",
  "udevadm settle --timeout=15",
];

/** The saved state's path below the home folder, at the sandbox's time. */
const STATE =
  "logs/usb-evidence/2026-03-14-1305-state-before-controller-reset.txt";

/**
 * What one run of `bin/restore-usb-controller.sh` gave.
 * @typedef {object} RestoreRun
 * @property {number|null} status  The exit status.
 * @property {string} stdout  What it printed to standard output.
 * @property {string} stderr  What it printed to standard error.
 * @property {string[]} calls  Every call a stand-in recorded, in order.
 * @property {string[]} reset  Those of the calls that belong to the
 *   reset: to `sudo`, and to `udevadm`.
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
  const result = sandbox.run(SCRIPT, setup.args ?? [], {
    input: setup.input,
    env: setup.env,
  });
  const calls = sandbox.calls();
  return {
    ...result,
    calls,
    reset: calls.filter((call) => /^(sudo|udevadm)\b/.test(call)),
    home: sandbox.home,
    saved: sandbox.homeFiles(),
  };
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
  it("leaves a working controller alone", () => {
    const run = runRestore({ kernel: [STARTED] });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /^The main USB controller has not failed, so this leaves it alone\. Devices connected to it:\n/,
    );
    assert.deepEqual(run.reset, []);
    assert.deepEqual(run.saved, []);
  });

  it("goes by the kernel's last line: a controller that started again after it died is working", () => {
    const run = runRestore({ kernel: [STARTED, DIED, STARTED] });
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

  it("with --check says a failed controller can be restored, and changes nothing", () => {
    for (const failure of [STOPPED, DIED]) {
      const run = runRestore({
        args: ["--check"],
        kernel: [STARTED, failure],
        input: "YES\n",
      });
      assert.equal(run.status, 0);
      assert.ok(
        run.stdout.endsWith(
          "\nRun it without --check to restore the controller.\n",
        ),
      );
      assert.deepEqual(run.reset, []);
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
  it("after a Host System Error and a typed YES, saves the controller's state, then unbinds it, binds it and waits for its devices", () => {
    const run = runRestore({ kernel: [STARTED, STOPPED], input: "YES\n" });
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
      run.calls.indexOf("date +%Y-%m-%d-%H%M") < run.calls.indexOf(RESET[0]),
      "the state was not saved before the reset",
    );
  });

  it("after HC died, resets without asking", () => {
    const run = runRestore({ kernel: [STARTED, DIED] });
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
    });
    assert.equal(run.status, 0);
    assert.deepEqual(run.reset, RESET);
  });

  it("stops before the bind when the unbind fails", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      markers: ["fail-unbind"],
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "Could not disconnect the controller from its driver. Nothing changed.\n",
    );
    assert.deepEqual(run.reset, RESET.slice(0, 2));
  });

  it("exits 1, without waiting for devices, when the bind fails", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      markers: ["fail-bind"],
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "The controller did not come back. A restart will reset it.\n",
    );
    assert.deepEqual(run.reset, RESET.slice(0, 4));
  });
});
