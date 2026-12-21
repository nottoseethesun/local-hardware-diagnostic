"use strict";

/**
 * @file tests/helpers/audio-scene.js
 * @description What the tests of `bin/fix-audio.sh` share: one call that
 *   runs the script in a sandbox against a made-up state of the audio
 *   services. The script looks at Yeti-Boosted twice, before it restarts
 *   the audio services and after, so a test describes two scenes, one
 *   for each phase, and the kernel's messages.
 *
 *   A scene says whether the audio services answer, which microphones
 *   they list, which one feeds Yeti-Boosted, what each gives when
 *   listened to, and whether Yeti-Boosted is muted. `runAudio` writes
 *   each scene as the fixtures the stand-in commands answer from
 *   (`tests/stand-ins/commands.sh`), runs the script, and gives back its
 *   exit status and output with the calls it made and the log it saved.
 *   It fails the test when the script ran `sudo`, which the script must
 *   never do, whatever the scene. The script reads two parts of itself
 *   in from the `lib/` folder beside its `bin/` folder, so `runAudio` can
 *   also start it by a bare file name, through a link in another folder,
 *   or as a copy of its one file with no `lib/` beside it.
 *   A test names only how its scenes differ from `WORKING`, in which the
 *   Yeti X feeds Yeti-Boosted and both give a steady tone.
 *
 *   It is a file of its own because two test files use it:
 *   `tests/fix-audio.test.js` and `tests/fix-audio-usb-report.test.js`.
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("./sandbox");

/** The script under test. */
const SCRIPT = path.join(__dirname, "..", "..", "bin", "fix-audio.sh");

/** The shared record of USB devices, in the device manager's format. */
const USB_RECORDS = path.join(
  __dirname,
  "..",
  "fixtures",
  "udev-export-db.txt",
);

/** The Yeti X's own microphone, as the audio services would name it. */
const YETI = "alsa_input.usb-Blue_Microphones_Yeti_X_TEST0001-00.iec958-stereo";

/** The webcam's microphone, which stands in when the Yeti X is gone. */
const BRIO = "alsa_input.usb-046d_Logitech_BRIO_TEST0002-03.analog-stereo";

/** The commands the script runs that a sandbox plays with the stand-in. */
const STAND_INS = [
  "date",
  "id",
  "journalctl",
  "lsusb",
  "pactl",
  "parec",
  "pw-link",
  "sleep",
  "sudo",
  "systemctl",
  "udevadm",
  "uptime",
  "wpctl",
];

/** The system tools the script and the stand-in run for real. */
const REAL_TOOLS = [
  "awk",
  "cat",
  "getopt",
  "mkdir",
  "od",
  "paste",
  "readlink",
  "sort",
  "tee",
  "timeout",
];

/** Samples in a sound fixture: a tenth of a second at 48,000 a second. */
const SAMPLES = 4800;

/**
 * What the audio services show in one phase of a run.
 * @typedef {object} Scene
 * @property {boolean} service  Whether the audio services answer.
 * @property {boolean} boosted  Whether they list Yeti-Boosted.
 * @property {boolean} yeti  Whether they list the Yeti X's microphone.
 * @property {string|null} feeder  The microphone connected to
 *   Yeti-Boosted, or null for none.
 * @property {"tone"|"zeros"|"none"} boostedSound  What listening to
 *   Yeti-Boosted gives: samples of 0.25 and -0.25 in turn, samples of
 *   zero, or no data.
 * @property {"tone"|"zeros"|"none"} yetiSound  The same for the Yeti X's
 *   microphone.
 * @property {boolean} muted  Whether Yeti-Boosted is muted.
 */

/** @type {Scene} The scene in which the Yeti X works. */
const WORKING = Object.freeze({
  service: true,
  boosted: true,
  yeti: true,
  feeder: YETI,
  boostedSound: "tone",
  yetiSound: "tone",
  muted: false,
});

