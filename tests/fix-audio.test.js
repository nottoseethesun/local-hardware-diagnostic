"use strict";

/**
 * @file tests/fix-audio.test.js
 * @description The tests of `bin/fix-audio.sh`, which repairs a silent
 *   Yeti X microphone. They cover how it reads its options and its parts.
 *   They also cover its repair of the Yeti X itself, and its log.
 *
 *   The script restarts the owner's audio services, so no test runs it
 *   against the computer. Each test works in a sandbox, from
 *   `tests/helpers/sandbox.js`. Its stand-ins play a made-up state of the
 *   audio services, set by `tests/helpers/audio-scene.js`. Then the test
 *   checks what the script did: its exit status, output, calls or log.
 *   In every sandbox the clock reads 2026-03-14 13:05:44. So the log's
 *   name is always the same.
 *
 *   Other files hold the script's other tests. Its repairs with
 *   `--yeti-boosted` are in `tests/fix-audio-boosted.test.js`. What it
 *   says about USB is in `tests/fix-audio-usb-report.test.js`. How it
 *   uses a settings file is in `tests/fix-audio-settings.test.js`.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  APPS,
  BOOSTED,
  BRIO,
  LOG,
  RESTART,
  SCRIPT,
  STAND_IN,
  TONE,
  YETI,
  callsTo,
  makeAudioSandbox,
  runAudio,
} = require("./helpers/audio-scene");

/** The folder of the script's parts that are files of their own. */
const PARTS = path.join(__dirname, "..", "lib");

/** The command that makes the Yeti X itself the default microphone. */
const SELECT_YETI = `pactl set-default-source ${YETI}`;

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
    assert.match(
      long.stdout,
      /\n {2}--yeti-boosted {2}Check Yeti-Boosted, and make it the default\n/,
    );
    assert.match(long.stdout, /\n {2}--log-only {6}Save the log and say/);
    assert.match(long.stdout, /Or the\n {5}settings file has a problem\.\n$/);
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

describe("fix-audio.sh, repairing the Yeti X itself, without --yeti-boosted", () => {
  it("restarts the audio services with one command, then makes the Yeti X the default once it picks up sound", () => {
    const run = runAudio({ before: STAND_IN });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.equal(
      run.stdout,
      [
        `Saving the log to ${path.join(run.home, LOG)}`,
        "Before the restart:",
        "The Yeti X gives the audio services no microphone.",
        `Restarting the audio services: ${RESTART}`,
        "Waiting up to 15 seconds for the microphones to come back.",
        "After the restart:",
        `The Yeti X picked up ${TONE}.`,
        "The Yeti X is now the default microphone.",
        "",
        APPS,
      ].join("\n"),
    );
    assert.deepEqual(callsTo(run, "systemctl"), [RESTART]);
    assert.deepEqual(
      run.calls.filter((call) => call.startsWith("pactl set-")),
      [SELECT_YETI],
    );
    assert.ok(run.calls.indexOf(RESTART) < run.calls.indexOf(SELECT_YETI));
    assert.deepEqual(
      run.calls.filter((call) => call.includes("yeti_boosted")),
      [],
    );
  });

  it("needs no Yeti-Boosted, and does not wait for it", () => {
    const none = { boosted: false, feeder: null, boostedSound: "none" };
    const run = runAudio({ before: none, after: none });
    assert.equal(run.status, 0);
    assert.match(run.stdout, /\nThe Yeti X is now the default microphone\.\n/);
    assert.doesNotMatch(run.stdout, /Yeti-Boosted/);
    assert.deepEqual(callsTo(run, "sleep"), []);
  });

  it("reports silence when the Yeti X gives none, and points to its own mute button", () => {
    const run = runAudio({ after: { yetiSound: "zeros" } });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nAfter the restart:\nThe Yeti X picked up silence: every sample was zero\.\n/,
    );
    assert.match(
      run.stdout,
      /\nA Yeti X muted with a button of its own is also silent\.\n/,
    );
    assert.equal(run.calls.includes(SELECT_YETI), false);
  });

  it("says the Yeti X is muted in the sound settings, and how to unmute it", () => {
    const run = runAudio({ after: { yetiSound: "zeros", muted: true } });
    assert.equal(run.status, 1);
    assert.ok(
      run.stdout.includes(
        [
          "After the restart:",
          "The Yeti X is muted in the sound settings.",
          `This is a setting, not a USB fault. To unmute it: pactl set-source-mute ${YETI} 0`,
          "",
        ].join("\n"),
      ),
    );
    assert.ok(run.calls.includes(`pactl get-source-mute ${YETI}`));
    assert.equal(run.calls.includes(SELECT_YETI), false);
  });

  it("exits 1 when the Yeti X cannot be made the default microphone", () => {
    const run = runAudio({ files: { "fail-set-default": "" } });
    assert.equal(run.status, 1);
    assert.match(
      run.stdout,
      /\nThe Yeti X could not be made the default microphone\. Choose it in Settings, under Sound\.\n/,
    );
  });
});

describe("fix-audio.sh, keeping its log", () => {
  it("saves one log, named for the time it started, with each part in the order it happened", () => {
    const run = runAudio({ args: BOOSTED, before: STAND_IN });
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
      "===== MICROPHONE CHECK, before any restart =====\n",
      `service=yes\nboosted=yes\nyeti=\nheard=nodata\nfeeders=${BRIO}\nmuted=no\nverdict=no-yeti\n`,
      "The Yeti X gives the audio services no microphone.\n",
      "===== THE RESTART =====\n",
      `Restarting the audio services: ${RESTART}\n`,
      "===== MICROPHONE CHECK, after the restart =====\n",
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

  it("records the Yeti X alone without --yeti-boosted, and neither Yeti-Boosted nor what feeds it", () => {
    const run = runAudio();
    assert.equal(run.status, 0);
    assert.ok(
      run.log.includes(
        [
          "===== MICROPHONE CHECK, after the restart =====",
          "service=yes",
          `yeti=${YETI}`,
          "yeti_heard=sound -12.0 -12.0",
          "muted=no",
          "verdict=working",
          "",
        ].join("\n"),
      ),
    );
    const listened = callsTo(run, "parec").map(
      (call) => call.match(/--device=(\S+)/)[1],
    );
    assert.deepEqual(listened, [YETI, YETI]);
  });

  it("listens to Yeti-Boosted and to the Yeti X, keeps their levels, and writes no file but the log", () => {
    const run = runAudio({ args: BOOSTED });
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
    assert.equal(run.calls.includes(SELECT_YETI), true);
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
