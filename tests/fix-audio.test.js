"use strict";

/**
 * @file tests/fix-audio.test.js
 * @description The tests of `bin/fix-audio.sh`, which repairs a silent
 *   Yeti X microphone. They cover how it reads its options and its parts,
 *   repairs and keeps its log.
 *
 *   The script restarts the owner's audio services, so no test runs it
 *   against the laptop. Each test works in a sandbox, from
 *   `tests/helpers/sandbox.js`. Its stand-ins play a made-up state of the
 *   audio services, set by `tests/helpers/audio-scene.js`. Then the test
 *   checks what the script did: its exit status, output, calls or log.
 *   In every sandbox the clock reads 2026-03-14 13:05:44. So the log's
 *   name is always the same.
 *
 *   The tests of what the script says about USB are in
 *   `tests/fix-audio-usb-report.test.js`.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  BRIO,
  SCRIPT,
  YETI,
  makeAudioSandbox,
  runAudio,
} = require("./helpers/audio-scene");

/** The folder of the script's parts that are files of their own. */
const PARTS = path.join(__dirname, "..", "lib");

/** The one command that restarts the audio services. */
const RESTART = "systemctl --user restart wireplumber pipewire pipewire-pulse";

/** The command that makes Yeti-Boosted the default microphone. */
const SELECT = "pactl set-default-source yeti_boosted";

/** The log's path below the home folder, at the sandbox's fixed time. */
const LOG = "logs/audio/2026-03-14-130544-fix-audio.txt";

/** A tone's level, as the script words it. */
const TONE =
  "sound: loudest moment -12.0 dB, average -12.0 dB (0 dB is the loudest possible)";

/** The scene in which the webcam's microphone stands in for the Yeti X. */
const STAND_IN = {
  yeti: false,
  feeder: BRIO,
  boostedSound: "none",
  yetiSound: "none",
};

/** The step-4 list for the shared fixture of connected programs. */
const APPS = [
  "Close these apps completely and open them again. They were connected to the audio",
  "services before the restart, so they have lost every microphone until then:",
  "  - firefox (Firefox)",
  "  - chat-app (call-engine, Chat App), which had a microphone open",
  "  - chromium (Chromium input)",
  "",
].join("\n");

/**
 * Where some whole lines next appear in a text.
 * @param {string} text  The text to search.
 * @param {string} lines  One or more whole lines, each ending in a
 *   newline.
 * @param {number} from  The index to search from.
 * @returns {number}  The index of the first match that starts a line. It
 *   is -1 when there is none.
 */
function linesAt(text, lines, from) {
  let at = text.indexOf(lines, from);
  while (at > 0 && text[at - 1] !== "\n") at = text.indexOf(lines, at + 1);
  return at;
}

/**
 * The calls a run made to one command.
 * @param {import("./helpers/audio-scene").AudioRun} run  The run.
 * @param {string} command  The command's name.
 * @returns {string[]}
 */
function callsTo(run, command) {
  return run.calls.filter(
    (call) => call === command || call.startsWith(`${command} `),
  );
}

describe("fix-audio.sh, reading its options", () => {
  it("prints its opening comment for --help and for -h, and runs nothing", () => {
    const long = runAudio({ args: ["--help"] });
    const short = runAudio({ args: ["-h"] });
    assert.equal(long.status, 0);
    assert.equal(long.stderr, "");
    assert.match(
      long.stdout,
      /^fix-audio\.sh\n\nGets the Yeti X microphone working again/,
    );
    assert.match(long.stdout, /\n {2}--log-only {2}Save the log and say/);
    assert.match(long.stdout, /or it was run with sudo\.\n$/);
    assert.equal(short.stdout, long.stdout);
    assert.deepEqual(long.calls, []);
    assert.deepEqual(long.logs, []);
  });

  it("refuses an unknown option with exit status 2, on standard error", () => {
    const run = runAudio({ args: ["--bogus"] });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /unrecognized option '--bogus'/);
    assert.match(run.stderr, /Run it with --help to see its options\.\n$/);
    assert.deepEqual(run.calls, []);
    assert.deepEqual(run.logs, []);
  });

  it("refuses an argument that is not an option", () => {
    const run = runAudio({ args: ["now"] });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(
      run.stderr,
      /^fix-audio\.sh takes options only, and got: now\n/,
    );
    assert.deepEqual(run.logs, []);
  });

  it("refuses to run as root, before it saves or restarts anything", () => {
    const run = runAudio({ env: { STUB_UID: "0" } });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /^Run this as yourself, not with sudo\./);
    assert.deepEqual(run.calls, ["id -u"]);
    assert.deepEqual(run.logs, []);
  });

  it("runs no command when another script reads it in with source", () => {
    const sandbox = makeAudioSandbox();
    sandbox.write("read-in.sh", `source "${SCRIPT}"\n`);
    const run = sandbox.run(path.join(sandbox.dir, "read-in.sh"));
    assert.deepEqual(run, { status: 0, stdout: "", stderr: "" });
    assert.deepEqual(sandbox.calls(), []);
    assert.deepEqual(sandbox.homeFiles(), []);
  });
});

