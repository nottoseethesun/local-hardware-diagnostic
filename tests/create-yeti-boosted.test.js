"use strict";

/**
 * @file tests/create-yeti-boosted.test.js
 * @description Tests of `bin/create-yeti-boosted.sh`. That script writes
 *   the PipeWire setting file that defines Yeti-Boosted. Yeti-Boosted is
 *   a louder copy of the Yeti X microphone. The script writes the file
 *   only when the computer has none.
 *
 *   No test asks the real audio services, or writes in the real home
 *   folder. Each test runs the script in a sandbox
 *   (`tests/helpers/sandbox.js`). The sandbox's home folder starts empty.
 *   The stand-in for `pactl` lists the sources a test writes. Each test
 *   then checks the exit status and what the script printed. It also
 *   checks the commands the script would have run, and the files it left.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeSandbox } = require("./helpers/sandbox");

const SCRIPT = path.join(__dirname, "..", "bin", "create-yeti-boosted.sh");

/** The setting file, from the home folder. */
const CONFIG = ".config/pipewire/pipewire.conf.d/yeti-boosted.conf";

/** A made-up Yeti X, as the audio services list it. */
const YETI = "alsa_input.usb-Blue_Microphones_Yeti_X_TEST0001-00.iec958-stereo";

/** A second made-up Yeti X. */
const OTHER_YETI =
  "alsa_input.usb-Blue_Microphones_Yeti_X_TEST0003-00.iec958-stereo";

/** A made-up webcam's microphone, which the script must pass over. */
const BRIO = "alsa_input.usb-046d_Logitech_BRIO_TEST0002-03.analog-stereo";

/** The tools that the script may run for real in the sandbox. */
const REAL_TOOLS = [
  "awk",
  "cat",
  "chmod",
  "getopt",
  "ln",
  "mkdir",
  "mktemp",
  "node",
  "readlink",
  "rm",
  "timeout",
];

/** The file the script writes for the made-up Yeti X. */
const EXPECTED_CONFIG = `# Yeti-Boosted: the Yeti X's sound, 8 times louder.
# Written by create-yeti-boosted.sh, of local-hardware-diagnostic.
context.modules = [
  { name = libpipewire-module-filter-chain
    flags = [ nofail ]
    args = {
      node.description = "Yeti-Boosted"
      media.name = "Yeti-Boosted"
      filter.graph = {
        nodes = [
          { type = builtin name = gain label = mixer control = { "Gain 1" = 8.0 } }
        ]
        inputs = [ "gain:In 1" ]
        outputs = [ "gain:Out" ]
      }
      audio.channels = 2
      audio.position = [ FL FR ]
      capture.props = {
        node.name = "yeti_boosted_capture"
        target.object = "${YETI}"
        node.passive = true
      }
      playback.props = {
        node.name = "yeti_boosted"
        media.class = Audio/Source
      }
    }
  }
]
`;

/**
 * Makes a sandbox for one run of the script. The stand-in for `pactl`
 * lists the sources named, as `pactl list short sources` does.
 * @param {string[]|null} sources  The sources' names, or null for audio
 *   services that do not answer.
 * @returns {ReturnType<typeof makeSandbox>}  The sandbox.
 */
function sandboxWith(sources) {
  const sandbox = makeSandbox({
    purpose: "create-yeti-boosted",
    standIns: ["id", "pactl"],
    realTools: REAL_TOOLS,
  });
  if (sources === null) {
    sandbox.write("no-service.before", "");
  } else {
    const spec = "PipeWire\ts24le 2ch 48000Hz\tSUSPENDED";
    const lines = sources.map((name, i) => `${40 + i}\t${name}\t${spec}\n`);
    sandbox.write("sources.before", lines.join(""));
  }
  return sandbox;
}

/**
 * How one run of the script went.
 * @typedef {object} Run
 * @property {number} status  The exit status.
 * @property {string} stdout  What it printed on standard output.
 * @property {string} stderr  What it printed on standard error.
 * @property {string[]} calls  The commands it ran, as the stand-ins saw.
 * @property {string[]} files  The files in the home folder, after the run.
 * @property {string} home  The path of the sandbox's home folder.
 */

/**
 * Runs the script in a sandbox.
 * @param {object} [options]  What the run gets.
 * @param {string[]|null} [options.sources]  As for `sandboxWith`.
 * @param {string[]} [options.args]  The script's arguments.
 * @param {object} [options.env]  More environment, such as `STUB_UID`.
 * @param {(sandbox: object) => void} [options.before]  Prepares the
 *   sandbox's home folder before the run.
 * @returns {Run}  How the run went.
 */
