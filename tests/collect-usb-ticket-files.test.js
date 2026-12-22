"use strict";

/**
 * @file tests/collect-usb-ticket-files.test.js
 * @description How `bin/collect-usb-ticket-files.sh` reads the two files
 *   that belong to one computer and its owner. One is the settings file.
 *   Its `logsSince` names the first day of the logs to collect. The other
 *   is the owner's account of the failures. The script copies it into the
 *   `README.txt` of the folder it collects. These tests cover the setting
 *   and the account. They do not cover what the script picks out of the
 *   logs.
 *
 *   The account is in the project's `private/` folder, which git ignores.
 *   The script finds that folder beside its own `bin/` folder. So each
 *   test runs a copy of the script in a sandbox
 *   (`tests/helpers/sandbox.js`). The copy sits in a `project/bin/`
 *   folder there. Beside it, `project/lib/` links to the project's own
 *   `lib/`, whose parts read the settings file. The test writes its own
 *   `project/private/`. The settings file goes in the sandbox's home
 *   folder. So the owner's own files are never read.
 *
 *   Stand-ins play the commands that read the system log, the devices and
 *   the clock. The clock reads 2026-03-14 13:05 UTC. The copy reads a
 *   made-up firmware table, which names the maker and the model. The
 *   folder's name and the summary's heading come from it. The script
 *   still reads some of the computer's own files. They give the operating
 *   system and the kernel's options. The script only reads them, for
 *   `system.txt`, whose other lines no test checks.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SETTINGS_FILE, makeSandbox } = require("./helpers/sandbox");

/** This project's folder. */
const ROOT = path.join(__dirname, "..");

/** The script under test, as the project has it. */
const SCRIPT = path.join(ROOT, "bin", "collect-usb-ticket-files.sh");

/** The script's copy in a sandbox, as a path from the sandbox folder. */
const COPY = path.join("project", "bin", "collect-usb-ticket-files.sh");

/** The script's line that names the firmware's identity table. */
const DMI_LINE = 'DMI_FOLDER="/sys/class/dmi/id"';

/** The made-up firmware table of most runs: its files and their text. */
const FIRMWARE = Object.freeze({
  sys_vendor: "Northwind Systems",
  product_name: "Trailbook 14",
  product_version: "tb14",
});

/** The examples of the private files, which go to a remote. */
const EXAMPLES = path.join(ROOT, "private.example");

/** The example settings file, which holds the other scripts' settings. */
const EXAMPLE_SETTINGS = path.join(ROOT, "settings", "example.json");

/** What the script prints last when the settings file has a problem. */
const REFUSED_END =
  "Fix the settings file, then run this again. Nothing was collected.";

/** The commands the script runs that a sandbox plays with the stand-in. */
const STAND_INS = [
  "date",
  "journalctl",
  "lspci",
  "lsusb",
  "systemctl",
  "uname",
  "uptime",
  "zgrep",
];

/** The system tools the script and the stand-in run for real. */
const REAL_TOOLS = [
  "awk",
  "cat",
  "cut",
  "dirname",
  "du",
  "grep",
  "mkdir",
  "node",
  "readlink",
  "sort",
  "tail",
  "tar",
  "tr",
  "xz",
];

/** The folder the script collects into, at the sandbox's time. */
const FOLDER = "northwind-systems-usb-ticket-2026-03-14-1305";

/** One kernel message, so that the collected kernel log is not empty. */
const KERNEL =
  "2026-03-14T12:00:00+0000 laptop kernel: usb 1-6: new high-speed USB device number 2 using xhci_hcd\n";

/** A made-up account of the failures. */
const ACCOUNT =
  "WHAT HAPPENS\n\nEvery USB device stops at once.\n\n\nUSUALLY CONNECTED\n\nA keyboard, through a hub.\n";

/** The end of the opening lines of `README.txt`, above the account. */
const OPENING = "laptop's local time.\n\n\n";

/** The start of the list of files in `README.txt`, below the account. */
const FILES = "\n\nTHE FILES\n";

/** What `README.txt` holds in place of an account when none was given. */
const NO_ACCOUNT =
  "THE ACCOUNT OF THE FAILURES\n\nNone was given with these files.\n";

