"use strict";

/**
 * @file tests/diagnose-fans.test.js
 * @description Tests of how `bin/diagnose-fans.sh` runs. That script
 *   says why the laptop's fans are running. These tests check how it
 *   reads its options and its parts. They also check what it asks the
 *   system, and the report it saves. What the report says of the laptop
 *   is tested in `tests/diagnose-fans-reasons.test.js`.
 *
 *   The script reads the computer's own processes, sensors and system log.
 *   So no test runs it against the laptop. Each test runs it in a sandbox
 *   (`tests/helpers/sandbox.js`), against a made-up laptop
 *   (`tests/helpers/fan-scene.js`). It then checks the script's exit
 *   status and what it printed. It also checks the commands it would have
 *   run, and the report it saved.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  HOST,
  LOGGED_FILE,
  REPORT,
  SCRIPT,
  TAB,
  busyScene,
  makeFanSandbox,
  runFans,
} = require("./helpers/fan-scene");

/** The folder of the script's three other parts. */
const PARTS = path.join(__dirname, "..", "lib");

/** The file names of those three parts. */
const PART_FILES = [
  "diagnose-fans-sample.sh",
  "diagnose-fans-read.sh",
  "diagnose-fans-explain.sh",
];

/**
 * The calls a run made to one command.
 * @param {import("./helpers/fan-scene").FanRun} run  The run.
 * @param {string} command  The command's name.
 * @returns {string[]}
 */
function callsTo(run, command) {
  return run.calls.filter(
    (call) => call === command || call.startsWith(`${command} `),
  );
}

describe("diagnose-fans.sh, reading its options", () => {
  it("prints its opening comment for --help and for -h, and runs nothing", () => {
    const long = runFans({ args: ["--help"], scene: null });
    const short = runFans({ args: ["-h"], scene: null });
    assert.equal(long.status, 0);
    assert.equal(long.stderr, "");
    assert.match(
      long.stdout,
      /^diagnose-fans\.sh\n\nSays why the laptop's fans are running/,
    );
    assert.match(long.stdout, /\n {2}--seconds N {2}Watch for N seconds/);
    assert.match(long.stdout, /or it was run with sudo\.\n$/);
    assert.equal(short.stdout, long.stdout);
    assert.deepEqual(long.calls, []);
    assert.deepEqual(long.saved, []);
  });

  it("refuses an unknown option with exit status 2, on standard error", () => {
    const run = runFans({ args: ["--bogus"], scene: null });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /unrecognized option '--bogus'/);
    assert.match(run.stderr, /Run it with --help to see its options\.\n$/);
    assert.deepEqual(run.calls, []);
  });

  it("refuses an argument that is not an option", () => {
    const run = runFans({ args: ["now"], scene: null });
    assert.equal(run.status, 2);
    assert.match(
      run.stderr,
      /^diagnose-fans\.sh takes options only, and got: now\n/,
    );
    assert.deepEqual(run.calls, []);
  });

  for (const seconds of ["4", "301", "1000", "abc", "", "-5", "2.5"]) {
    it(`refuses --seconds ${JSON.stringify(seconds)}, which is not a whole number from 5 to 300`, () => {
      const run = runFans({ args: ["--seconds", seconds], scene: null });
      assert.equal(run.status, 2);
      assert.equal(
        run.stderr,
        `--seconds takes a whole number from 5 to 300, and got: ${seconds}\n`,
      );
      assert.deepEqual(run.calls, []);
    });
  }

  it("refuses to run as root, before it measures or saves anything", () => {
    const run = runFans({ env: { STUB_UID: "0" } });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /^Run this as yourself, not with sudo\./);
    assert.deepEqual(run.calls, ["id -u"]);
    assert.deepEqual(run.saved, []);
  });
});

