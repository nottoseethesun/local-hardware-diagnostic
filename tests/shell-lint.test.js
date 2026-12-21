"use strict";

/**
 * @file tests/shell-lint.test.js
 * @description That every shell script in this project parses and passes
 *   ShellCheck, the outside lint tool for shell scripts
 *   (<https://www.shellcheck.net/>), with no finding. The scripts in
 *   `bin/`, and the parts of them in `lib/`, are run by hand when the
 *   laptop's USB or audio has failed, which is no moment to meet a
 *   quoting mistake, and the stand-in in `tests/stand-ins/` decides what
 *   every other test sees. Each script is checked twice: `bash -n` reads
 *   it without running it, and `shellcheck` lints it. `.shellcheckrc`
 *   lets ShellCheck follow a script into the parts it reads in, so that
 *   a constant one file declares and another uses counts as used. A
 *   machine without ShellCheck skips the second check and says so; this
 *   project's rule is that it stays clean, so install it before changing
 *   a script.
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