/**
 * One line of the kernel's messages, as `journalctl -o short-iso` prints
 * it.
 * @param {string} time  The time of day, as `HH:MM:SS`.
 * @param {string} text  The kernel's message.
 * @returns {string}
 */
function kernel(time, text) {
  return `2026-03-14T${time}+0000 laptop kernel: ${text}`;
}

/**
 * The shared record of USB devices without the Yeti X, as when it is
 * unplugged.
 * @returns {string}
 */
function usbRecordsWithoutYeti() {
  return fs
    .readFileSync(USB_RECORDS, "utf8")
    .split("\n\n")
    .filter((block) => !block.includes("Yeti_X") && !block.includes("0aaf"))
    .join("\n\n");
}

/**
 * Raw sound, as 32-bit little-endian samples.
 * @param {"tone"|"zeros"} kind  A tone of 0.25 and -0.25 in turn, whose
 *   loudest moment and average are both -12.0 dB, or silence.
 * @returns {Buffer}
 */
function sound(kind) {
  const bytes = Buffer.alloc(SAMPLES * 4);
  if (kind === "tone") {
    for (let i = 0; i < SAMPLES; i += 1) {
      bytes.writeFloatLE(i % 2 === 0 ? 0.25 : -0.25, i * 4);
    }
  }
  return bytes;
}

/**
 * The connections between audio devices, as `pw-link -l` prints them.
 * @param {string|null} feeder  The microphone connected to Yeti-Boosted,
 *   or null for none.
 * @returns {string}
 */
