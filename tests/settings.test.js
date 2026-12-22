"use strict";

/**
 * @file tests/settings.test.js
 * @description The tests of the settings file's reading. The settings
 *   file holds what differs from one computer to another. The scripts
 *   read it through `lib/settings.sh`, which runs `lib/read-settings.js`.
 *   That program checks the file against `settings/schema.json` with Ajv.
 *
 *   The tests cover four things. The program's words for each problem.
 *   The example file, which must pass and must match the scripts' own
 *   values. The shell part, which must need no Node.js without a file.
 *   And an old Node.js, which must say it is too old.
 *
 *   The tests of each script with a settings file are with that
 *   script's other tests.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeSandbox } = require("./helpers/sandbox");
const {
  NOT_A_SETTING,
  nodeProblem,
  readSettings,
  settingLines,
} = require("../lib/read-settings");

/** The project's folder. */
const ROOT = path.join(__dirname, "..");

/** The program that reads the settings file. */
const READER = path.join(ROOT, "lib", "read-settings.js");

/** The example settings file. */
const EXAMPLE = path.join(ROOT, "settings", "example.json");

/** An older Node.js, which some systems keep in /usr/bin. */
const SYSTEM_NODE = "/usr/bin/node";

/** The temporary folders made so far, removed when the tests end. */
const made = [];

/**
 * Writes a settings file into a new temporary folder. The folder is
 * removed when the test process exits.
 * @param {string} text  The file's text.
 * @returns {string}  The file's path.
 */