describe("fix-audio.sh, reading in its other parts", () => {
  it("finds them in the lib/ folder beside its bin/ folder when it is run by a bare file name, through a link in another folder", () => {
    const run = runAudio({ as: "link" });
    assert.equal(run.stderr, "");
    assert.equal(run.status, 0);
    assert.deepEqual(callsTo(run, "systemctl"), [RESTART]);
    assert.deepEqual(run.logs, [LOG]);
  });

  it("stops before it saves a log or restarts anything when they are not beside it", () => {
    const run = runAudio({ as: "alone" });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.match(
      run.stderr,
      /fix-audio-check\.sh: No such file or directory\nfix-audio\.sh could not read its other parts, which are in the lib\/ folder beside its bin\/ folder\.\nNothing was saved, restarted or changed\.\n$/,
    );
    assert.deepEqual(run.calls, ["id -u"]);
    assert.deepEqual(run.logs, []);
  });

  it("still prints its help when they are not beside it", () => {
    const run = runAudio({ as: "alone", args: ["--help"] });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.match(
      run.stdout,
      /^fix-audio\.sh\n\nGets the Yeti X microphone working again/,
    );
  });

  it("has parts that run no command when they are read in", () => {
    const parts = fs
      .readdirSync(PARTS)
      .filter((name) => name.endsWith(".sh"))
      .sort();
    assert.notDeepEqual(parts, [], "no .sh file was found in lib/");
    const sandbox = makeAudioSandbox();
    sandbox.write(
      "read-in.sh",
      parts.map((part) => `source "${path.join(PARTS, part)}"\n`).join(""),
    );
    const run = sandbox.run(path.join(sandbox.dir, "read-in.sh"));
    assert.deepEqual(run, { status: 0, stdout: "", stderr: "" });
    assert.deepEqual(sandbox.calls(), []);
    assert.deepEqual(sandbox.homeFiles(), []);
  });
});

describe("fix-audio.sh, repairing", () => {
  it("restarts the audio services with one command, then makes Yeti-Boosted the default once the Yeti X feeds it and it picks up sound", () => {
    const run = runAudio({ before: STAND_IN });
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
      after: { boostedSound: "zeros", yetiSound: "zeros" },
    });
    const nothing = runAudio({
      after: { boostedSound: "none", yetiSound: "none" },
    });
    assert.equal(zeros.status, 1);
    assert.match(
      zeros.stdout,
      /\nThe Yeti X feeds Yeti-Boosted, but Yeti-Boosted picked up silence: every sample was zero\.\nListening to the Yeti X itself gave silence: every sample was zero\.\n/,
    );
    assert.match(
      zeros.stdout,
      /\nA Yeti X muted with its own button, its light red, is also silent\.\n/,
    );
    assert.equal(zeros.calls.includes(SELECT), false);
    assert.equal(nothing.status, 1);
    assert.match(
      nothing.stdout,
      /\nThe Yeti X feeds Yeti-Boosted, but Yeti-Boosted picked up no sound data at all\.\nListening to the Yeti X itself gave no sound data at all\.\n/,
    );
  });

  it("says Yeti-Boosted is muted, and gives no USB report for it", () => {
    const run = runAudio({ after: { boostedSound: "zeros", muted: true } });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nThe Yeti X feeds Yeti-Boosted, but Yeti-Boosted is muted in the sound settings\.\nThis is a setting, not a USB fault\. To unmute it: pactl set-source-mute yeti_boosted 0\n/,
    );
    assert.doesNotMatch(run.stdout, /kernel/);
    assert.equal(run.calls.includes(SELECT), false);
  });

  it("says the Yeti X's sound is not passed on when only Yeti-Boosted is silent", () => {
    const run = runAudio({ after: { boostedSound: "zeros" } });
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
    const other = runAudio({ after: { feeder: BRIO } });
    const none = runAudio({ after: { feeder: null } });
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
    const run = runAudio({ after: { boosted: false } });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nYeti-Boosted does not exist: the audio services did not create it\.\nIts definition is ~\/\.config\/pipewire\/pipewire\.conf\.d\/yeti-boosted\.conf\.\n/,
    );
    assert.equal(run.calls.includes(SELECT), false);
  });

  it("says the audio services do not answer, and that it cannot name the apps", () => {
    const run = runAudio({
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
    const run = runAudio({ files: { "fail-restart": "" } });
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
    const run = runAudio({ files: { "fail-set-default": "" } });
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
    const run = runAudio({ files: { "pactl-clients.txt": clients } });
    assert.equal(run.status, 0);
    assert.ok(
      run.stdout.endsWith(
        "\nNo app was connected to the audio services before the restart, so none needs reopening.\n",
      ),
    );
  });

  it("checks for the microphones up to 15 times, a second apart, and not at all once they are listed", () => {
    const gone = runAudio({ after: STAND_IN });
    const back = runAudio();
    assert.deepEqual(callsTo(gone, "sleep"), new Array(15).fill("sleep 1"));
    assert.deepEqual(callsTo(back, "sleep"), []);
  });
});

