"use strict";

/**
 * @file tests/file-length.test.js
 * @description That no file of code in this project has more than 500
 *   lines of code. This project follows the conventions of LP Ranger,
 *   another of the owner's projects. That limit is one of them. LP
 *   Ranger's lint tool holds its files to it. This project has no lint
 *   tool that counts lines, so this test counts them.
 *
 *   The files checked are every `.sh` and `.js` file under `bin/`, `lib/`
 *   and `tests/`. A line of code is one that is neither blank nor wholly
 *   a comment. In a shell script, a comment line starts with `#`, after
 *   any spaces. In JavaScript, a comment line holds nothing but a
 *   comment. It starts with two slashes, or lies inside a block comment.
 *   That block comment must open at the start of a line. A line counts as
 *   code when code follows a block comment's end on it.
 *
 *   A file over the limit is split, never compacted to fit.
 *   `bin/fix-audio.sh`, for one, reads its parts in from `lib/`.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

/** This project's folder. */
const ROOT = path.join(__dirname, "..");

/** The folders whose files of code are checked, at any depth. */
const FOLDERS = ["bin", "lib", "tests"];

/** The most lines of code a file may have. */
const LIMIT = 500;

/**
 * The files of code under the checked folders.
 * @returns {string[]}  Each file's path below the project's folder,
 *   sorted.
 */
function filesOfCode() {
  return FOLDERS.flatMap((folder) =>
    fs
      .readdirSync(path.join(ROOT, folder), {
        recursive: true,
        withFileTypes: true,
      })
      .filter((entry) => entry.isFile() && /\.(sh|js)$/.test(entry.name))
      .map((entry) =>
        path.relative(ROOT, path.join(entry.parentPath, entry.name)),
      ),
  ).sort();
}

/**
 * The number of lines of code in a file's text.
 * @param {string} text  The file's text.
 * @param {"sh"|"js"} language  Shell or JavaScript, which decides what a
 *   comment line is.
 * @returns {number}
 */
function linesOfCode(text, language) {
  const lineComment = language === "sh" ? "#" : "//";
  let inBlock = false;
  let count = 0;
  for (const raw of text.split("\n")) {
    let rest = raw.trim();
    while (language === "js" && (inBlock || rest.startsWith("/*"))) {
      const end = rest.indexOf("*/", inBlock ? 0 : 2);
      inBlock = end === -1;
      if (inBlock) break;
      rest = rest.slice(end + 2).trim();
    }
    if (!inBlock && rest !== "" && !rest.startsWith(lineComment)) count += 1;
  }
  return count;
}

describe("the length of each file of code", () => {
  it("is counted in lines of code, leaving out blank lines and comment lines", () => {
    const shell = [
      "#!/bin/bash",
      "# A comment.",
      "",
      "set -u",
      "  # An indented comment.",
      "echo done # A comment after code.",
      "",
    ];
    const javascript = [
      '"use strict";',
      "",
      "/**",
      " * A block comment.",
      " */",
      "// A line comment.",
      "const one = 1; // A comment after code.",
      "/* A block comment on one line. */",
      "/* A block comment before code. */ const two = 2;",
      "/* A block comment that ends",
      "   on a later line. */ const three = 3;",
      "",
    ];
    assert.equal(linesOfCode(shell.join("\n"), "sh"), 2);
    assert.equal(linesOfCode(javascript.join("\n"), "js"), 4);
  });

  it("is checked for files in each folder, so that no folder goes unchecked", () => {
    for (const folder of FOLDERS) {
      assert.ok(
        filesOfCode().some((file) => file.startsWith(`${folder}${path.sep}`)),
        `no .sh or .js file found under ${folder}`,
      );
    }
  });

  for (const file of filesOfCode()) {
    it(`${file} has at most ${LIMIT} lines of code`, () => {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      const count = linesOfCode(text, file.endsWith(".sh") ? "sh" : "js");
      assert.ok(count <= LIMIT, `${file} has ${count} lines of code`);
    });
  }
});