/**
 * The call that reads the kernel's messages from a day on.
 * @param {string} day  The day, as `2026-01-20`.
 * @returns {string}  The call as a stand-in records it.
 */
function kernelRead(day) {
  return `journalctl _TRANSPORT=kernel --since ${day} 00:00:00 -o short-iso --no-pager`;
}

/**
 * The call that reads the lid, power-button and sleep events from a day
 * on.
 * @param {string} day  The day, as `2026-01-20`.
 * @returns {string}  The call as a stand-in records it.
 */
function eventsRead(day) {
  return `journalctl -u systemd-logind --since ${day} 00:00:00 -o short-iso --no-pager`;
}

/**
 * What one run of `bin/collect-usb-ticket-files.sh` gave.
 * @typedef {object} CollectRun
 * @property {number|null} status  The exit status.
 * @property {string} stdout  What it printed to standard output.
 * @property {string} stderr  What it printed to standard error.
 * @property {string[]} calls  Every call a stand-in recorded, in order.
 * @property {string[]} saved  The files it left under its home folder.
 * @property {string} settings  The path at which it looks for the
 *   settings file.
 * @property {string} account  The path at which it looks for the account.
 * @property {(name: string, folder?: string) => string} read  The text
 *   of one file of the folder it collected. That folder is `FOLDER`
 *   when not named.
 */

/**
 * Runs a copy of `bin/collect-usb-ticket-files.sh` in a new sandbox.
 * @param {object} [setup]
 * @param {object|string} [setup.settings]  The settings file, as
 *   `Sandbox.writeSettings` takes it. The file does not exist when this
 *   is left out.
 * @param {string} [setup.account]  The text of the account. The file does
 *   not exist when this is left out.
 * @param {boolean} [setup.examples]  Whether the private folder starts as
 *   a copy of `private.example/`.
 * @param {Object<string, string>} [setup.firmware]  The firmware table's
 *   files and their text. It is `FIRMWARE` when left out.
 * @returns {CollectRun}
 */
function runCollect(setup = {}) {
  const sandbox = makeSandbox({
    purpose: "collect-usb-ticket-files",
    standIns: STAND_INS,
    realTools: REAL_TOOLS,
  });
  const project = path.join(fs.realpathSync(sandbox.dir), "project");
  const folder = path.join(project, "private");
  const account = path.join(folder, "ticket-account.txt");
  const firmware = path.join(project, "dmi");
  fs.mkdirSync(firmware, { recursive: true });
  for (const [name, value] of Object.entries(setup.firmware ?? FIRMWARE)) {
    fs.writeFileSync(path.join(firmware, name), `${value}\n`);
  }
  const script = fs.readFileSync(SCRIPT, "utf8");
  assert.equal(script.split(DMI_LINE).length, 2, `one line ${DMI_LINE}`);
  fs.mkdirSync(path.join(project, "bin"), { recursive: true });
  fs.writeFileSync(
    path.join(project, COPY.slice("project/".length)),
    script.replace(DMI_LINE, `DMI_FOLDER="${firmware}"`),
  );
  fs.symlinkSync(path.join(ROOT, "lib"), path.join(project, "lib"));
  if (setup.examples) fs.cpSync(EXAMPLES, folder, { recursive: true });
  if (setup.account !== undefined) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(account, setup.account);
  }
  if (setup.settings !== undefined) sandbox.writeSettings(setup.settings);
  sandbox.write("kernel.log", KERNEL);
  const result = sandbox.run(COPY);
  return {
    ...result,
    calls: sandbox.calls(),
    saved: sandbox.homeFiles(),
    settings: path.join(sandbox.home, SETTINGS_FILE),
    account,
    read: (name, folder = FOLDER) =>
      fs.readFileSync(path.join(sandbox.home, folder, name), "utf8"),
  };
}

/**
 * Asserts that a run stopped at its settings file. It exited with status
 * 2. On standard error, it named the problem, then what to do. It read
 * nothing from the system log, and wrote nothing.
 * @param {CollectRun} run  The run.
 * @param {string} problem  The problem's line, expected on standard error.
 */