function runScript({
  sources = [BRIO, YETI],
  args = [],
  env = {},
  before = () => {},
} = {}) {
  const sandbox = sandboxWith(sources);
  before(sandbox);
  const run = sandbox.run(SCRIPT, args, { env });
  return {
    ...run,
    calls: sandbox.calls(),
    files: sandbox.homeFiles(),
    home: sandbox.home,
  };
}

describe("create-yeti-boosted.sh, reading its options", () => {
  it("prints its opening comment for --help and for -h, and runs nothing", () => {
    const long = runScript({ args: ["--help"] });
    const short = runScript({ args: ["-h"] });
    assert.equal(long.status, 0);
    assert.equal(long.stderr, "");
    assert.match(
      long.stdout,
      /^create-yeti-boosted\.sh\n\nCreates Yeti-Boosted, a louder copy/,
    );
    assert.match(long.stdout, /\n {2}--check {5}Say what the script would do/);
    assert.match(long.stdout, /then run\n"fix-audio\.sh --yeti-boosted"\.\n$/);
    assert.equal(short.stdout, long.stdout);
    assert.deepEqual(long.calls, []);
    assert.deepEqual(long.files, []);
  });

  it("refuses an unknown option with exit status 2, on standard error", () => {
    const run = runScript({ args: ["--bogus"] });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /unrecognized option '--bogus'/);
    assert.match(run.stderr, /Run it with --help to see its options\.\n$/);
    assert.deepEqual(run.calls, []);
    assert.deepEqual(run.files, []);
  });

  it("refuses an argument that is not an option", () => {
    const run = runScript({ args: ["now"] });
    assert.equal(run.status, 2);
    assert.match(
      run.stderr,
      /^create-yeti-boosted\.sh takes options only, and got: now\n/,
    );
    assert.deepEqual(run.calls, []);
  });

  it("refuses to run with sudo, before it asks or writes anything", () => {
    const run = runScript({ env: { STUB_UID: "0" } });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /^Run this as yourself, not with sudo\./);
    assert.deepEqual(run.calls, ["id -u"]);
    assert.deepEqual(run.files, []);
  });

  it("runs no command when another script reads it in with source", () => {
    const sandbox = sandboxWith([YETI]);
    sandbox.write("read-in.sh", `source "${SCRIPT}"\n`);
    const run = sandbox.run(path.join(sandbox.dir, "read-in.sh"));
    assert.equal(run.status, 0);
    assert.equal(run.stdout + run.stderr, "");
    assert.deepEqual(sandbox.calls(), []);
  });
});

describe("create-yeti-boosted.sh, when Yeti-Boosted is defined already", () => {
  it("leaves an existing setting file as it is, and asks nothing", () => {
    const run = runScript({
      before: (sandbox) => {
        const file = path.join(sandbox.home, CONFIG);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "the owner's own\n");
      },
    });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /^Yeti-Boosted is defined already, in .*yeti-boosted\.conf\. Nothing changed\.\n/,
    );
    assert.match(run.stdout, /move that file away first\.\n$/);
    assert.equal(
      fs.readFileSync(path.join(run.home, CONFIG), "utf8"),
      "the owner's own\n",
    );
    assert.deepEqual(run.calls, ["id -u"]);
  });

  it("writes nothing when the audio services have Yeti-Boosted from another file", () => {
    const run = runScript({ sources: ["yeti_boosted", BRIO, YETI] });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /^The audio services already have Yeti-Boosted, defined outside /,
    );
    assert.deepEqual(run.files, []);
  });
});

describe("create-yeti-boosted.sh, when it cannot name one Yeti X", () => {
  it("stops with exit status 1 when the audio services do not answer", () => {
    const run = runScript({ sources: null });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "The audio services gave no answer, so the Yeti X cannot be found. Nothing changed.\n",
    );
    assert.deepEqual(run.calls, ["id -u", "pactl list short sources"]);
    assert.deepEqual(run.files, []);
  });

  it("stops with exit status 1 when no Yeti X is listed", () => {
    const run = runScript({ sources: [BRIO] });
    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /^The audio services list no Yeti X microphone\. Plug it in/,
    );
    assert.deepEqual(run.files, []);
  });

  it("names both, and writes nothing, when two Yeti X are listed", () => {
    const run = runScript({ sources: [YETI, BRIO, OTHER_YETI] });
    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      "The audio services list more than one Yeti X microphone, so this cannot tell which to name:\n" +
        `  ${YETI}\n  ${OTHER_YETI}\n` +
        "Leave one plugged in, then run this again. Nothing changed.\n",
    );
    assert.deepEqual(run.files, []);
  });

  it("refuses an unusual name, such as one ending in a number", () => {
    for (const name of [
      `${YETI}-118`,
      `${YETI}"x`,
      YETI.replace("iec958-stereo", "pro-input-0"),
    ]) {
      const run = runScript({ sources: [BRIO, name] });
      assert.equal(run.status, 1, name);
      assert.equal(
        run.stderr,
        `The Yeti X's microphone has an unusual name: ${name}\n` +
          "Its name usually ends in .analog-stereo or .iec958-stereo. Other names appeared while a Yeti X was failing.\n" +
          "Run fix-audio.sh, which restarts the audio services, then run this again. Nothing changed.\n",
      );
      assert.deepEqual(run.files, [], name);
    }
  });
});

