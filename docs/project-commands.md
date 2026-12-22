# Local Hardware Diagnostic — Project Commands

Every command in this project, what it does, and what to type.

This file is a companion to the [README](../README.md). The README tells what each tool is for, and how it works. This file tells how to run each one.

---

## Table of Contents

- [Running a Script](#running-a-script)
- [Getting Help on Any Script](#getting-help-on-any-script)
- [fix-audio.sh](#fix-audiosh)
- [restore-usb-controller.sh](#restore-usb-controllersh)
- [collect-usb-ticket-files.sh](#collect-usb-ticket-filessh)
- [diagnose-fans.sh](#diagnose-fanssh)
- [create-yeti-boosted.sh](#create-yeti-boostedsh)
- [Lint and Test](#lint-and-test)
- [Command Notes](#command-notes)
  - [Exit Status](#exit-status)
  - [Where the Output Goes](#where-the-output-goes)
  - [Passwords and sudo](#passwords-and-sudo)
  - [Time Limits](#time-limits)
  - [The Settings File](#the-settings-file)
- [See Also](#see-also)

---

## Running a Script

Each tool is a Bash script in `bin/`. Run it with `bash` and its path, from any folder. None needs to be marked executable. Options go after the path:

```sh
bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --log-only
bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --check
bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh --seconds 60
```

Run each script as yourself, never with `sudo`. The one script that needs a password asks for it itself ([Passwords and sudo](#passwords-and-sudo)).

---

## Getting Help on Any Script

Four of the scripts print their help with `--help` or `-h`, and do nothing else:

```sh
bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --help
bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --help
bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh --help
bash ~/code/local-hardware-diagnostic/bin/create-yeti-boosted.sh --help
```

Each help is the script's opening comment. So the help and the script cannot drift apart.

These four also refuse a wrong option, before they change anything:

- `fix-audio.sh`, `diagnose-fans.sh` and `create-yeti-boosted.sh` refuse any option they do not know. They also refuse any argument that is not an option.
- `restore-usb-controller.sh` reads only its first argument, and refuses it when unknown.

Each refusal ends with exit status 2.

`collect-usb-ticket-files.sh` has no help, and reads no argument. So `--help` would run a full collection, which writes into the home folder. To read about it, open the script itself:

```sh
less ~/code/local-hardware-diagnostic/bin/collect-usb-ticket-files.sh
```

Its opening comment tells what it does, and what it reads.

In short: use `--help` on any script but the collect script.

---

## fix-audio.sh

The Yeti X microphone sometimes goes silent, while Settings still lists it. A restart of the audio services sometimes brings it back. `bin/fix-audio.sh` does that restart, then checks that the Yeti X is back. It needs no password. [Fix the Microphone](../README.md#fix-the-microphone) tells how it works.

| Option | What it does | Example |
| --- | --- | --- |
| None | Saves a log, then restarts the audio services. Then it checks the Yeti X. If the check passes, the Yeti X becomes the default microphone. Last, it lists the apps to reopen | `bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh` |
| `--yeti-boosted` | The same, but it checks Yeti-Boosted too. The Yeti X must feed it, and it must pick up sound. If so, Yeti-Boosted becomes the default microphone. Only a set-up with Yeti-Boosted needs this | `bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --yeti-boosted` |
| `--log-only` | Saves the log, and prints the check's finding. It restarts nothing, and changes no setting. It works with `--yeti-boosted` too | `bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --log-only` |
| `-h`, `--help` | Prints the help, and does nothing else | `bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --help` |

For two of the check's findings, it also prints a [USB report](../README.md#the-usb-report). Its logs go in `~/logs/audio/`, one file a run. The [settings file](#the-settings-file) can name another microphone in place of the Yeti X.

So run it with `--log-only` to see the finding without a restart.

---

## restore-usb-controller.sh

When the main USB controller stops, every device on the hub stops with it. A restart of the laptop brings USB back, but closes every window. `bin/restore-usb-controller.sh` resets the controller instead. It resets only a controller that the kernel log says has failed. [Restore the USB Controller](../README.md#restore-the-usb-controller) tells how it decides.

| Option | What it does | Example |
| --- | --- | --- |
| None | Reads the kernel log. If the controller has failed, it saves the controller's state, then resets it. After a `Host System Error`, it first asks for a typed `YES`. Then it waits up to 30 seconds for the devices, and lists them | `bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh` |
| `--check` | Says whether the controller has failed and can be reset, and lists its devices. It changes nothing | `bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --check` |
| `-h`, `--help` | Prints the help, and does nothing else | `bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --help` |

It asks for the password itself, once, at the reset. Before each reset, it saves the controller's state in `~/logs/usb-evidence/`. It resets the controller at `0000:00:14.0`, unless the [settings file](#the-settings-file) names another. One case stops it before the reset: a USB device reset stuck in the kernel. Then only a restart of the laptop helps.

This script is for the owner to run. Under the owner's working rules, Claude runs only `--check` and `--help`.

So run it with `--check` first, and do as it says.

---

## collect-usb-ticket-files.sh

A support ticket about the USB faults needs evidence from the laptop. The maker's support team needs the kernel's messages around each failure, and the laptop's details. `bin/collect-usb-ticket-files.sh` gathers them into one folder, then packs it into one archive. It changes nothing else, and needs no password. [Collect Files for a Support Ticket](../README.md#collect-files-for-a-support-ticket) lists the files.

| Option | What it does | Example |
| --- | --- | --- |
| None | Writes a folder into the home folder. Its name holds the laptop's maker, the date and the time. On the Oryx Pro, its name starts `system76-usb-ticket-`. Then it packs the folder into an archive beside it, ending in `.tar.xz` | `bash ~/code/local-hardware-diagnostic/bin/collect-usb-ticket-files.sh` |

It takes no options, and reads no argument: even `--help` runs a full collection.

It reads two optional files. The [settings file](#the-settings-file) can name the first day of the logs, as `logsSince`. Without it, the logs start 30 days back. `private/ticket-account.txt` holds the owner's account of the failures. [Configure](../README.md#configure) tells how to set them up.

It gives its commands no time limit. So when a USB device hangs, `lsusb -t` can hang the script. Ctrl+C stops it, and keeps the files written so far.

Before sending the archive, read its files: they carry the computer's name.

---

## diagnose-fans.sh

The laptop's fans speed up as the processor and graphics card heat up. Loud fans at light work mean something makes heat that the owner does not see. `bin/diagnose-fans.sh` watches the laptop, then ranks the likely causes, the largest first. It changes no setting, and needs no password. [Find Out Why the Fans Run](../README.md#find-out-why-the-fans-run) tells what it measures.

| Option | What it does | Example |
| --- | --- | --- |
| None | Watches for 20 seconds. Then it prints its report, and saves it in `~/logs/fans/` | `bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh` |
| `--seconds N` | Watches for N seconds, a whole number from 5 to 300. `--seconds=N` works too | `bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh --seconds 60` |
| `-h`, `--help` | Prints the help, and does nothing else | `bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh --help` |

Run it while the fans are loud, and leave the laptop as it was. Closing apps first would hide the cause.

Then try the first reason's advice, and run it again to compare.

---

## create-yeti-boosted.sh

Yeti-Boosted is a louder copy of the Yeti X, which apps can use instead. PipeWire makes Yeti-Boosted from a setting file, which a new computer lacks. `bin/create-yeti-boosted.sh` writes that file, if it is missing. It needs no password. [Set Up Yeti-Boosted](../README.md#set-up-yeti-boosted) tells how it works.

| Option | What it does | Example |
| --- | --- | --- |
| None | Finds the Yeti X among the microphones, then writes the setting file that names it. It changes nothing when Yeti-Boosted is defined already | `bash ~/code/local-hardware-diagnostic/bin/create-yeti-boosted.sh` |
| `--check` | Says what it would write, and writes nothing | `bash ~/code/local-hardware-diagnostic/bin/create-yeti-boosted.sh --check` |
| `-h`, `--help` | Prints the help, and does nothing else | `bash ~/code/local-hardware-diagnostic/bin/create-yeti-boosted.sh --help` |

Yeti-Boosted is optional: only `fix-audio.sh --yeti-boosted` needs it. Plug in the Yeti X before running the script, since the file names it. It writes `~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf`, and never replaces that file.

Then run `fix-audio.sh --yeti-boosted`, whose restart loads the new file.

---

## Lint and Test

The checks are the tests and the lint. The tests run each script against stand-in commands, never against the laptop itself. The checks need Node.js 24 or later, ShellCheck 0.8.0 or later, and Git. [Install the Checks' Tools](../README.md#install-the-checks-tools) tells how to get them. Run every command below from the project's folder.

`package.json` names each check, and npm runs it:

| Command | What it does | Example |
| --- | --- | --- |
| `ci` | Installs the npm packages, at the versions `package-lock.json` gives. They are the checks' tools, and Ajv for the settings file. Run it once, before the others | `npm ci` |
| `check` | The whole gate: the lint, then every test. Exit status 0 means all passed | `npm run check` |
| `test` | Runs every test, the shell lint among them. Two tests take 5 seconds each, on purpose | `npm test` |
| `lint` | Runs ShellCheck, Prettier's check and markdownlint, in that order | `npm run lint` |
| `lint:shell` | Runs ShellCheck alone, on every script | `npm run lint:shell` |
| `format:check` | Checks that the JavaScript and JSON are in Prettier's default format. That is the JavaScript in `tests/` and `lib/`, and the JSON in `settings/` | `npm run format:check` |
| `format` | Rewrites that JavaScript and JSON in Prettier's default format | `npm run format` |
| `lint:md` | Checks the README and the files in `docs/`, under the rules in `.markdownlint-cli2.jsonc` | `npm run lint:md` |

Node's test runner can also run a part of the tests:

| Command | What it does | Example |
| --- | --- | --- |
| `node --test` with one file | Runs the tests of one file | `node --test tests/diagnose-fans.test.js` |
| `node --test --test-name-pattern` | Runs only the tests whose names match | `node --test --test-name-pattern="opening comment" tests/*.test.js` |

Before a push, run `npm run check`.

GitHub runs `npm run check` too, on each pull request to `main` and each push to `main`. It runs it on Node.js 24 and 26, as the checks `Check (Node 24)` and `Check (Node 26)`. `.github/workflows/ci.yml` sets this up.

---

## Command Notes

Some details hold for several scripts at once. They are gathered here.

### Exit Status

Each script ends with an exit status that says how it went. The four that take options share these meanings:

| Status | Meaning |
| --- | --- |
| 0 | The script did its work, or had none to do. `--help` ends with 0 too |
| 1 | It could not finish, and says why |
| 2 | A wrong use, such as an unknown option, or a run with `sudo`. A settings file with a problem is a wrong use too |

`collect-usb-ticket-files.sh` ends with 0 once it has written the archive. It ends with 2 when the settings file has a problem. It ends with 1 when it cannot finish for another reason.

The README lists each script's own causes:

- [fix-audio.sh](../README.md#options-and-exit-status-of-fix-audiosh)
- [restore-usb-controller.sh](../README.md#options-and-exit-status-of-restore-usb-controllersh)
- [collect-usb-ticket-files.sh](../README.md#collect-files-for-a-support-ticket)
- [diagnose-fans.sh](../README.md#options-and-exit-status-of-diagnose-fanssh)
- [create-yeti-boosted.sh](../README.md#set-up-yeti-boosted)

### Where the Output Goes

Four scripts save records of what they find, so the evidence outlasts the run. Each record's name holds the run's date and time, in local time. `create-yeti-boosted.sh` writes a setting file instead.

| Script | What it writes | Where |
| --- | --- | --- |
| `fix-audio.sh` | One log a run | `~/logs/audio/` |
| `restore-usb-controller.sh` | The controller's state, before each reset | `~/logs/usb-evidence/` |
| `collect-usb-ticket-files.sh` | One folder and one archive a run | The home folder |
| `diagnose-fans.sh` | One report a run | `~/logs/fans/` |
| `create-yeti-boosted.sh` | One setting file, once | `~/.config/pipewire/pipewire.conf.d/` |

Read a file before sending it to anyone. Some carry the computer's name, and the setting file holds the Yeti X's serial number. [Where the Files Go](../README.md#where-the-files-go) tells which.

### Passwords and sudo

Only one script needs a password: `restore-usb-controller.sh`, for its reset. It asks for the password itself, through `sudo`, once.

Run every script as yourself, never with `sudo` in front. Four scripts refuse such a run, with exit status 2. `collect-usb-ticket-files.sh` does not check, so run it as yourself too.

### Time Limits

A USB device that does not answer can make a command wait forever. That can be the laptop's state when these scripts are needed. So most of them limit how long a command may run:

- `fix-audio.sh` and `diagnose-fans.sh` give each command they run on the system a time limit.
- `restore-usb-controller.sh` limits its reads of a device's ID and name to two seconds each.
- `create-yeti-boosted.sh` stops its question to the audio services after 5 seconds.
- `collect-usb-ticket-files.sh` sets no limit ([collect-usb-ticket-files.sh](#collect-usb-ticket-filessh)).

A command still running at its limit is stopped. [Time Limits](../README.md#time-limits) gives the limits of `fix-audio.sh`.

### The Settings File

The scripts hold the Oryx Pro's values by default. On another computer, a settings file gives that computer's values. It can also name the first day of the logs for a ticket. It is `~/.config/local-hardware-diagnostic/settings.json`, and it is optional. Four scripts read it:

| Script | Settings it reads |
| --- | --- |
| `restore-usb-controller.sh` | `usbController`, the address of the USB controller to reset |
| `fix-audio.sh` | `microphone`: its `name`, `usbId` and `sourcePrefix` |
| `create-yeti-boosted.sh` | `microphone`: its `name` and `sourcePrefix` |
| `collect-usb-ticket-files.sh` | `logsSince`, the first day of the logs, such as `2026-01-15` |

To start one, copy the example, then change its values. The example leaves out `logsSince`:

```sh
mkdir -p ~/.config/local-hardware-diagnostic
cp ~/code/local-hardware-diagnostic/settings/example.json ~/.config/local-hardware-diagnostic/settings.json
```

A settings file needs Node.js 24 or later, and `npm ci` in the project's folder. A file with a problem stops the script first, with exit status 2. [The Settings File](../README.md#the-settings-file) tells each setting's form.

---

## See Also

- [`README.md`](../README.md): what each tool is for, and how it works.
- [`README.md`, Disclaimer](../README.md#disclaimer): what the scripts can do to a computer.
- [`README.md`, Install](../README.md#install): the packages and tools to install first.
- [`README.md`, Configure](../README.md#configure): the settings file, and the private files the collect script reads.
- [`README.md`, Lint & Test](../README.md#lint--test): what the tests check.
- [`README.md`, How the Tests Keep Clear of the Laptop](../README.md#how-the-tests-keep-clear-of-the-laptop): the sandbox and the stand-ins.