function assertRefused(run, problem) {
  assert.equal(run.stderr, `${problem}\n${REFUSED_END}\n`);
  assert.equal(run.status, 2);
  assert.equal(run.stdout, "");
  assert.deepEqual(run.saved, []);
  assert.deepEqual(
    run.calls.filter((call) => call.startsWith("journalctl")),
    [],
  );
}

describe("collect-usb-ticket-files.sh, with the owner's files", () => {
  it("copies the account, word for word, between the opening of README.txt and its list of files", () => {
    const run = runCollect({
      settings: { logsSince: "2026-01-20" },
      account: ACCOUNT,
    });
    assert.equal(run.stderr, "");
    assert.equal(run.status, 0);
    assert.ok(
      run.read("README.txt").includes(`${OPENING}${ACCOUNT}${FILES}`),
      run.read("README.txt"),
    );
    assert.doesNotMatch(run.stdout, /No account/);
  });

  it("points from usb-devices.txt to the account's list of what is usually connected", () => {
    const run = runCollect({ account: ACCOUNT });
    assert.ok(
      run
        .read("usb-devices.txt")
        .startsWith(
          "USB devices connected when these files were collected. README.txt\nlists what is usually connected.\n",
        ),
    );
  });

  it("collects the kernel's messages and the lid events from the day logsSince names", () => {
    const run = runCollect({
      settings: { logsSince: "2026-01-20" },
      account: ACCOUNT,
    });
    assert.equal(run.status, 0);
    assert.ok(run.calls.includes(kernelRead("2026-01-20")), run.calls.join());
    assert.ok(run.calls.includes(eventsRead("2026-01-20")), run.calls.join());
    assert.match(
      run.stdout,
      /^Reading the kernel log since January 20, 2026$/m,
    );
    assert.match(
      run.read("README.txt"),
      /^kernel-log\.txt +All kernel messages since January 20, 2026, across$/m,
    );
    assert.doesNotMatch(run.stdout, /No logsSince/);
  });

  it("reads logsSince from a settings file that also holds the other scripts' settings", () => {
    const others = JSON.parse(fs.readFileSync(EXAMPLE_SETTINGS, "utf8"));
    const run = runCollect({
      settings: { ...others, logsSince: "2026-01-20" },
    });
    assert.equal(run.stderr, "");
    assert.equal(run.status, 0);
    assert.ok(run.calls.includes(kernelRead("2026-01-20")), run.calls.join());
  });

  it("collects into a folder named for the time, and packs it into one archive", () => {
    const run = runCollect({ account: ACCOUNT });
    assert.equal(run.status, 0);
    assert.ok(run.saved.includes(`${FOLDER}.tar.xz`), run.saved.join());
    assert.ok(run.saved.includes(`${FOLDER}/README.txt`), run.saved.join());
    assert.ok(
      run.saved.every((file) => file.startsWith(FOLDER)),
      run.saved.join(),
    );
  });
});

describe("collect-usb-ticket-files.sh, without the owner's files", () => {
  it("collects the 30 days before the run, and says that no setting names the first day", () => {
    const run = runCollect();
    assert.equal(run.stderr, "");
    assert.equal(run.status, 0);
    assert.ok(run.calls.includes(kernelRead("2026-02-12")), run.calls.join());
    assert.ok(run.calls.includes(eventsRead("2026-02-12")), run.calls.join());
    assert.ok(
      run.stdout.includes(
        `No logsSince setting was found in ${run.settings}, so the logs start 30 days back, on February 12, 2026.\n`,
      ),
      run.stdout,
    );
  });

  it("collects the 30 days before the run when the settings file gives no logsSince", () => {
    const run = runCollect({
      settings: fs.readFileSync(EXAMPLE_SETTINGS, "utf8"),
    });
    assert.equal(run.stderr, "");
    assert.equal(run.status, 0);
    assert.ok(run.calls.includes(kernelRead("2026-02-12")), run.calls.join());
    assert.match(run.stdout, /^No logsSince setting was found in /m);
  });

  it("says in README.txt, and when it runs, that no account was given", () => {
    const run = runCollect();
    assert.equal(run.status, 0);
    assert.ok(
      run.read("README.txt").includes(`${OPENING}${NO_ACCOUNT}${FILES}`),
      run.read("README.txt"),
    );
    assert.ok(
      run.stdout.includes(
        `No account of the failures could be read from ${run.account}, so README.txt says that none was given.\n`,
      ),
      run.stdout,
    );
  });

  it("leaves the pointer to the account out of usb-devices.txt", () => {
    const run = runCollect();
    assert.ok(
      run
        .read("usb-devices.txt")
        .startsWith(
          "USB devices connected when these files were collected.\n\nLIST\n",
        ),
      run.read("usb-devices.txt"),
    );
  });

  it("treats an account file with nothing in it as no account", () => {
    const run = runCollect({ account: "" });
    assert.equal(run.status, 0);
    assert.ok(
      run.read("README.txt").includes(`${OPENING}${NO_ACCOUNT}${FILES}`),
      run.read("README.txt"),
    );
  });

  it("runs with a copy of private.example/: the logs start 30 days back, and the example account is copied in", () => {
    const run = runCollect({ examples: true });
    const example = fs.readFileSync(
      path.join(EXAMPLES, "ticket-account.txt"),
      "utf8",
    );
    assert.equal(run.stderr, "");
    assert.equal(run.status, 0);
    assert.ok(run.calls.includes(kernelRead("2026-02-12")), run.calls.join());
    assert.ok(
      run.read("README.txt").includes(`${OPENING}${example}${FILES}`),
      run.read("README.txt"),
    );
  });
});