function settingsFile(text) {
  if (made.length === 0) {
    process.once("exit", () => {
      for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
    });
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-test-"));
  made.push(dir);
  const file = path.join(dir, "settings.json");
  fs.writeFileSync(file, text);
  return file;
}

/**
 * The value a script's line `NAME="value"` gives.
 * @param {string} script  The script's path below the project's folder.
 * @param {string} name  The variable's name.
 * @returns {string}
 */
function scriptValue(script, name) {
  const text = fs.readFileSync(path.join(ROOT, script), "utf8");
  const found = text.match(new RegExp(`^${name}="([^"]*)"$`, "m"));
  assert.notEqual(found, null, `${script} has no line ${name}="..."`);
  return found[1];
}

describe("read-settings.js, checking a settings file", () => {
  it("gives each setting of the example as a line, a group's with a dot", () => {
    const { values, problems } = readSettings(EXAMPLE);
    assert.deepEqual(problems, []);
    assert.deepEqual(settingLines(values), [
      "usbController=0000:00:14.0",
      "microphone.name=Yeti X",
      "microphone.usbId=046d:0aaf",
      "microphone.sourcePrefix=alsa_input.usb-Blue_Microphones_Yeti_X",
    ]);
  });

  it("accepts a file with only some settings, or none", () => {
    const some = settingsFile('{ "usbController": "0000:00:0d.0" }\n');
    const none = settingsFile("{}\n");
    assert.deepEqual(settingLines(readSettings(some).values), [
      "usbController=0000:00:0d.0",
    ]);
    assert.deepEqual(readSettings(none), { values: {}, problems: [] });
  });

  it("names each problem once, in the words of the schema", () => {
    const file = settingsFile(
      JSON.stringify({
        usbController: "00:14.0",
        microphone: { name: "Mic\\1", usbId: "046D:0AAF" },
        extra: true,
      }),
    );
    assert.deepEqual(readSettings(file), {
      values: null,
      problems: [
        `${file} → extra ${NOT_A_SETTING}`,
        `${file} → usbController must be a PCI address with its domain, in lowercase, such as 0000:00:14.0; it is "00:14.0"`,
        `${file} → microphone.sourcePrefix is missing`,
        `${file} → microphone.name must be a name of 1 to 40 letters, digits, spaces, dots, dashes, underscores or brackets, such as Yeti X; it is "Mic\\\\1"`,
        `${file} → microphone.usbId must be a USB ID in lowercase, as vendor:product, such as 046d:0aaf; it is "046D:0AAF"`,
      ],
    });
  });

  it("refuses a file that is not an object, or not JSON, or missing", () => {
    const list = settingsFile("[]\n");
    const broken = settingsFile('{ "usbController": }\n');
    const missing = path.join(path.dirname(list), "none.json");
    assert.deepEqual(readSettings(list).problems, [
      `${list} must be an object of settings, such as {"usbController": "0000:00:14.0"}; it is []`,
    ]);
    const [notJson] = readSettings(broken).problems;
    assert.match(notJson, /^.*settings\.json could not be read as JSON: /);
    assert.equal(notJson.includes("\n"), false);
    assert.match(readSettings(missing).problems[0], /could not be read: /);
  });

  it("knows which versions of Node.js can run it", () => {
    assert.equal(nodeProblem("24.0.0"), null);
    assert.equal(nodeProblem("26.15.0"), null);
    assert.equal(
      nodeProblem("12.22.9"),
      "Reading the settings file needs Node.js 24 or later. This is Node.js 12.22.9.",
    );
  });
});

describe("read-settings.js, run as a program", () => {
  it("prints the settings and exits 0, or prints the problems and exits 1", () => {
    const good = spawnSync(process.execPath, [READER, EXAMPLE], {
      encoding: "utf8",
    });
    assert.equal(good.status, 0);
    assert.equal(good.stderr, "");
    assert.match(good.stdout, /^usbController=0000:00:14\.0\nmicrophone\./);
    const file = settingsFile('{ "usbControler": "0000:00:14.0" }\n');
    const bad = spawnSync(process.execPath, [READER, file], {
      encoding: "utf8",
    });
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.equal(bad.stderr, `${file} → usbControler ${NOT_A_SETTING}\n`);
  });

  it("exits 2 unless it is given one file", () => {
    const run = spawnSync(process.execPath, [READER], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.equal(
      run.stderr,
      "Give the settings file's path, and nothing else.\n",
    );
  });

  it("says so on an older Node.js, which can still read its code", (t) => {
    const version = spawnSync(SYSTEM_NODE, ["--version"], {
      encoding: "utf8",
    });
    const major = Number(
      (version.stdout ?? "").replace(/^v/, "").split(".")[0],
    );
    if (version.status !== 0 || !(major < 24)) {
      t.skip(`no Node.js older than 24 at ${SYSTEM_NODE}`);
      return;
    }
    const run = spawnSync(SYSTEM_NODE, [READER, EXAMPLE], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /^Reading the settings file needs Node\.js 24 or later\. This is Node\.js \d+\.\d+\.\d+\.\n$/,
    );
  });
});

describe("settings/example.json, the example settings file", () => {
  it("holds the values the scripts use without a settings file", () => {
    const { values } = readSettings(EXAMPLE);
    assert.equal(
      values.usbController,
      scriptValue("bin/restore-usb-controller.sh", "controller"),
    );
    for (const script of ["bin/fix-audio.sh", "bin/create-yeti-boosted.sh"]) {
      assert.equal(values.microphone.name, scriptValue(script, "YETI_NAME"));
      assert.equal(
        values.microphone.sourcePrefix,
        scriptValue(script, "YETI_SOURCE_PREFIX"),
      );
    }
    assert.equal(
      values.microphone.usbId,
      scriptValue("bin/fix-audio.sh", "YETI_USB_ID"),
    );
  });
});

describe("settings.sh, the shell part that reads the settings file", () => {
  /**
   * Runs the shell part's functions in a sandbox.
   * @param {string} body  The commands to run after reading the part in.
   * @param {object} [setup]
   * @param {boolean} [setup.node]  Whether `node` can be found.
   * @param {object|string} [setup.settings]  A settings file to write.
   * @returns {import("./helpers/sandbox").RunResult}
   */
  function runPart(body, setup = {}) {
    const sandbox = makeSandbox({
      purpose: "settings",
      standIns: [],
      realTools: setup.node ? ["awk", "node"] : ["awk"],
    });
    if (setup.settings !== undefined) sandbox.writeSettings(setup.settings);
    const part = path.join(ROOT, "lib", "settings.sh");
    sandbox.write("run.sh", `source "${part}"\n${body}\n`);
    return sandbox.run(path.join(sandbox.dir, "run.sh"));
  }

  it("needs no Node.js, and prints nothing, when there is no settings file", () => {
    const run = runPart(`settings_lines "${path.join(ROOT, "lib")}"`);
    assert.deepEqual(run, { status: 0, stdout: "", stderr: "" });
  });

  it("says Node.js is missing when there is a settings file", () => {
    const run = runPart(`settings_lines "${path.join(ROOT, "lib")}"`, {
      settings: { usbController: "0000:00:14.0" },
    });
    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /^The settings file .*\/\.config\/local-hardware-diagnostic\/settings\.json needs Node\.js to be read, and the command node was not found\.\n$/,
    );
  });

  it("gives a setting's value, or the value to use without one", () => {
    const run = runPart(
      [
        `lines="$(settings_lines "${path.join(ROOT, "lib")}")" || exit 9`,
        'setting "${lines}" usbController "unused"',
        'setting "${lines}" microphone.name "Yeti X"',
      ].join("\n"),
      { node: true, settings: { usbController: "0000:00:0d.0" } },
    );
    assert.deepEqual(run, {
      status: 0,
      stdout: "0000:00:0d.0\nYeti X\n",
      stderr: "",
    });
  });
});