describe("diagnose-fans.sh, reading its parts", () => {
  it("runs no command when another script reads it in with source", () => {
    const sandbox = makeFanSandbox();
    sandbox.write("read-in.sh", `source "${SCRIPT}"\n`);
    const run = sandbox.run(path.join(sandbox.dir, "read-in.sh"));
    assert.equal(run.status, 0);
    assert.equal(run.stdout + run.stderr, "");
    assert.deepEqual(sandbox.calls(), []);
  });

  it("has parts that run no command when they are read in", () => {
    const sandbox = makeFanSandbox();
    sandbox.write(
      "read-parts.sh",
      PART_FILES.map((part) => `source "${path.join(PARTS, part)}"\n`).join(""),
    );
    const run = sandbox.run(path.join(sandbox.dir, "read-parts.sh"));
    assert.equal(run.status, 0);
    assert.equal(run.stdout + run.stderr, "");
    assert.deepEqual(sandbox.calls(), []);
  });

  it("says so, and measures nothing, when its parts cannot be read", () => {
    const sandbox = makeFanSandbox();
    fs.mkdirSync(path.join(sandbox.dir, "bin"));
    const copy = path.join(sandbox.dir, "bin", "diagnose-fans.sh");
    fs.copyFileSync(SCRIPT, copy);
    const run = sandbox.run(copy);
    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /diagnose-fans\.sh could not read its other parts, which are in the lib\/ folder beside its bin\/ folder\.\nNothing was measured or saved\.\n$/,
    );
    assert.deepEqual(sandbox.calls(), ["id -u"]);
    assert.deepEqual(sandbox.homeFiles(), []);
  });
});

describe("diagnose-fans.sh, watching and asking", () => {
  it("watches for 20 seconds, a second at a time, or for the seconds given", () => {
    const plain = runFans();
    const given = runFans({ args: ["--seconds", "7"] });
    assert.equal(plain.status, 0);
    assert.equal(callsTo(plain, "sleep").length, 20);
    assert.ok(callsTo(plain, "sleep").every((call) => call === "sleep 1"));
    assert.match(plain.stdout, /\nWatching the laptop for 20 seconds\./);
    assert.equal(given.status, 0);
    assert.equal(callsTo(given, "sleep").length, 7);
    assert.match(given.stdout, /\nWatching the laptop for 7 seconds\./);
  });

  it("asks the power tool, the NVIDIA card and the system log only questions that change nothing", () => {
    const run = runFans();
    assert.deepEqual(callsTo(run, "system76-power"), [
      "system76-power profile",
      "system76-power graphics",
    ]);
    assert.deepEqual(callsTo(run, "nvidia-smi"), [
      "nvidia-smi --query-gpu=name,pstate,power.draw,utilization.gpu,clocks.gr,clocks.max.gr,temperature.gpu --format=csv,noheader,nounits",
      "nvidia-smi pmon --select u --count 3",
    ]);
    assert.deepEqual(callsTo(run, "journalctl"), [
      "journalctl --since=-10min --no-pager --quiet -o short-unix",
    ]);
  });

  it("asks the power tool and the NVIDIA card only after the watch, so their work is not measured", () => {
    const run = runFans();
    const lastSleep = run.calls.lastIndexOf("sleep 1");
    for (const command of ["system76-power", "nvidia-smi", "journalctl"]) {
      const first = run.calls.findIndex((call) => call.startsWith(command));
      assert.ok(first > lastSleep, `${command} was run during the watch`);
    }
  });

  it("leaves a sleeping NVIDIA card asleep, and never runs nvidia-smi", () => {
    const scene = busyScene();
    scene.gpuStatus = "suspended";
    const run = runFans({ scene });
    assert.equal(run.status, 0);
    assert.deepEqual(callsTo(run, "nvidia-smi"), []);
    assert.match(
      run.stdout,
      /\n {2}The NVIDIA card is asleep, so it adds no heat\. It was not asked anything,\n {4}since asking would wake it\.\n/,
    );
  });

  it("stops the power tool when it gives no answer, says so, and still reports", () => {
    const run = runFans({ markers: ["power-profile-hangs"] });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /\nNOTES\n {2}No answer within 5 seconds, so it was stopped: system76-power profile\n/,
    );
    assert.match(run.stdout, /\n {2}Power profile: balanced\. Turbo: on\./);
    assert.match(run.stdout, /\nWHY THE FANS ARE RUNNING\n/);
  });

  it("says so when the system log cannot be read, and still reports", () => {
    const run = runFans({ markers: ["no-journal"] });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /\nSYSTEM LOG, the last 10 minutes\n {2}It could not be read\.\n/,
    );
    assert.doesNotMatch(run.stdout, /file-indexer/);
  });

  it("fails, saying why, when the processor's time counts cannot be read", () => {
    const missing = busyScene();
    missing.noProcStat = true;
    const stopped = busyScene();
    stopped.uptime = [100020, 100020];
    for (const run of [
      runFans({ scene: missing }),
      runFans({ scene: stopped }),
    ]) {
      assert.equal(run.status, 1);
      assert.match(
        run.stderr,
        /^Could not measure the processor's time from .*\/proc\/stat and .*\/proc\/uptime, so there is no report\.\n$/,
      );
      assert.doesNotMatch(run.stdout, /WHY THE FANS ARE RUNNING/);
      assert.match(run.report, /, so there is no report\.\n$/);
    }
    assert.deepEqual(
      callsTo(runFans({ scene: missing }), "sleep"),
      [],
      "it watched without the counts",
    );
  });
});