describe("collect-usb-ticket-files.sh, with a wrong settings file", () => {
  for (const value of [
    "tomorrow",
    "01/20/2026",
    "2026-01-20 12:00",
    "",
    20260120,
  ]) {
    it(`stops before it reads or writes anything when logsSince is ${JSON.stringify(value)}, which is not written as a day`, () => {
      const run = runCollect({
        settings: { logsSince: value },
        account: ACCOUNT,
      });
      assertRefused(
        run,
        `${run.settings} → logsSince must be a day written as YEAR-MONTH-DAY, such as 2026-01-15; it is ${JSON.stringify(value)}`,
      );
    });
  }

  it("stops before it reads or writes anything when logsSince is a day the calendar does not have", () => {
    const run = runCollect({
      settings: { logsSince: "2026-02-31" },
      account: ACCOUNT,
    });
    assertRefused(
      run,
      `${run.settings} → logsSince must be a day the calendar has, such as 2026-01-15; it is "2026-02-31"`,
    );
  });

  it("stops before it reads or writes anything when a setting's name is misspelled, and names it", () => {
    const run = runCollect({
      settings: { logSince: "2026-01-20" },
      account: ACCOUNT,
    });
    assertRefused(
      run,
      `${run.settings} → logSince is not a setting these scripts read`,
    );
  });
});

describe("collect-usb-ticket-files.sh, naming the laptop", () => {
  it("names the maker and the model, as the firmware gives them", () => {
    const run = runCollect();
    assert.equal(run.status, 0);
    assert.ok(
      run
        .read("README.txt")
        .startsWith(
          "USB FAILURES ON THIS NORTHWIND SYSTEMS TRAILBOOK 14 (tb14)\n\nThese files go with a support ticket.",
        ),
      run.read("README.txt"),
    );
    assert.match(
      run.read("system.txt"),
      /\nMaker: {5}Northwind Systems\nModel: {5}Trailbook 14 \(tb14\)\n/,
    );
    assert.ok(run.saved.includes(`${FOLDER}.tar.xz`), run.saved.join());
    assert.match(
      run.stdout,
      /\nDone\. Attach this file to your support ticket:\n/,
    );
  });

  it("names its folder after any maker, and says unknown when the firmware does not tell", () => {
    const odd = runCollect({ firmware: { sys_vendor: "Acme Inc." } });
    const none = runCollect({ firmware: {} });
    const folder = (maker) => `${maker}-usb-ticket-2026-03-14-1305`;
    assert.equal(odd.status, 0);
    assert.ok(
      odd.saved.includes(`${folder("acme-inc")}.tar.xz`),
      odd.saved.join(),
    );
    assert.equal(none.status, 0);
    assert.ok(
      none
        .read("README.txt", folder("unknown"))
        .startsWith("USB FAILURES ON THIS UNKNOWN UNKNOWN (unknown)\n"),
    );
  });
});
