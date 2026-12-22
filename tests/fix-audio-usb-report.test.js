"use strict";

/**
 * @file tests/fix-audio-usb-report.test.js
 * @description The tests of what `bin/fix-audio.sh` says about USB. The
 *   script reports on USB when it finds the Yeti X missing or silent.
 *   The report's first line names the likely fault. Then it lists each
 *   kind of error with its count and times. Last comes the count of
 *   errors for each device. It draws on the kernel's messages of the last
 *   three hours. It also uses the device manager's list of USB devices.
 *
 *   Each test gives the script made-up kernel messages. It runs the
 *   script in a sandbox, through `tests/helpers/audio-scene.js`. It uses
 *   `--log-only`, which prints the same report and restarts nothing. The
 *   shared list of USB devices has the Yeti X at port 1-6.2.2. It also
 *   has a keyboard at 1-6.3.1 and a hub at 2-2.
 *
 *   The tests of how the script repairs and keeps its log are in
 *   `tests/fix-audio.test.js`.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  BRIO,
  kernel,
  runAudio,
  usbRecordsWithoutYeti,
} = require("./helpers/audio-scene");

/** The scene in which the Yeti X gives the audio services no microphone. */
const NO_MICROPHONE = {
  yeti: false,
  feeder: BRIO,
  boostedSound: "none",
  yetiSound: "none",
};

/** The kernel's two lines for the main USB controller stopping itself. */
const STOPPED = [
  kernel("12:26:45", "xhci_hcd 0000:00:14.0: WARNING: Host System Error"),
  kernel(
    "12:26:45",
    "DMAR: [DMA Read NO_PASID] Request device [0000:00:14.0] fault addr 0x400ff123000 [fault reason 0x04] Access beyond MGAW",
  ),
];

/**
 * The USB report that a `--log-only` run prints in the scene
 * `NO_MICROPHONE`. It is the run's output after the script's words on
 * Yeti-Boosted. The last of those says what Yeti-Boosted picked up from
 * the webcam's microphone. The closing line is left out. The test fails
 * unless the run exits 0 and prints that last line.
 * @param {string[]} messages  The kernel's messages.
 * @param {object} [setup]  More of `runAudio`'s setup.
 * @returns {string}
 */
function report(messages, setup = {}) {
  const run = runAudio({
    args: ["--log-only"],
    before: NO_MICROPHONE,
    kernel: messages,
    ...setup,
  });
  assert.equal(run.status, 0);
  const marker = "From that one it picked up no sound data at all.\n";
  const start = run.stdout.indexOf(marker);
  assert.notEqual(start, -1, run.stdout);
  return run.stdout
    .slice(start + marker.length)
    .replace(/Nothing was restarted or changed\.\n$/, "");
}