describe("create-yeti-boosted.sh, writing the setting file", () => {
  it("writes the file for the one Yeti X listed, and says what loads it", () => {
    const run = runScript();
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.deepEqual(run.files, [CONFIG]);
    const file = path.join(run.home, CONFIG);
    assert.equal(fs.readFileSync(file, "utf8"), EXPECTED_CONFIG);
    assert.equal(fs.statSync(file).mode & 0o777, 0o644);
    assert.equal(
      run.stdout,
      `Wrote ${file}.\n` +
        `It defines Yeti-Boosted, the sound of the Yeti X ${YETI}, 8 times louder.\n` +
        "The audio services read it when they start. To load it now, run fix-audio.sh --yeti-boosted, in the same folder.\n" +
        "That restarts the audio services, and makes Yeti-Boosted the default microphone.\n",
    );
    assert.deepEqual(run.calls, ["id -u", "pactl list short sources"]);
  });

  it("names a Yeti X in its analog profile as well", () => {
    const analog = YETI.replace("iec958-stereo", "analog-stereo");
    const run = runScript({ sources: [analog] });
    assert.equal(run.status, 0);
    assert.equal(
      fs.readFileSync(path.join(run.home, CONFIG), "utf8"),
      EXPECTED_CONFIG.replace(YETI, analog),
    );
  });

  it("with --check, says what it would write, and writes nothing", () => {
    const run = runScript({ args: ["--check"] });
    assert.equal(run.status, 0);
    assert.match(
      run.stdout,
      /^Yeti-Boosted is not defined yet\. Without --check, this would write .*yeti-boosted\.conf,\n/,
    );
    assert.match(
      run.stdout,
      new RegExp(`naming the Yeti X ${YETI.replace(/\./g, "\\.")}\\.\\n$`),
    );
    assert.deepEqual(run.files, []);
  });

  it("says so, and leaves nothing behind, when the folder cannot be made", () => {
    const run = runScript({
      before: (sandbox) =>
        fs.writeFileSync(
          path.join(sandbox.home, ".config"),
          "a file, not a folder\n",
        ),
    });
    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /Could not write .*yeti-boosted\.conf\. Nothing changed\.\n$/,
    );
    assert.deepEqual(run.files, [".config"]);
  });
});

describe("create-yeti-boosted.sh, with a settings file", () => {
  /** The settings that name the webcam's microphone, the BRIO. */
  const BRIO_SETTINGS = {
    microphone: {
      name: "Logitech BRIO",
      usbId: "046d:085e",
      sourcePrefix: "alsa_input.usb-046d_Logitech_BRIO",
    },
  };

  it("writes the file for the microphone the settings file names", () => {
    const run = runScript({
      before: (sandbox) => sandbox.writeSettings(BRIO_SETTINGS),
    });
    assert.equal(run.status, 0);
    assert.equal(run.stderr, "");
    assert.deepEqual(run.files, [CONFIG]);
    assert.equal(
      fs.readFileSync(path.join(run.home, CONFIG), "utf8"),
      EXPECTED_CONFIG.replace(YETI, BRIO).replace(
        "the Yeti X's sound",
        "the Logitech BRIO's sound",
      ),
    );
    assert.match(
      run.stdout,
      /\nIt defines Yeti-Boosted, the sound of the Logitech BRIO alsa_input\.usb-046d_Logitech_BRIO_/,
    );
  });

  it("refuses a settings file with a problem, and writes nothing", () => {
    const run = runScript({
      before: (sandbox) =>
        sandbox.writeSettings({
          microphone: { ...BRIO_SETTINGS.microphone, extra: 1 },
        }),
    });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, "");
    assert.match(
      run.stderr,
      /settings\.json → microphone\.extra is not a setting these scripts read\nFix the settings file, then run this again\. Nothing changed\.\n$/,
    );
    assert.deepEqual(run.files, []);
    assert.deepEqual(run.calls, ["id -u"]);
  });
});
