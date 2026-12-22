"use strict";

/**
 * @file tests/fix-audio-settings.test.js
 * @description The tests of `bin/fix-audio.sh` with a settings file. The
 *   file can name another USB microphone in place of the Yeti X. It gives
 *   the name the script's words use, and the USB ID. It also gives how
 *   the microphone's name starts in the audio services. The script then
 *   checks that microphone, and makes it the default. Its report on USB
 *   names it too.
 *
 *   The made-up audio services always list the webcam's microphone, a
 *   Logitech BRIO. So most tests name the BRIO in the settings file. Each
 *   runs in a sandbox, through `tests/helpers/audio-scene.js`.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  BOOSTED,
  BRIO,
  TONE,
  callsTo,
  runAudio,
  sound,
} = require("./helpers/audio-scene");

/** The settings that name the webcam's microphone, the BRIO. */
const BRIO_SETTINGS = Object.freeze({
  microphone: {
    name: "Logitech BRIO",
    usbId: "046d:085e",
    sourcePrefix: "alsa_input.usb-046d_Logitech_BRIO",
  },
});

/** The fixtures in which the BRIO gives a tone, before and after. */
const BRIO_TONE = Object.freeze({
  [`sound.${BRIO}.before`]: sound("tone"),
  [`sound.${BRIO}.after`]: sound("tone"),
});

describe("fix-audio.sh, with a settings file", () => {
  it("repairs the microphone the settings file names, and makes it the default", () => {
    const run = runAudio({ settings: BRIO_SETTINGS, files: BRIO_TONE });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.ok(
      run.stdout.includes(
        [
          "After the restart:",
          `The Logitech BRIO picked up ${TONE}.`,
          "The Logitech BRIO is now the default microphone.",
          "",
        ].join("\n"),
      ),
    );
    assert.doesNotMatch(run.stdout, /Yeti/);
    const listened = callsTo(run, "parec").map(
      (call) => call.match(/--device=(\S+)/)[1],
    );
    assert.deepEqual(listened, [BRIO, BRIO]);
    assert.ok(run.calls.includes(`pactl get-source-mute ${BRIO}`));
    assert.deepEqual(
      run.calls.filter((call) => call.startsWith("pactl set-")),
      [`pactl set-default-source ${BRIO}`],
    );
  });

  it("with --yeti-boosted, checks that the microphone named feeds Yeti-Boosted", () => {
    const fed = { feeder: BRIO };
    const run = runAudio({
      args: BOOSTED,
      settings: BRIO_SETTINGS,
      files: BRIO_TONE,
      before: fed,
      after: fed,
    });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /\nThe Logitech BRIO feeds Yeti-Boosted, which picked up sound: .*\nYeti-Boosted is now the default microphone\.\n/,
    );
  });

  it("names that microphone in its report on USB, found by its USB ID", () => {
    const run = runAudio({
      args: ["--log-only"],
      settings: {
        microphone: {
          name: "Rode NT-USB",
          usbId: "19f7:0003",
          sourcePrefix: "alsa_input.usb-RODE_Microphones_RODE_NT-USB",
        },
      },
    });
    assert.equal(run.status, 0);
    assert.ok(
      run.stdout.endsWith(
        [
          "The Rode NT-USB gives the audio services no microphone.",
          "Likely USB fault: the system does not list the Rode NT-USB as a USB device, so it is unplugged or has dropped off USB.",
          "Nothing was restarted or changed.",
          "",
        ].join("\n"),
      ),
    );
  });

  it("refuses a settings file with a problem, before it saves or restarts anything", () => {
    const run = runAudio({ settings: { microphone: { name: "Rode NT-USB" } } });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(
      run.stderr,
      /settings\.json → microphone\.usbId is missing\n.*settings\.json → microphone\.sourcePrefix is missing\nFix the settings file, then run this again\. Nothing was saved, restarted or changed\.\n$/,
    );
    assert.deepEqual(run.calls, ["id -u"]);
    assert.deepEqual(run.logs, []);
  });

  it("still prints its help when the settings file is broken", () => {
    const run = runAudio({ args: ["--help"], settings: "{ broken" });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.match(run.stdout, /^fix-audio\.sh\n/);
  });
});