describe("fix-audio.sh, keeping its log", () => {
  it("saves one log, named for the time it started, with each part in the order it happened", () => {
    const run = runAudio({ before: STAND_IN });
    assert.deepEqual(run.logs, [LOG]);
    const parts = [
      "fix-audio.sh, run to repair, started at 2026-03-14 13:05:44 UTC.\n",
      "===== KERNEL AND AUDIO SERVICE MESSAGES, the last three hours =====\n",
      '$ journalctl _TRANSPORT=kernel -o short-iso --no-pager --since "3 hours ago"\n',
      '$ journalctl --user -u wireplumber -u pipewire -u pipewire-pulse --since "3 hours ago" -o short-iso --no-pager\n',
      "===== USB DEVICES =====\n",
      "$ lsusb\n",
      "$ lsusb -t\n",
      "  1-6.2.2      046d:0aaf  Yeti X\n",
      "===== AUDIO DEVICES AND HOW THEY CONNECT =====\n",
      "$ wpctl status\n",
      "$ pactl list short sources\n",
      "\tActive Profile: off\n",
      "$ pw-link -l\n",
      "===== PROGRAMS USING AUDIO =====\n",
      "  chat-app  call-engine\n",
      "===== YETI-BOOSTED AND MICROPHONE LEVELS, before any restart =====\n",
      `service=yes\nboosted=yes\nyeti=\nheard=nodata\nfeeders=${BRIO}\nmuted=no\nverdict=no-yeti\n`,
      "The Yeti X gives the audio services no microphone.\n",
      "===== THE RESTART =====\n",
      `Restarting the audio services: ${RESTART}\n`,
      "===== YETI-BOOSTED AND MICROPHONE LEVELS, after the restart =====\n",
      `yeti=${YETI}\nheard=sound -12.0 -12.0\nyeti_heard=sound -12.0 -12.0\nfeeders=${YETI}\nmuted=no\nverdict=working\n`,
      "===== KERNEL AND AUDIO SERVICE MESSAGES SINCE THIS RUN STARTED =====\n",
      '$ journalctl _TRANSPORT=kernel -o short-iso --no-pager --since "2026-03-14 13:05:44"\n',
      "After the restart:\n",
      "Yeti-Boosted is now the default microphone.\n",
    ];
    let from = 0;
    for (const part of parts) {
      const at = linesAt(run.log, part, from);
      assert.notEqual(at, -1, `the log lacks, or has out of order: ${part}`);
      from = at + part.length;
    }
    assert.ok(run.log.endsWith(APPS));
  });

  it("listens to Yeti-Boosted and to the Yeti X, keeps their levels, and writes no file but the log", () => {
    const run = runAudio();
    const listened = callsTo(run, "parec").map(
      (call) => call.match(/--device=(\S+)/)[1],
    );
    assert.deepEqual(listened, ["yeti_boosted", YETI, "yeti_boosted", YETI]);
    assert.deepEqual(run.logs, [LOG]);
    assert.match(run.log, /\nheard=sound -12\.0 -12\.0\n/);
    assert.equal(run.log.includes("\u0000"), false);
    assert.equal(
      fs.readdirSync(path.join(run.home, "logs", "audio")).length,
      1,
    );
  });

  it("stops a command that gives no answer, names it in the log, and still repairs", () => {
    const run = runAudio({ files: { "lsusb-tree-hangs": "" } });
    assert.equal(run.status, 0);
    assert.match(
      run.log,
      /\n\$ lsusb -t\n\(no answer within 5 seconds, so it was stopped: lsusb -t\)\n/,
    );
    assert.deepEqual(callsTo(run, "systemctl"), [RESTART]);
    assert.equal(run.calls.includes(SELECT), true);
  });

  it("with --log-only saves the log, says what it shows, and restarts and sets nothing", () => {
    const run = runAudio({ args: ["--log-only"], before: STAND_IN });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.match(
      run.stdout,
      /^Saving the log to .*\nThe Yeti X gives the audio services no microphone\.\n/,
    );
    assert.ok(run.stdout.endsWith("\nNothing was restarted or changed.\n"));
    assert.deepEqual(callsTo(run, "systemctl"), []);
    assert.deepEqual(
      run.calls.filter((call) => call.startsWith("pactl set-")),
      [],
    );
    assert.deepEqual(run.logs, [LOG]);
    assert.match(run.log, /^fix-audio\.sh, run with --log-only, started at /);
    assert.match(run.log, /\nverdict=no-yeti\n/);
    assert.doesNotMatch(run.log, /after the restart/);
  });

  it("leaves a log of the same name as it is, and restarts nothing", () => {
    const run = runAudio({ homeFiles: { [LOG]: "an earlier log\n" } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /^A log named .*-fix-audio\.txt already exists\./);
    assert.equal(run.log, "an earlier log\n");
    assert.deepEqual(callsTo(run, "systemctl"), []);
  });
});