describe("fix-audio.sh, naming the likely USB fault", () => {
  it("names a stopped controller, and points to restore-usb-controller.sh", () => {
    assert.equal(
      report(STOPPED),
      [
        "Likely USB fault: a USB controller has stopped working.",
        "In the last three hours the kernel logged:",
        "  - The USB controller at 0000:00:14.0 stopped working at 12:26:45 and has not started again.",
        "    Every device on a stopped controller is cut off until the controller is reset or the laptop restarts.",
        "    restore-usb-controller.sh, in the same folder as this script, resets the main controller without a",
        "    restart; its --check option says whether it applies.",
        "  - The system blocked a memory access by a USB controller (a DMAR fault) once, at 12:26:45.",
        "",
      ].join("\n"),
    );
  });

  it("counts a controller as stopped after HC died as well", () => {
    const text = report([
      kernel("23:45:10", "xhci_hcd 0000:00:14.0: HC died; cleaning up"),
    ]);
    assert.match(
      text,
      /^Likely USB fault: a USB controller has stopped working\.\n/,
    );
    assert.match(
      text,
      /stopped working at 23:45:10 and has not started again\.\n/,
    );
  });

  it("does not call a controller stopped once the kernel logged its start again", () => {
    const text = report([
      ...STOPPED,
      kernel(
        "12:50:01",
        "xhci_hcd 0000:00:14.0: new USB bus registered, assigned bus number 1",
      ),
    ]);
    assert.match(
      text,
      /^Likely USB fault: USB errors on a controller or on other devices\.\n/,
    );
    assert.match(
      text,
      /\n {2}- The USB controller at 0000:00:14\.0 stopped working at 12:26:45 and started again at 12:50:01\.\n/,
    );
    assert.doesNotMatch(text, /restore-usb-controller\.sh/);
  });

  it("keeps a controller stopped when only another controller started", () => {
    const text = report([
      ...STOPPED,
      kernel(
        "12:50:01",
        "xhci_hcd 0000:0e:00.0: new USB bus registered, assigned bus number 3",
      ),
    ]);
    assert.match(
      text,
      /^Likely USB fault: a USB controller has stopped working\.\n/,
    );
    assert.match(
      text,
      /0000:00:14\.0 stopped working at 12:26:45 and has not started again\.\n/,
    );
  });

  it("says the system does not list the Yeti X when the device manager has no record of it", () => {
    assert.equal(
      report([], { files: { "udev-export-db.txt": usbRecordsWithoutYeti() } }),
      "Likely USB fault: the system does not list the Yeti X as a USB device, so it is unplugged or has dropped off USB.\n",
    );
  });

  it("names the Yeti X when the errors are at its port", () => {
    const setup = "1:1: cannot set freq 48000 to ep 0x1";
    assert.equal(
      report([
        kernel("11:21:53", `usb 1-6.2.2: ${setup}`),
        kernel("11:30:00", "usb 1-6.2.2: 1:1: usb_set_interface failed (-110)"),
        kernel("11:52:53", `usb 1-6.2.2: ${setup}`),
      ]),
      [
        "Likely USB fault: the Yeti X is giving USB errors.",
        "In the last three hours the kernel logged:",
        "  - USB devices failed setup commands 3 times, from 11:21:53 to 11:52:53.",
        "  Errors by device, in the order each first gave one:",
        "    Yeti X (port 1-6.2.2): 3",
        "",
      ].join("\n"),
    );
  });

  it("names other devices when the Yeti X's port has no error", () => {
    const reset = "reset full-speed USB device number 12 using xhci_hcd";
    assert.equal(
      report([
        kernel("11:21:47", `usb 1-6.3.1: ${reset}`),
        kernel("11:21:47", `usb 1-6.3.1: ${reset}`),
        kernel(
          "11:22:10",
          "usb 1-9: reset high-speed USB device number 4 using xhci_hcd",
        ),
      ]),
      [
        "Likely USB fault: USB errors on a controller or on other devices.",
        "In the last three hours the kernel logged:",
        "  - USB devices were reset 3 times, from 11:21:47 to 11:22:10.",
        "  Errors by device, in the order each first gave one:",
        "    HP 400 Backlit Wired Keyboard (port 1-6.3.1): 2",
        "    unnamed device (port 1-9): 1",
        "",
      ].join("\n"),
    );
  });

  it("says USB may not be the cause when the kernel logged no USB error", () => {
    assert.equal(
      report([
        kernel("12:00:00", "wlp0s20f3: Limiting TX power to 30 (30 - 0) dBm"),
      ]),
      "The kernel logged no USB errors in the last three hours, so USB may not be the cause.\n",
    );
  });
});