function links(feeder) {
  const lines = [];
  for (const side of ["FL", "FR"]) {
    if (feeder !== null) {
      lines.push(
        `yeti_boosted_capture:input_${side}`,
        `  |<- ${feeder}:capture_${side}`,
        `${feeder}:capture_${side}`,
        `  |-> yeti_boosted_capture:input_${side}`,
      );
    }
    lines.push(
      `yeti_boosted:capture_${side}`,
      `  |-> call-engine:input_${side}`,
      `call-engine:input_${side}`,
      `  |<- yeti_boosted:capture_${side}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Writes one phase's scene as the fixtures the stand-ins answer from.
 * @param {import("./sandbox").Sandbox} sandbox  The sandbox to write in.
 * @param {"before"|"after"} phase  Before or after the restart.
 * @param {Scene} scene  What the audio services show in that phase.
 */
function writeScene(sandbox, phase, scene) {
  const spec = "PipeWire\ts24le 2ch 48000Hz\tSUSPENDED";
  const sources = [
    scene.boosted ? `43\tyeti_boosted\t${spec}` : null,
    `85\talsa_input.pci-0000_00_1f.3.analog-stereo\t${spec}`,
    `164\t${BRIO}\t${spec}`,
    scene.yeti ? `170\t${YETI}\t${spec}` : null,
  ].filter((line) => line !== null);
  sandbox.write(`sources.${phase}`, `${sources.join("\n")}\n`);
  sandbox.write(`links.${phase}`, links(scene.feeder));
  sandbox.write(`mute.${phase}`, `Mute: ${scene.muted ? "yes" : "no"}\n`);
  if (!scene.service) sandbox.write(`no-service.${phase}`, "");
  if (scene.boostedSound !== "none") {
    sandbox.write(`sound.yeti_boosted.${phase}`, sound(scene.boostedSound));
  }
  if (scene.yetiSound !== "none") {
    sandbox.write(`sound.${YETI}.${phase}`, sound(scene.yetiSound));
  }
}

/**
 * A sandbox with the stand-ins and tools `bin/fix-audio.sh` needs.
 * @returns {import("./sandbox").Sandbox}
 */
function makeAudioSandbox() {
  return makeSandbox({
    purpose: "fix-audio",
    standIns: STAND_INS,
    realTools: REAL_TOOLS,
  });
}

/**
 * Puts the script where a run is to start it from, and gives that path.
 * @param {import("./sandbox").Sandbox} sandbox  The run's sandbox.
 * @param {"link"|"alone"} [as]  `link` for a link to the script in the
 *   sandbox folder, `alone` for a copy of the script's one file in a
 *   `bin/` folder that has no `lib/` beside it. The script itself when
 *   left out.
 * @returns {string}  The path to run. For `link` it is the link's bare
 *   name, which a run resolves against the sandbox folder, its working
 *   folder.
 */
function scriptAs(sandbox, as) {
  if (as === "link") {
    const link = path.join(sandbox.dir, "link-to-fix-audio.sh");
    fs.symlinkSync(SCRIPT, link);
    return path.basename(link);
  }
  if (as === "alone") {
    const copy = path.join(sandbox.dir, "alone", "bin", "fix-audio.sh");
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(SCRIPT, copy);
    return copy;
  }
  return SCRIPT;
}

/**
 * What one run of `bin/fix-audio.sh` gave.
 * @typedef {object} AudioRun
 * @property {number|null} status  The exit status.
 * @property {string} stdout  What it printed to standard output.
 * @property {string} stderr  What it printed to standard error.
 * @property {string[]} calls  Every call a stand-in recorded, in order.
 * @property {string} home  The folder the script saw as the home folder.
 * @property {string[]} logs  The files it left under that folder.
 * @property {string} log  The text of the one file it left, or the empty
 *   string when it left none or several.
 */

/**
 * Runs `bin/fix-audio.sh` in a new sandbox.
 * @param {object} [setup]
 * @param {string[]} [setup.args]  The script's arguments.
 * @param {"link"|"alone"} [setup.as]  How the script is started: by a
 *   bare file name, through a link to it in another folder, or as a copy
 *   of its one file without the parts it reads in from `lib/`. By its
 *   own full path when left out.
 * @param {Partial<Scene>} [setup.before]  How the scene before the
 *   restart differs from `WORKING`.
 * @param {Partial<Scene>} [setup.after]  How the scene after the restart
 *   differs from `WORKING`.
 * @param {string[]} [setup.kernel]  The kernel's messages, each from
 *   `kernel`. None when left out.
 * @param {Object<string, string>} [setup.files]  Other fixtures and
 *   markers to write into the sandbox, by name.
 * @param {Object<string, string>} [setup.homeFiles]  Files to put under
 *   the home folder before the run, by path below it.
 * @param {Object<string, string>} [setup.env]  Variables to add to the
 *   run's environment.
 * @returns {AudioRun}
 * @throws {assert.AssertionError} When the script ran `sudo`.
 */
function runAudio(setup = {}) {
  const sandbox = makeAudioSandbox();
  writeScene(sandbox, "before", { ...WORKING, ...setup.before });
  writeScene(sandbox, "after", { ...WORKING, ...setup.after });
  const messages = (setup.kernel ?? []).map((line) => `${line}\n`);
  sandbox.write("kernel.log", messages.join(""));
  for (const [name, content] of Object.entries(setup.files ?? {})) {
    sandbox.write(name, content);
  }
  for (const [name, content] of Object.entries(setup.homeFiles ?? {})) {
    const file = path.join(sandbox.home, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const result = sandbox.run(scriptAs(sandbox, setup.as), setup.args ?? [], {
    env: setup.env,
  });
  const calls = sandbox.calls();
  assert.deepEqual(
    calls.filter((call) => call.startsWith("sudo")),
    [],
    "bin/fix-audio.sh ran sudo, which it must never do",
  );
  const logs = sandbox.homeFiles();
  const only = logs.length === 1 ? path.join(sandbox.home, logs[0]) : null;
  return {
    ...result,
    calls,
    home: sandbox.home,
    logs,
    log: only === null ? "" : fs.readFileSync(only, "utf8"),
  };
}

module.exports = {
  BRIO,
  SCRIPT,
  YETI,
  kernel,
  makeAudioSandbox,
  runAudio,
  usbRecordsWithoutYeti,
};
