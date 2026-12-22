"use strict";

/**
 * @file tests/gitignore.test.js
 * @description That git keeps this project's private files off every
 *   remote. `private/` holds what belongs to one computer and its owner.
 *   It holds a script's settings, and the owner's account of the
 *   failures. It also holds the dated records of the investigation.
 *   `.gitignore` lists that folder. `private.example/` is tracked, and
 *   holds an example of each private file a script reads.
 *
 *   A wrong line in `.gitignore` would publish the private files, and no
 *   script would fail. So these tests ask git itself. They make one empty
 *   repository in the system's temp directory. They give it this
 *   project's `.gitignore`, and ask `git check-ignore` about each path.
 *   Git runs without the user's or the system's settings. So no ignore
 *   list outside this project can change an answer.
 *
 *   A machine without git skips these tests, and says so. The repository
 *   is removed when the tests end.
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

/** This project's folder. */
const ROOT = path.join(__dirname, "..");

/** Paths that must stay off a remote, from the project's folder. */
const PRIVATE = [
  "private/collect-usb-ticket-files.conf",
  "private/ticket-account.txt",
  "private/documentation/a-record.md",
  "tests/private/a-file.txt",
  ".claude/settings.local.json",
];

/** Paths that must reach a remote, from the project's folder. */
const TRACKED = [
  ".gitignore",
  "README.md",
  "bin/collect-usb-ticket-files.sh",
  "private.example/collect-usb-ticket-files.conf",
  "private.example/ticket-account.txt",
  "tests/fixtures/pactl-cards.txt",
];

/**
 * Whether git can be run on this machine.
 * @returns {boolean}
 */
function hasGit() {
  return spawnSync("git", ["--version"]).error === undefined;
}

/**
 * Runs git in a repository, without the user's or the system's settings.
 * @param {string} repo  The repository's folder.
 * @param {string[]} args  Git's arguments.
 * @returns {{status: number|null, stderr: string}}  The exit status, and
 *   what git printed to standard error.
 */
function git(repo, args) {
  const result = spawnSync("git", args, {
    cwd: repo,
    env: {
      PATH: process.env.PATH,
      HOME: repo,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
    encoding: "utf8",
  });
  return { status: result.status, stderr: result.stderr };
}

/**
 * Whether git ignores a path in a repository.
 * @param {string} repo  The repository's folder.
 * @param {string} file  The path, from the repository's folder.
 * @returns {boolean}
 * @throws {Error} When git could not answer.
 */
function ignores(repo, file) {
  const { status, stderr } = git(repo, ["check-ignore", "--quiet", file]);
  if (status !== 0 && status !== 1) {
    throw new Error(`git check-ignore ${file} ended with ${status}: ${stderr}`);
  }
  return status === 0;
}

describe("this project's .gitignore", () => {
  /*-
   * The repository the tests ask git about, or undefined on a machine
   * without git.
   */
  let repo;

  before(() => {
    if (!hasGit()) return;
    repo = fs.mkdtempSync(
      path.join(os.tmpdir(), "local-hardware-diagnostic-test-gitignore-"),
    );
    fs.copyFileSync(
      path.join(ROOT, ".gitignore"),
      path.join(repo, ".gitignore"),
    );
    const made = git(repo, ["init", "--quiet"]);
    assert.equal(made.status, 0, made.stderr);
  });

  after(() => {
    if (repo !== undefined) fs.rmSync(repo, { recursive: true, force: true });
  });

  for (const file of PRIVATE) {
    it(`keeps ${file} out of git`, (t) => {
      if (repo === undefined) {
        t.skip("git is not installed on this machine");
        return;
      }
      assert.equal(ignores(repo, file), true);
    });
  }

  for (const file of TRACKED) {
    it(`lets git track ${file}`, (t) => {
      if (repo === undefined) {
        t.skip("git is not installed on this machine");
        return;
      }
      assert.equal(ignores(repo, file), false);
    });
  }
});
