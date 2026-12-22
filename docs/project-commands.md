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
- [Lint and Test](#lint-and-test)
- [Command Notes](#command-notes)
  - [Exit Status](#exit-status)
  - [Where the Output Goes](#where-the-output-goes)
  - [Passwords and sudo](#passwords-and-sudo)
  - [Time Limits](#time-limits)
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

Three of the scripts print their help with `--help` or `-h`, and do nothing else:

```sh
bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --help
bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --help
bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh --help
```

Each help is the script's opening comment. So the help and the script cannot drift apart.

These three also refuse a wrong option, before they change anything:

- `fix-audio.sh` and `diagnose-fans.sh` refuse any option they do not know. They also refuse any argument that is not an option.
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
| None | Saves a log, then restarts the audio services. Then it checks Yeti-Boosted and the Yeti X. If the check passes, Yeti-Boosted becomes the default microphone. Last, it lists the apps to reopen | `bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh` |
| `--log-only` | Saves the log, and prints the check's finding. It restarts nothing, and changes no setting | `bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --log-only` |
| `-h`, `--help` | Prints the help, and does nothing else | `bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --help` |

For two of the check's findings, it also prints a [USB report](../README.md#the-usb-report). Its logs go in `~/logs/audio/`, one file a run.

So run it with `--log-only` to see the finding without a restart.

---

## restore-usb-controller.sh

When the main USB controller stops, every device on the hub stops with it. A restart of the laptop brings USB back, but closes every window. `bin/restore-usb-controller.sh` resets the controller instead. It resets only a controller that the kernel log says has failed. [Restore the USB Controller](../README.md#restore-the-usb-controller) tells how it decides.

| Option | What it does | Example |
| --- | --- | --- |
| None | Reads the kernel log. If the controller has failed, it saves the controller's state, then resets it. After a `Host System Error`, it first asks for a typed `YES`. Then it waits up to 30 seconds for the devices, and lists them | `bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh` |
| `--check` | Says whether the controller has failed and can be reset, and lists its devices. It changes nothing | `bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --check` |
| `-h`, `--help` | Prints the help, and does nothing else | `bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --help` |

It asks for the password itself, once, at the reset. Before each reset, it saves the controller's state in `~/logs/usb-evidence/`. One case stops it before the reset: a USB device reset stuck in the kernel. Then only a restart of the laptop helps.

This script is for the owner to run. Under the owner's working rules, Claude runs only `--check` and `--help`.

So run it with `--check` first, and do as it says.

---

## collect-usb-ticket-files.sh

A support ticket about the USB faults needs evidence from the laptop. System76 needs the kernel's messages around each failure, and the laptop's details. `bin/collect-usb-ticket-files.sh` gathers them into one folder, then packs it into one archive. It changes nothing else, and needs no password. [Collect Files for System76 Support](../README.md#collect-files-for-system76-support) lists the files.

| Option | What it does | Example |
| --- | --- | --- |
| None | Writes a folder named `system76-usb-ticket-`, then the date and time, into the home folder. Then it packs the folder into an archive beside it, ending in `.tar.xz` | `bash ~/code/local-hardware-diagnostic/bin/collect-usb-ticket-files.sh` |

It takes no options, and reads no argument: even `--help` runs a full collection.

It reads two of the owner's files, in `private/`. They hold its one setting, and the account of the failures. [Configure](../README.md#configure) tells how to set them up.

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

## Lint and Test

The tests run each script against stand-in commands, never against the laptop itself. They need Node.js 24 or later, and ShellCheck 0.8.0 or later. Run every command below from the project's folder.

| Command | What it does | Example |
| --- | --- | --- |
| `node --test` | Runs every test, the shell lint among them. Two tests take 5 seconds each, on purpose | `node --test tests/*.test.js` |
| `node --test` with one file | Runs the tests of one file | `node --test tests/diagnose-fans.test.js` |
| `node --test --test-name-pattern` | Runs only the tests whose names match | `node --test --test-name-pattern="opening comment" tests/*.test.js` |
| `shellcheck` | Runs the shell lint alone | `shellcheck bin/*.sh lib/*.sh tests/stand-ins/*.sh` |
| Prettier | Checks that the JavaScript in `tests/` is in Prettier's default format | `node "$lp_ranger/node_modules/prettier/bin/prettier.cjs" --check "tests/**/*.js"` |
| markdownlint | Checks the Markdown files, under LP Ranger's rules | `node "$lp_ranger/node_modules/markdownlint-cli2/markdownlint-cli2-bin.mjs" --config "$lp_ranger/.markdownlint-cli2.jsonc" README.md docs/project-commands.md` |

This project installs no tools. So the last two rows borrow LP Ranger's copies, another of the owner's projects. Set this first, in the same shell:

```sh
lp_ranger=~/code/lp-ranger-project/lp-ranger
```

Before a push, run the tests, Prettier and markdownlint.

---

## Command Notes

Some details hold for several scripts at once. They are gathered here.

### Exit Status

Each script ends with an exit status that says how it went. The three that take options share these meanings:

| Status | Meaning |
| --- | --- |
| 0 | The script did its work, or had none to do. `--help` ends with 0 too |
| 1 | It could not finish, and says why |
| 2 | A wrong use, such as an unknown option, or a run with `sudo` |

`collect-usb-ticket-files.sh` ends with 0 once it has written the archive. It ends with 1 when it cannot finish.

The README lists each script's own causes:

- [fix-audio.sh](../README.md#options-and-exit-status-of-fix-audiosh)
- [restore-usb-controller.sh](../README.md#options-and-exit-status-of-restore-usb-controllersh)
- [collect-usb-ticket-files.sh](../README.md#collect-files-for-system76-support)
- [diagnose-fans.sh](../README.md#options-and-exit-status-of-diagnose-fanssh)

### Where the Output Goes

Each script saves what it finds, so the evidence outlasts the run. Each name holds the run's date and time, in local time.

| Script | What it writes | Where |
| --- | --- | --- |
| `fix-audio.sh` | One log a run | `~/logs/audio/` |
| `restore-usb-controller.sh` | The controller's state, before each reset | `~/logs/usb-evidence/` |
| `collect-usb-ticket-files.sh` | One folder and one archive a run | The home folder |
| `diagnose-fans.sh` | One report a run | `~/logs/fans/` |

Read a file before sending it to anyone: some carry the computer's name. [Where the Files Go](../README.md#where-the-files-go) tells which.

### Passwords and sudo

Only one script needs a password: `restore-usb-controller.sh`, for its reset. It asks for the password itself, through `sudo`, once.

Run every script as yourself, never with `sudo` in front. Three scripts refuse such a run, with exit status 2. `collect-usb-ticket-files.sh` does not check, so run it as yourself too.

### Time Limits

A USB device that does not answer can make a command wait forever. That can be the laptop's state when these scripts are needed. So most of them limit how long a command may run:

- `fix-audio.sh` and `diagnose-fans.sh` give each command they run on the system a time limit.
- `restore-usb-controller.sh` limits its reads of a device's ID and name to two seconds each.
- `collect-usb-ticket-files.sh` sets no limit ([collect-usb-ticket-files.sh](#collect-usb-ticket-filessh)).

A command still running at its limit is stopped. [Time Limits](../README.md#time-limits) gives the limits of `fix-audio.sh`.

---

## See Also

- [`README.md`](../README.md): what each tool is for, and how it works.
- [`README.md`, Configure](../README.md#configure): the private files the collect script reads.
- [`README.md`, Lint & Test](../README.md#lint--test): what the tests check.
- [`README.md`, How the Tests Keep Clear of the Laptop](../README.md#how-the-tests-keep-clear-of-the-laptop): the sandbox and the stand-ins.
