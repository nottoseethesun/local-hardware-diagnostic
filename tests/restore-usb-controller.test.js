"use strict";

/**
 * @file tests/restore-usb-controller.test.js
 * @description When `bin/restore-usb-controller.sh` resets the laptop's
 *   main USB controller, and when it leaves it alone. The script decides
 *   from this boot's kernel log. It resets after the kernel's "HC died"
 *   or "Host System Error" about the controller. After the second, it
 *   first asks for a typed YES. In every other case it changes nothing.
 *   These tests also cover its options and its help.
 *
 *   Each test runs the script through `runRestore`
 *   (`tests/helpers/usb-scene.js`), in a sandbox. There the kernel log
 *   and the list of USB devices are made up. A stand-in records the two
 *   writes of the reset, and makes neither.
 *
 *   The tests of the wait for the devices after the reset are in
 *   `tests/restore-usb-controller-wait.test.js`.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  ALL,
  BLOCKED,
  BLOCKED_AGAIN,
  DIED,
  RESET,
  SCRIPT,
  SETTING,
  STARTED,
  STATE,
  STOPPED,
  STUCK,
  WRITES,
  listed,
  runRestore,
  seconds,
} = require("./helpers/usb-scene");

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
      / takes the list as complete when it has stayed the same for 3 seconds\. It waits up to 30 seconds\. /,
    );
    assert.match(
      help,
      / The controller can fail again within seconds of a reset\. So the script looks once more before it lists the devices\. /,
    );
    assert.match(
      help,
      / No device came back after the reset\. - The controller failed again after the reset\. 2 An unknown option, or it was run with sudo\. /,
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

describe("restore-usb-controller.sh, its one setting: the controller's address", () => {
  /** Another controller's address, set in a copy of the script. */
  const OTHER = "0000:00:0d.0";

  /** A kernel line about the controller at that other address. */
  const about = (text) => `xhci_hcd ${OTHER}: ${text}`;

  it("names the address in one line of its code, its setting, and in no other", () => {
    const code = fs
      .readFileSync(SCRIPT, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
    assert.deepEqual(
      code.filter((line) => line.includes("00:14")),
      [SETTING],
    );
  });

  it("goes by the kernel's lines about the address in its setting, and by no other controller's", () => {
    const failed = runRestore({
      controller: OTHER,
      args: ["--check"],
      kernel: [about("HC died; cleaning up"), STARTED],
      usb: { before: ALL },
    });
    assert.equal(failed.status, 0);
    assert.equal(
      failed.stdout,
      `The system gave up on the main USB controller. The kernel's last line about it: ${about("HC died; cleaning up")}\n` +
        `Devices the system still has on it:\n${listed(ALL)}` +
        "Run it without --check to restore the controller.\n",
    );
    const working = runRestore({
      controller: OTHER,
      args: ["--check"],
      kernel: [about("xHCI Host Controller"), DIED],
      usb: { before: ALL },
    });
    assert.equal(working.status, 0);
    assert.equal(
      working.stdout,
      `The main USB controller has not failed, so this leaves it alone. Devices connected to it:\n${listed(ALL)}`,
    );
  });

  it("resets, reads and saves the controller at the address in its setting", () => {
    const run = runRestore({
      controller: OTHER,
      kernel: [about("xHCI Host Controller"), about("HC died; cleaning up")],
      usb: { before: ALL, after: { 0: ALL } },
    });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.deepEqual(
      run.reset,
      RESET.map((call) => call.replace("0000:00:14.0", OTHER)),
    );
    assert.ok(run.calls.includes(`lspci -vv -s ${OTHER}`));
    assert.match(
      fs.readFileSync(path.join(run.home, STATE), "utf8"),
      /\nThe kernel's last line about the controller: xhci_hcd 0000:00:0d\.0: HC died; cleaning up\n/,
    );
    assert.match(
      run.stdout,
      /\nThe kernel's last line about the controller: xhci_hcd 0000:00:0d\.0: xHCI Host Controller\n/,
    );
  });

  it("counts a stuck device reset only since its own controller stopped itself", () => {
    const run = runRestore({
      controller: OTHER,
      kernel: [about("WARNING: Host System Error"), STUCK, STOPPED],
    });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "A USB device reset is stuck in the kernel. The controller reset would wait on it and never finish, so restart the laptop instead. Nothing changed.\n",
    );
    assert.deepEqual(run.reset, []);
  });

  it("counts a blocked memory access only when it names the address in its setting", () => {
    const scene = {
      controller: OTHER,
      kernel: [about("xHCI Host Controller"), about("HC died; cleaning up")],
      usb: { before: [], after: { 0: ALL } },
    };
    const another = runRestore({ ...scene, kernelAfter: { 2: [BLOCKED] } });
    assert.equal(another.status, 0);
    assert.equal(another.stderr, "");
    const own = runRestore({
      ...scene,
      kernelAfter: { 2: [BLOCKED.replace("0000:00:14.0", OTHER)] },
    });
    assert.equal(own.status, 1);
    assert.equal(own.stderr, BLOCKED_AGAIN);
  });

  it("takes the address from the settings file, in place of its own line", () => {
    const run = runRestore({
      settings: { usbController: OTHER },
      kernel: [about("xHCI Host Controller"), about("HC died; cleaning up")],
      usb: { before: ALL, after: { 0: ALL } },
    });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.deepEqual(
      run.reset,
      RESET.map((call) => call.replace("0000:00:14.0", OTHER)),
    );
    assert.ok(run.calls.includes(`lspci -vv -s ${OTHER}`));
  });

  it("refuses a settings file with a problem, and changes nothing", () => {
    const run = runRestore({
      args: ["--check"],
      settings: { usbController: "00:14.0" },
      kernel: [STARTED, DIED],
    });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(
      run.stderr,
      /settings\.json → usbController must be a PCI address with its domain, in lowercase, such as 0000:00:14\.0; it is "00:14\.0"\nFix the settings file, then run this again\. Nothing changed\.\n$/,
    );
    assert.deepEqual(run.calls, ["id -u"]);
  });
});
