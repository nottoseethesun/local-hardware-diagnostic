"use strict";

/**
 * @file tests/restore-usb-controller-wait.test.js
 * @description What `bin/restore-usb-controller.sh` does after it has
 *   reset the laptop's main USB controller. These tests cover how it waits
 *   for the devices to come back. They also cover what it says when the
 *   controller fails again.
 *
 *   After a reset, the system finds the devices one after another over
 *   several seconds. So the script reads their list once a second, until
 *   it has stopped changing. The controller can also fail again within
 *   those seconds. So the script reads the kernel log and the list again
 *   after all the waiting. It goes by that last reading.
 *
 *   Each test runs the script through `runRestore`
 *   (`tests/helpers/usb-scene.js`). It gives the script a made-up list of
 *   devices and a made-up kernel log. Both change second by second after
 *   the reset. The stand-in for `sleep` returns at once, so no test waits
 *   a real second. No test reads the computer's own devices.
 *
 *   The tests of when the script resets the controller are in
 *   `tests/restore-usb-controller.test.js`.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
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
  WAITING,
  WRITES,
  YETI,
  listed,
  runRestore,
  seconds,
} = require("./helpers/usb-scene");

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
        `The kernel's last line about the controller: ${STARTED}\n`,
        "USB devices connected to it now:\n",
        listed(ALL),
        SLOWER,
      ].join(""),
    );
    assert.deepEqual(run.sleeps, seconds(6));
    assert.deepEqual(
      run.calls.slice(run.calls.indexOf(WRITES[2]) + 2),
      [...seconds(6), SETTLE, LAST_WORD, LAST_WORD],
      "after the bind, the script did not wait for the devices, then for the device manager, and only then read the kernel log",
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
        `${WAITING}The kernel's last line about the controller: ${STARTED}\n`,
      ),
    );
    assert.deepEqual(run.sleeps, seconds(30));
    assert.deepEqual(run.reset, WRITES);
  });
});

describe("restore-usb-controller.sh, when the controller fails again after the reset", () => {
  it("says so and exits 1, with no list, when the kernel log says it failed while the script waited for the device manager: with the devices gone, and with the devices still listed", () => {
    const failures = [
      { line: DIED, left: [] },
      { line: STOPPED, left: ALL },
    ];
    for (const { line, left } of failures) {
      const run = runRestore({
        kernel: [STARTED, STOPPED],
        input: "YES\n",
        usb: { before: ALL, after: { 0: ALL, 5: left } },
        kernelAfter: { 5: [line] },
        settleSeconds: 4,
      });
      assert.equal(run.status, 1, line);
      assert.equal(run.stderr, FAILED_AGAIN);
      assert.ok(
        run.stdout.endsWith(
          `${WAITING}The kernel's last line about the controller: ${line}\n`,
        ),
        line,
      );
      assert.deepEqual(run.sleeps, seconds(3));
      assert.deepEqual(run.reset, RESET);
      assert.deepEqual(run.calls.slice(run.calls.indexOf(WRITES[2]) + 2), [
        ...seconds(3),
        SETTLE,
        LAST_WORD,
      ]);
    }
  });

  it("says so and exits 1 when the kernel has logged a blocked memory access by the controller since it started, though the system still lists the devices", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after: { 0: ALL } },
      kernelAfter: { 2: [BLOCKED] },
    });
    assert.equal(run.status, 1);
    assert.equal(run.stderr, BLOCKED_AGAIN);
    assert.ok(
      run.stdout.endsWith(
        `${WAITING}The kernel's last line about the controller: ${STARTED}\n`,
      ),
    );
    assert.deepEqual(run.reset, RESET);
  });

  it("takes no account of a blocked memory access logged before the controller started again", () => {
    const run = runRestore({
      kernel: [STARTED, BLOCKED, DIED],
      usb: { before: [], after: { 0: ALL } },
    });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.ok(
      run.stdout.endsWith(
        `USB devices connected to it now:\n${listed(ALL)}${SLOWER}`,
      ),
    );
  });

  it("stops waiting as soon as every device that came back is gone again, and does not wait for the device manager", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after: { 0: [HUB], 1: ALL, 2: [] } },
      kernelAfter: { 2: [DIED] },
    });
    assert.equal(run.status, 1);
    assert.equal(run.stderr, FAILED_AGAIN);
    assert.ok(
      run.stdout.endsWith(
        `${WAITING}The kernel's last line about the controller: ${DIED}\n`,
      ),
    );
    assert.deepEqual(run.sleeps, seconds(2));
    assert.deepEqual(run.reset, WRITES);
  });

  it("says so when the devices are gone again and the kernel log does not say why", () => {
    const run = runRestore({
      kernel: [STARTED, DIED],
      usb: { before: [], after: { 0: ALL, 1: [] } },
    });
    assert.equal(run.status, 1);
    assert.equal(run.stderr, FAILED_AGAIN);
    assert.ok(
      run.stdout.endsWith(
        `${WAITING}The kernel's last line about the controller: ${STARTED}\n`,
      ),
    );
    assert.deepEqual(run.sleeps, seconds(1));
  });
});
