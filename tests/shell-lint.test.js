"use strict";

/**
 * @file tests/shell-lint.test.js
 * @description That every shell script in this project parses and passes
 *   ShellCheck with no finding. ShellCheck is an outside lint tool for
 *   shell scripts (<https://www.shellcheck.net/>). The owner runs the
 *   scripts in `bin/` by hand, when the laptop has trouble. That is no
 *   moment to meet a quoting mistake. The parts of them in `lib/` run
 *   with them. The stand-in in `tests/stand-ins/` is checked too. It
 *   decides what the tests of the scripts see.
 *
 *   The scripts checked are the `.sh` files in `bin/`, `lib/` and
 *   `tests/stand-ins/`. Each is checked twice: `bash -n` reads it without
 *   running it, and `shellcheck` lints it. `.shellcheckrc` lets ShellCheck
 *   follow a script into the parts it reads in. So a constant that one
 *   file declares and another uses counts as used.
 *
 *   A machine without ShellCheck skips the second check, and says so.
 *   This project's rule is that every script stays clean. So install
 *   ShellCheck before changing a script.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

/** The folders whose `.sh` files are checked. */
const FOLDERS = ["bin", "lib", path.join("tests", "stand-ins")];

/** This project's folder. */
const ROOT = path.join(__dirname, "..");

/**
 * The shell scripts in the checked folders.
 * @returns {string[]}  Each script's path below the project's folder.
 */
function scripts() {
  return FOLDERS.flatMap((folder) =>
    fs
      .readdirSync(path.join(ROOT, folder))
      .filter((name) => name.endsWith(".sh"))
      .sort()
      .map((name) => path.join(folder, name)),
  );
}

/**
 * Whether ShellCheck can be run on this machine.
 * @returns {boolean}
 */
function hasShellcheck() {
  return spawnSync("shellcheck", ["--version"]).error === undefined;
}

describe("the shell scripts", () => {
  it("are found in each checked folder, so that no folder goes unchecked", () => {
    for (const folder of FOLDERS) {
      assert.ok(
        scripts().some((script) => path.dirname(script) === folder),
        `no .sh file found in ${folder}`,
      );
    }
  });

  for (const script of scripts()) {
    it(`${script} parses`, () => {
      const result = spawnSync("/bin/bash", ["-n", script], {
        cwd: ROOT,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
    });

    it(`${script} passes shellcheck with no finding`, (t) => {
      if (!hasShellcheck()) {
        t.skip("ShellCheck is not installed on this machine");
        return;
      }
      const result = spawnSync("shellcheck", [script], {
        cwd: ROOT,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    });
  }
});