describe("fix-audio.sh, counting USB errors", () => {
  it("counts lost transfers in each wording the kernel uses", () => {
    const text = report([
      kernel(
        "11:21:44",
        "xhci_hcd 0000:00:14.0: ERROR Transfer event TRB DMA ptr not part of current TD ep_index 3 comp_code 13",
      ),
      kernel(
        "11:21:44",
        "xhci_hcd 0000:00:14.0: Event dma 0x0000000100000c60 for ep 3 status 13 not part of TD at 0000000100000c70 - 0000000100000c70",
      ),
      kernel(
        "11:21:44",
        "xhci_hcd 0000:00:14.0: ERROR Unknown event condition 198 for slot 5 ep 3 , HC probably busted",
      ),
    ]);
    assert.match(
      text,
      /\n {2}- A USB controller lost track of data transfers 3 times, all at 11:21:44\.\n/,
    );
  });

  it("counts a blocked memory access only when the device is a USB controller", () => {
    const fault = (device) =>
      kernel(
        "12:26:45",
        `DMAR: [DMA Read NO_PASID] Request device [${device}] fault addr 0x400ff123000 [fault reason 0x04] Access beyond MGAW`,
      );
    const other = report([fault("0000:00:02.0")]);
    const controller = report([
      kernel("12:00:00", "xhci_hcd 0000:00:14.0: xHCI Host Controller"),
      fault("0000:00:14.0"),
    ]);
    assert.match(
      other,
      /^The kernel logged no USB errors in the last three hours/,
    );
    assert.match(
      controller,
      /\n {2}- The system blocked a memory access by a USB controller \(a DMAR fault\) once, at 12:26:45\.\n/,
    );
  });

  it("names the hub port that could not start a device, and what is listed there", () => {
    const text = report([
      kernel(
        "10:21:27",
        "usb 2-2-port1: Cannot enable. Maybe the USB cable is bad?",
      ),
      kernel("10:21:28", "usb 2-2-port1: config error"),
      kernel(
        "10:21:31",
        "usb usb1-port6: Cannot enable. Maybe the USB cable is bad?",
      ),
    ]);
    assert.match(
      text,
      /\n {2}- Hub ports failed to start a device 3 times, from 10:21:27 to 10:21:31\.\n/,
    );
    assert.ok(
      text.endsWith(
        [
          "  Errors by device, in the order each first gave one:",
          "    port 1 of USB 3.1 Gen 2 HUB 1 (2-2), where no device is listed: 2",
          "    port 6 of xHCI Host Controller (usb1), where USB 2.0 HUB 1 is listed: 1",
          "",
        ].join("\n"),
      ),
    );
  });

  it("lists disconnects without counting them as errors", () => {
    assert.equal(
      report([
        kernel("11:34:48", "usb 1-6.3.1: USB disconnect, device number 12"),
      ]),
      [
        "The kernel logged no USB errors in the last three hours, so USB may not be the cause.",
        "In the last three hours the kernel logged:",
        "  - USB devices disconnected once, at 11:34:48. Unplugging a device logs this too.",
        "",
      ].join("\n"),
    );
  });
});

describe("fix-audio.sh, when it cannot read what the report needs", () => {
  it("says it cannot tell whether USB is the cause when the kernel log gives no answer", () => {
    const run = runAudio({
      args: ["--log-only"],
      before: NO_MICROPHONE,
      kernel: STOPPED,
      files: { "no-kernel-log": "" },
    });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /\nThe kernel log gave no answer, so this cannot say whether USB is the cause\.\n/,
    );
    assert.doesNotMatch(run.stdout, /Likely USB fault/);
    assert.match(run.log, /\n\(it ended with exit status 1\)\n/);
  });

  it("says it cannot tell whether the Yeti X is listed when the device manager gives no answer", () => {
    const run = runAudio({
      args: ["--log-only"],
      before: NO_MICROPHONE,
      kernel: [
        kernel(
          "11:21:47",
          "usb 1-6.3.1: reset full-speed USB device number 12 using xhci_hcd",
        ),
      ],
      files: { "no-device-manager": "" },
    });
    assert.equal(run.status, 0);
    assert.ok(
      run.stdout.includes(
        [
          "Likely USB fault: USB errors on a controller or on other devices.",
          "The device manager gave no answer, so this cannot say whether the system lists the Yeti X as a USB device.",
          "In the last three hours the kernel logged:",
          "  - USB devices were reset once, at 11:21:47.",
          "  Errors by device, in the order each first gave one:",
          "    unnamed device (port 1-6.3.1): 1",
          "",
        ].join("\n"),
      ),
    );
    assert.match(run.log, /\n {2}\(the device manager gave no answer\)\n/);
  });

  it("adds the report, and the Yeti X's own mute button, when the Yeti X feeds Yeti-Boosted and both are silent", () => {
    const run = runAudio({
      args: ["--log-only"],
      before: { boostedSound: "zeros", yetiSound: "zeros" },
      kernel: [
        kernel(
          "11:21:53",
          "usb 1-6.2.2: 1:1: cannot set freq 48000 to ep 0x82",
        ),
      ],
    });
    assert.equal(run.status, 0);
    assert.ok(
      run.stdout.endsWith(
        [
          "Likely USB fault: the Yeti X is giving USB errors.",
          "In the last three hours the kernel logged:",
          "  - USB devices failed setup commands once, at 11:21:53.",
          "  Errors by device, in the order each first gave one:",
          "    Yeti X (port 1-6.2.2): 1",
          "A Yeti X muted with its own button, its light red, is also silent.",
          "Nothing was restarted or changed.",
          "",
        ].join("\n"),
      ),
    );
  });
});
