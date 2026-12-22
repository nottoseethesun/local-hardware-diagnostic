"use strict";

/**
 * @file tests/helpers/sandbox.js
 * @description The sandbox in which a test runs one of this project's
 *   shell scripts. The scripts act on the laptop itself. `fix-audio.sh`
 *   restarts the audio services, which cuts off the owner's microphones.
 *   `restore-usb-controller.sh` resets a USB controller, which cuts off
 *   every USB device. The others read the computer's own state, and write
 *   into the home folder. A test must do none of this for real.
 *
 *   A sandbox is a folder in the system's temp directory. Its `stub/`
 *   folder gets a launcher for each stand-in command, named for the
 *   command. Each launcher is a two-line script that runs
 *   `tests/stand-ins/commands.sh`, with the command's name in `PLAYS`.
 *   That file plays the command, and appends each call to one file.
 *   `real/` gets a link to each harmless system tool the script needs,
 *   such as `awk`. Each comes from a fixed list of system folders, never
 *   from the developer's own `PATH`. The one exception is `node`, which
 *   reads a settings file. Its link is to the Node.js that runs the
 *   tests. The system folders may hold an older one. `home/` is the
 *   script's home folder. So its logs land there, never in the owner's
 *   `~/logs/`. A settings file the owner keeps there is never read.
 *
 *   `run` starts the script with bash, with a `PATH` of `stub/` and
 *   `real/` alone. A command that is neither a stand-in nor a linked tool
 *   is then not found. So the script fails where a test can see it.
 *
 *   The sandbox writes each launcher as runnable itself. So the tests do
 *   not depend on the file modes of this folder's own files. One exit
 *   hook removes every sandbox when the test process exits. It is a file
 *   of its own because the tests of every script use it.
 *
 *   In short, the stand-ins play the commands a test keeps from the
 *   laptop. Harmless tools run for real, and no other command is found.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

/** The stand-in that plays every command a sandbox has a launcher for. */
const STAND_IN = path.join(__dirname, "..", "stand-ins", "commands.sh");

/** The shared fixtures a stand-in answers from when a test wrote none. */
const FIXTURES = path.join(__dirname, "..", "fixtures");

/** The settings file's path below the home folder. */
const SETTINGS_FILE = ".config/local-hardware-diagnostic/settings.json";

/** Folders searched, in this order, for a real tool. */
const SYSTEM_FOLDERS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/**
 * Commands a sandbox refuses to link for real. Each can change the
 * laptop, or reads its state. That state is its devices, audio services,
 * system log, power settings or NVIDIA card.
 */
const NEVER_REAL = new Set([
  "doas",
  "journalctl",
  "loginctl",
  "lspci",
  "lsusb",
  "nvidia-smi",
  "pacat",
  "pacmd",
  "pactl",
  "parec",
  "pkexec",
  "pw-cli",
  "pw-link",
  "su",
  "sudo",
  "system76-power",
  "systemctl",
  "udevadm",
  "wpctl",
]);

/** Milliseconds one run of a script may take before it is stopped. */
const RUN_LIMIT_MS = 60000;

/** The sandbox folders this process made, for its exit hook to remove. */
const made = [];

/** Removes every sandbox folder this process made. */
function removeAll() {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The path of a real tool, from the first system folder that has it.
 * For `node`, it is the Node.js that runs the tests instead.
 * @param {string} name  The tool's name, such as `awk`.
 * @returns {string}  The tool's absolute path.
 * @throws {Error} When a sandbox never runs the tool for real, or no
 *   system folder has it.
 */
function realPath(name) {
  if (NEVER_REAL.has(name)) {
    throw new Error(`A sandbox never runs ${name} for real.`);
  }
  if (name === "node") return process.execPath;
  const found = SYSTEM_FOLDERS.map((folder) => path.join(folder, name)).find(
    (candidate) => fs.existsSync(candidate),
  );
  if (found === undefined) {
    throw new Error(`No system folder has the tool ${name}.`);
  }
  return found;
}

/**
 * The lines of a text file, without the empty ones.
 * @param {string} file  The file's path.
 * @returns {string[]}  The lines, or none when the file does not exist.
 */
function linesOf(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "");
}

/**
 * The files under a folder, at any depth.
 * @param {string} folder  The folder's path.
 * @returns {string[]}  Each file's path below the folder, sorted.
 */
function filesUnder(folder) {
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name)),
    )
    .sort();
}