describe("diagnose-fans.sh, its report", () => {
  it("saves what it prints in ~/logs/fans/, named for the date and time", () => {
    const run = runFans();
    assert.equal(run.status, 0);
    assert.deepEqual(run.saved, [REPORT]);
    const [printed, tail] = run.stdout.split(/\n(?=Saved this report to )/);
    assert.equal(run.report, printed);
    assert.match(
      tail,
      /^Saved this report to \/.*\/home\/logs\/fans\/2026-03-14-130544-diagnose-fans\.txt\n$/,
    );
    assert.match(
      run.report,
      /^diagnose-fans\.sh, run at 2026-03-14 13:05:44 UTC\.\nWatching the laptop for 20 seconds\. Keep using it as you were\.\n\nFANS, over 20\.0 seconds/,
    );
  });

  it("leaves a report of the same name as it is, and measures nothing", () => {
    const run = runFans({ homeFiles: { [REPORT]: "an earlier report\n" } });
    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /^A report named .*-diagnose-fans\.txt already exists\. Run this again to save one under a new name\.\n$/,
    );
    assert.equal(run.report, "an earlier report\n");
    assert.deepEqual(callsTo(run, "sleep"), []);
  });

  it("names apps and programs, but no command line, control group ID, log line or serial number", () => {
    const run = runFans();
    assert.equal(run.status, 0);
    const id = path.basename(TAB).replace(/^vte-spawn-|\.scope$/g, "");
    for (const secret of [HOST, LOGGED_FILE, "GLib-GIO", id, "HIDSERIAL123"]) {
      assert.equal(
        run.report.includes(secret),
        false,
        `the report holds ${secret}`,
      );
    }
    assert.match(
      run.report,
      /\n {2}0\.15 {2}terminal tab: cc1 0\.10, bash 0\.05, ld 0\.02\n/,
    );
    assert.match(run.report, /\n {2}wireless device: 61°C\n/);
  });

  it("names a program on the NVIDIA card without the arguments or the folder that some programs write into their name", () => {
    const scene = busyScene();
    scene.pmon += [
      "    0       9100     G      2      1      -      -      -      -    chat-app --type=g",
      "    0       9200     G      1      0      -      -      -      -    /opt/viewer/viewer",
      "",
    ]
      .join("\n")
      .repeat(3);
    const run = runFans({ scene });
    assert.equal(run.status, 0);
    assert.match(
      run.report,
      /\n {2}Busiest on it: Xorg 33%, gnome-shell 7%, Web Content 3%, chat-app 2%, viewer\n {4}1%\.\n/,
    );
    assert.doesNotMatch(run.report, /--type|\/opt\//);
  });
});
