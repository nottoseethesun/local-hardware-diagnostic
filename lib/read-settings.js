"use strict";

/**
 * @file lib/read-settings.js
 * @description Reads the settings file, checks it, and prints each
 *   setting. The settings file holds what differs from one computer or
 *   owner to another. An example is the main USB controller's address.
 *   The shell scripts run this file through `lib/settings.sh`, and only
 *   when the settings file exists.
 *
 *   The check uses Ajv, the JSON Schema validator, as LP Ranger does. The
 *   schema is `settings/schema.json`. It names every key a settings file
 *   may hold, and refuses any other. So a misspelled setting is reported,
 *   not silently ignored. Each value's schema carries, as its
 *   `description`, the words a refusal uses. An example is
 *   "settings.json → usbController must be a PCI address ...; it is
 *   "00:14.0"".
 *
 *   Node.js runs this file as `node lib/read-settings.js FILE`. It then
 *   prints one line "name=value" for each setting in the file. A name in
 *   a group has a dot, such as `microphone.usbId`. It exits 0. With a
 *   problem, it prints each on standard error, one a line. Then it exits
 *   1. A test can read the file in with `require`, which runs
 *   nothing.
 *
 *   Its syntax is kept to what old versions of Node.js can read. So an
 *   old one can still say that it is too old. Ajv is read in only after
 *   that check.
 */

const fs = require("fs");
const path = require("path");

/** The oldest major version of Node.js that runs the check. */
const OLDEST_NODE = 24;

/** What a key the schema does not name is, in a settings file. */
const NOT_A_SETTING = "is not a setting these scripts read";

/** Ajv's options: strict, every problem, each with its schema and value. */
const AJV_OPTIONS = Object.freeze({
  strict: true,
  allErrors: true,
  verbose: true,
});

/**
 * The schema's path: `settings/schema.json`, beside the `lib/` folder.
 * @returns {string}
 */
function schemaPath() {
  return path.join(__dirname, "..", "settings", "schema.json");
}

/**
 * Why a version of Node.js cannot run the check.
 * @param {string} version  The version, as `process.versions.node` gives
 *   it.
 * @returns {string|null}  The reason, or null when the version can run
 *   the check.
 */
function nodeProblem(version) {
  const major = Number(String(version).split(".")[0]);
  if (major >= OLDEST_NODE) return null;
  return `Reading the settings file needs Node.js ${OLDEST_NODE} or later. This is Node.js ${version}.`;
}

/**
 * A value's place in the file, as names joined by dots.
 * @param {string} pointer  Ajv's JSON pointer to the value.
 * @returns {string}  The place, or the empty string for the whole file.
 */
function dotted(pointer) {
  return pointer
    .split("/")
    .slice(1)
    .map((name) => name.replace(/~1/g, "/").replace(/~0/g, "~"))
    .join(".");
}

/**
 * A key's place below another place.
 * @param {string} at  The place it is in, or the empty string.
 * @param {string} key  The key.
 * @returns {string}
 */
function under(at, key) {
  return at === "" ? key : `${at}.${key}`;
}

/**
 * One of Ajv's errors in words, and the place it is about.
 * @param {string} file  The settings file's path.
 * @param {object} error  One of Ajv's errors, verbose.
 * @returns {string[]}  The place, then the words.
 */
function refusal(file, error) {
  const at = dotted(error.instancePath);
  if (error.keyword === "additionalProperties") {
    const key = under(at, error.params.additionalProperty);
    return [key, `${file} → ${key} ${NOT_A_SETTING}`];
  }
  if (error.keyword === "required") {
    const key = under(at, error.params.missingProperty);
    return [key, `${file} → ${key} is missing`];
  }
  const place = at === "" ? file : `${file} → ${at}`;
  const what = error.parentSchema.description;
  return [at, `${place} must be ${what}; it is ${JSON.stringify(error.data)}`];
}

/**
 * Every problem Ajv found, one for each place at fault.
 * @param {string} file  The settings file's path, which each line starts
 *   with.
 * @param {object[]} errors  Ajv's errors, verbose.
 * @returns {string[]}
 */
function problemsFromErrors(file, errors) {
  const byPlace = new Map();
  for (const error of errors) {
    const [place, words] = refusal(file, error);
    if (!byPlace.has(place)) byPlace.set(place, words);
  }
  return Array.from(byPlace.values());
}

/**
 * The schema, compiled by Ajv into a function that checks a value.
 * @returns {Function}
 * @throws {Error} With the code MODULE_NOT_FOUND when Ajv is missing.
 */
function compiledSchema() {
  const Ajv2020 = require("ajv/dist/2020");
  const schema = JSON.parse(fs.readFileSync(schemaPath(), "utf8"));
  return new Ajv2020(AJV_OPTIONS).compile(schema);
}

/**
 * Reads and checks a settings file.
 * @param {string} file  The file's path.
 * @returns {{values: (object|null), problems: string[]}}  The settings,
 *   when the file has no problem. Otherwise null, and the problems.
 */
function readSettings(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    return {
      values: null,
      problems: [`${file} could not be read: ${error.message}`],
    };
  }
  let values;
  try {
    values = JSON.parse(text);
  } catch (error) {
    // Node.js quotes the text it could not read, line breaks and all.
    const words = error.message.replace(/\s+/g, " ").trim();
    return {
      values: null,
      problems: [`${file} could not be read as JSON: ${words}`],
    };
  }
  const check = compiledSchema();
  if (check(values)) return { values, problems: [] };
  return { values: null, problems: problemsFromErrors(file, check.errors) };
}

/**
 * The settings as lines "name=value", in the file's order. A name in a
 * group has a dot, such as `microphone.usbId`.
 * @param {object} values  The settings, checked against the schema.
 * @returns {string[]}
 */
function settingLines(values) {
  const lines = [];
  for (const name of Object.keys(values)) {
    const value = values[name];
    if (value !== null && typeof value === "object") {
      for (const inner of Object.keys(value)) {
        lines.push(`${name}.${inner}=${value[inner]}`);
      }
    } else {
      lines.push(`${name}=${value}`);
    }
  }
  return lines;
}

/**
 * The program. It checks the settings file that its one argument names.
 * It prints the settings, or the problems.
 * @param {string[]} args  The program's arguments.
 * @returns {number}  The exit status. It is 0 with the settings, 1 with
 *   a problem, and 2 for wrong arguments.
 */
function main(args) {
  const tooOld = nodeProblem(process.versions.node);
  if (tooOld !== null) {
    console.error(tooOld);
    return 1;
  }
  if (args.length !== 1) {
    console.error("Give the settings file's path, and nothing else.");
    return 2;
  }
  let result;
  try {
    result = readSettings(args[0]);
  } catch (error) {
    if (
      error &&
      error.code === "MODULE_NOT_FOUND" &&
      /'ajv\//.test(error.message)
    ) {
      console.error(
        "Reading the settings file needs the npm package ajv. Run npm ci in the project's folder.",
      );
      return 1;
    }
    throw error;
  }
  for (const problem of result.problems) console.error(problem);
  if (result.problems.length > 0) return 1;
  for (const line of settingLines(result.values)) console.log(line);
  return 0;
}

module.exports = {
  NOT_A_SETTING,
  OLDEST_NODE,
  main,
  nodeProblem,
  readSettings,
  schemaPath,
  settingLines,
};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
