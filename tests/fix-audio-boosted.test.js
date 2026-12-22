"use strict";

/**
 * @file tests/fix-audio-boosted.test.js
 * @description The tests of `bin/fix-audio.sh` with `--yeti-boosted`.
 *   That option makes the script check Yeti-Boosted, a louder copy of
 *   the Yeti X. The Yeti X alone must feed
 *   Yeti-Boosted, and Yeti-Boosted must pick up sound. Then the script
 *   makes it the default microphone.
 *
 *   Each test runs the script in a sandbox, through
 *   `tests/helpers/audio-scene.js`, as `tests/fix-audio.test.js` tells.
 *   The tests of the script without the option are in that file.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  APPS,
  BOOSTED,
  BRIO,
  LOG,
  RESTART,
  SELECT,
  STAND_IN,
  TONE,
  YETI,
  callsTo,
  runAudio,
} = require("./helpers/audio-scene");

describe("fix-audio.sh, repairing with --yeti-boosted", () => {
  it("restarts the audio services with one command, then makes Yeti-Boosted the default once the Yeti X feeds it and it picks up sound", () => {
    const run = runAudio({ args: BOOSTED, before: STAND_IN });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.equal(
      run.stdout,
      [
        `Saving the log to ${path.join(run.home, LOG)}`,
        "Before the restart:",
        "The Yeti X gives the audio services no microphone.",
        `Yeti-Boosted is carrying another microphone in its place: ${BRIO}`,
        "From that one it picked up no sound data at all.",
        `Restarting the audio services: ${RESTART}`,
        "Waiting up to 15 seconds for the microphones to come back.",
        "After the restart:",
        `The Yeti X feeds Yeti-Boosted, which picked up ${TONE}.`,
        "Yeti-Boosted is now the default microphone.",
        "",
        APPS,
      ].join("\n"),
    );
    assert.deepEqual(callsTo(run, "systemctl"), [RESTART]);
    assert.deepEqual(
      run.calls.filter((call) => call.startsWith("pactl set-")),
      [SELECT],
    );
    assert.ok(run.calls.indexOf(RESTART) < run.calls.indexOf(SELECT));
  });

  it("calls a stand-in microphone a fault, even when Yeti-Boosted picks up sound from it", () => {
    const run = runAudio({
      args: BOOSTED,
      before: STAND_IN,
      after: { ...STAND_IN, boostedSound: "tone" },
    });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      new RegExp(
        [
          "After the restart:",
          "The Yeti X gives the audio services no microphone\\.",
          `Yeti-Boosted is carrying another microphone in its place: ${BRIO}`,
          "From that one it picked up sound: loudest moment -12\\.0 dB",
        ].join("\n"),
      ),
    );
    assert.deepEqual(callsTo(run, "systemctl"), [RESTART]);
    assert.equal(run.calls.includes(SELECT), false);
    assert.ok(run.stdout.endsWith(APPS));
  });

  it("reports silence when the Yeti X feeds Yeti-Boosted and neither gives sound", () => {
    const zeros = runAudio({
      args: BOOSTED,
      after: { boostedSound: "zeros", yetiSound: "zeros" },
    });
    const nothing = runAudio({
      args: BOOSTED,
      after: { boostedSound: "none", yetiSound: "none" },
    });
    assert.equal(zeros.status, 1);
    assert.match(
      zeros.stdout,
      /\nThe Yeti X feeds Yeti-Boosted, but Yeti-Boosted picked up silence: every sample was zero\.\nListening to the Yeti X itself gave silence: every sample was zero\.\n/,
    );
    assert.match(
      zeros.stdout,
      /\nA Yeti X muted with a button of its own is also silent\.\n/,
    );
    assert.equal(zeros.calls.includes(SELECT), false);
    assert.equal(nothing.status, 1);
    assert.match(
      nothing.stdout,
      /\nThe Yeti X feeds Yeti-Boosted, but Yeti-Boosted picked up no sound data at all\.\nListening to the Yeti X itself gave no sound data at all\.\n/,
    );
  });

  it("says Yeti-Boosted is muted, and gives no USB report for it", () => {
    const run = runAudio({
      args: BOOSTED,
      after: { boostedSound: "zeros", muted: true },
    });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nThe Yeti X feeds Yeti-Boosted, but Yeti-Boosted is muted in the sound settings\.\nThis is a setting, not a USB fault\. To unmute it: pactl set-source-mute yeti_boosted 0\n/,
    );
    assert.doesNotMatch(run.stdout, /kernel/);
    assert.equal(run.calls.includes(SELECT), false);
  });

  it("says the Yeti X's sound is not passed on when only Yeti-Boosted is silent", () => {
    const run = runAudio({ args: BOOSTED, after: { boostedSound: "zeros" } });
    assert.equal(run.status, 1);
    assert.ok(
      run.stdout.includes(
        [
          "The Yeti X gives sound, but Yeti-Boosted, which it feeds, picked up silence: every sample was zero.",
          `Listening to the Yeti X itself gave ${TONE}.`,
          "This is not a USB fault. Yeti-Boosted's volume may be at zero: see Settings, under Sound.",
          "",
        ].join("\n"),
      ),
    );
    assert.doesNotMatch(run.stdout, /kernel/);
  });

  it("says what feeds Yeti-Boosted when the Yeti X's microphone is there and is not it", () => {
    const other = runAudio({ args: BOOSTED, after: { feeder: BRIO } });
    const none = runAudio({ args: BOOSTED, after: { feeder: null } });
    assert.equal(other.status, 1);
    assert.ok(
      other.stdout.includes(
        [
          "The Yeti X's microphone is there, but it is not what feeds Yeti-Boosted.",
          `The Yeti X's microphone: ${YETI}`,
          `What feeds Yeti-Boosted: ${BRIO}`,
          "This is a wrong connection inside the audio services, not a USB fault.",
          "",
        ].join("\n"),
      ),
    );
    assert.equal(other.calls.includes(SELECT), false);
    assert.equal(none.status, 1);
    assert.match(none.stdout, /\nWhat feeds Yeti-Boosted: nothing\n/);
  });

  it("says Yeti-Boosted does not exist when the audio services list none", () => {
    const run = runAudio({ args: BOOSTED, after: { boosted: false } });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nYeti-Boosted does not exist: the audio services did not create it\.\nIts definition is ~\/\.config\/pipewire\/pipewire\.conf\.d\/yeti-boosted\.conf\.\n/,
    );
    assert.equal(run.calls.includes(SELECT), false);
  });

  it("says the audio services do not answer, and that it cannot name the apps", () => {
    const run = runAudio({
      args: BOOSTED,
      before: { service: false },
      after: { service: false },
    });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nBefore the restart:\nThe audio services do not answer\.\n/,
    );
    assert.match(
      run.stdout,
      /\nAfter the restart:\nThe audio services do not answer\.\n/,
    );
    assert.ok(
      run.stdout.endsWith(
        [
          "The audio services did not say which apps were connected before the restart.",
          "Close completely and open again each app that uses a microphone.",
          "",
        ].join("\n"),
      ),
    );
    assert.deepEqual(callsTo(run, "systemctl"), [RESTART]);
  });

  it("exits 1 when the restart command fails, even if Yeti-Boosted then works", () => {
    const run = runAudio({ args: BOOSTED, files: { "fail-restart": "" } });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nFailed to restart pipewire\.service: Unit pipewire\.service not found\.\nThe restart did not finish cleanly\.\n/,
    );
    assert.match(
      run.stdout,
      /\nYeti-Boosted is now the default microphone\.\n/,
    );
  });

  it("exits 1 when Yeti-Boosted cannot be made the default microphone", () => {
    const run = runAudio({ args: BOOSTED, files: { "fail-set-default": "" } });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nYeti-Boosted could not be made the default microphone\. Choose it in Settings, under Sound\.\n/,
    );
  });

  it("says no app needs reopening when only the desktop's own programs were connected", () => {
    const clients = [
      "Client #33",
      '\t\tapplication.name = "Mutter"',
      '\t\tapplication.process.binary = "gnome-shell"',
      "",
      "Client #40",
      '\t\tapplication.name = "WirePlumber"',
      '\t\tapplication.process.binary = "wireplumber"',
      "",
    ].join("\n");
    const run = runAudio({
      args: BOOSTED,
      files: { "pactl-clients.txt": clients },
    });
    assert.equal(run.status, 0);
    assert.ok(
      run.stdout.endsWith(
        "\nNo app was connected to the audio services before the restart, so none needs reopening.\n",
      ),
    );
  });

  it("checks for the microphones up to 15 times, a second apart, and not at all once they are listed", () => {
    const gone = runAudio({ args: BOOSTED, after: STAND_IN });
    const back = runAudio({ args: BOOSTED });
    assert.deepEqual(callsTo(gone, "sleep"), new Array(15).fill("sleep 1"));
    assert.deepEqual(callsTo(back, "sleep"), []);
  });
});