/**
 * What one run of a script gave.
 * @typedef {object} RunResult
 * @property {number|null} status  The exit status, or null when the run
 *   was stopped at `RUN_LIMIT_MS`.
 * @property {string} stdout  What it printed to standard output.
 * @property {string} stderr  What it printed to standard error.
 */

/**
 * A sandbox, as `makeSandbox` gives it.
 * @typedef {object} Sandbox
 * @property {string} dir  The sandbox folder.
 * @property {string} home  The folder the script sees as the home folder.
 * @property {(name: string, content: string|Buffer) => void} write
 *   Writes a fixture or a marker into the sandbox folder.
 * @property {(script: string, args?: string[], options?: {input?: string, env?: Object<string, string>}) => RunResult} run
 *   Runs a script with bash. `input` is what the script reads from
 *   standard input, nothing when left out. `env` adds to the variables
 *   the script and the stand-ins see.
 * @property {() => string[]} calls  Every line the stand-ins recorded so
 *   far, in order. Most are a call: the command's name and its
 *   arguments. The stand-in for sudo also records what it was given to
 *   write.
 * @property {(settings: object|string) => void} writeSettings  Writes
 *   the settings file into the home folder, as JSON. A string is
 *   written as it is.
 * @property {() => string[]} homeFiles  The files the script has left
 *   under its home folder. A settings file the test wrote is not among
 *   them.
 */

/**
 * Runs a script inside a sandbox.
 * @param {{dir: string, stub: string, real: string, home: string, callsFile: string}} box
 *   The sandbox's folders and its file of calls.
 * @param {string} script  The script's path.
 * @param {string[]} args  Its arguments.
 * @param {{input?: string, env?: Object<string, string>}} options  As for
 *   `Sandbox.run`.
 * @returns {RunResult}
 * @throws {Error} When bash could not be started.
 */
function runIn(box, script, args, options) {
  const result = spawnSync("/bin/bash", [script, ...args], {
    cwd: box.dir,
    env: {
      PATH: `${box.stub}:${box.real}`,
      HOME: box.home,
      SANDBOX: box.dir,
      STUB_CALLS: box.callsFile,
      FIXTURES,
      REAL_DATE: realPath("date"),
      REAL_SLEEP: realPath("sleep"),
      ...options.env,
    },
    input: options.input ?? "",
    encoding: "utf8",
    timeout: RUN_LIMIT_MS,
  });
  if (result.error && result.error.code !== "ETIMEDOUT") throw result.error;
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

/**
 * Makes a sandbox.
 * @param {object} setup
 * @param {string} setup.purpose  A word for the folder's name, such as
 *   `fix-audio`.
 * @param {string[]} setup.standIns  The commands to play with the
 *   stand-in.
 * @param {string[]} setup.realTools  The system tools to link for real.
 * @returns {Sandbox}
 * @throws {Error} When a real tool is refused or missing.
 */
function makeSandbox({ purpose, standIns, realTools }) {
  if (made.length === 0) process.once("exit", removeAll);
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), `local-hardware-diagnostic-test-${purpose}-`),
  );
  made.push(dir);
  const box = {
    dir,
    stub: path.join(dir, "stub"),
    real: path.join(dir, "real"),
    home: path.join(dir, "home"),
    callsFile: path.join(dir, "calls.txt"),
  };
  for (const folder of [box.stub, box.real, box.home]) fs.mkdirSync(folder);
  for (const name of standIns) {
    fs.writeFileSync(
      path.join(box.stub, name),
      `#!/bin/bash\nPLAYS=${name} exec /bin/bash "${STAND_IN}" "$@"\n`,
      { mode: 0o755 },
    );
  }
  for (const name of realTools) {
    fs.symlinkSync(realPath(name), path.join(box.real, name));
  }
  return {
    dir,
    home: box.home,
    write: (name, content) => fs.writeFileSync(path.join(dir, name), content),
    writeSettings: (settings) => writeSettings(box.home, settings),
    run: (script, args = [], options = {}) => runIn(box, script, args, options),
    calls: () => linesOf(box.callsFile),
    homeFiles: () =>
      filesUnder(box.home).filter((file) => file !== SETTINGS_FILE),
  };
}

/**
 * Writes the settings file under a home folder.
 * @param {string} home  The home folder.
 * @param {object|string} settings  The settings, written as JSON. A
 *   string is written as it is, as a test of a broken file needs.
 */
function writeSettings(home, settings) {
  const file = path.join(home, SETTINGS_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text =
    typeof settings === "string"
      ? settings
      : `${JSON.stringify(settings, null, 2)}\n`;
  fs.writeFileSync(file, text);
}

module.exports = { SETTINGS_FILE, makeSandbox };
