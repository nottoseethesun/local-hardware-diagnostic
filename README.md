# Local Hardware Diagnostic

Shell scripts for one laptop's troubles: its main USB controller stops, its USB microphone goes silent, and its fans run loud at light work.

## Overview

This folder belongs to one laptop, a System76 Oryx Pro (model oryp12) running Pop!_OS 22.04. A USB hub connects the laptop's keyboard, trackpad, drawing tablet, webcam, speakers and microphone. Two faults come back on it:

- **The main USB controller stops.** The controller is the part of the laptop, at PCI address `0000:00:14.0`, through which the hub and every device on it reach the system. When it stops, those devices stop together, and they stay stopped until the controller is reset or the laptop restarts.
- **The microphone goes silent.** The microphone is a Blue Yeti X. It goes silent while Settings still lists it. USB errors are the likely cause.

The laptop's fans also run loud at times while it does nothing heavy that the owner knows of.

The scripts in [`bin/`](bin/) are for those moments, and for sending the evidence to System76, the laptop's maker:

| Script | When to run it | What it changes |
| --- | --- | --- |
| [`fix-audio.sh`](#fix-the-microphone) | The Yeti X has gone silent | It restarts the audio services, and makes Yeti-Boosted the default microphone when the Yeti X is back |
| [`restore-usb-controller.sh`](#restore-the-usb-controller) | Every device on the hub has stopped | It resets the main USB controller, with `sudo` |
| [`collect-usb-ticket-files.sh`](#collect-files-for-system76-support) | System76 support needs the logs | Nothing; it writes one folder and one archive |
| [`diagnose-fans.sh`](#find-out-why-the-fans-run) | The fans are loud at light work | Nothing; it writes one report |

The owner runs each script by hand, in a terminal. [`lib/`](lib/) holds the parts of `fix-audio.sh` and `diagnose-fans.sh` that are files of their own, which each script reads in when it runs. [`tests/`](tests/) holds tests that run the scripts against stand-in commands, so that no test restarts the audio services, resets the controller or reads the laptop's own sensors. What belongs to the one laptop and its owner, such as the account of each failure, is in a folder named `private/`, which git leaves out, so it reaches no remote such as GitHub ([Configure](#configure)).

## Table of Contents

- [Overview](#overview)
- [Prerequisites](#prerequisites)
- [Install](#install)
- [Usage](#usage)
  - [Fix the Microphone](#fix-the-microphone)
    - [What the Check Looks For](#what-the-check-looks-for)
    - [The USB Report](#the-usb-report)
    - [Options and Exit Status of fix-audio.sh](#options-and-exit-status-of-fix-audiosh)
    - [Time Limits](#time-limits)
  - [Restore the USB Controller](#restore-the-usb-controller)
    - [What the Reset Does](#what-the-reset-does)
    - [Options and Exit Status of restore-usb-controller.sh](#options-and-exit-status-of-restore-usb-controllersh)
  - [Collect Files for System76 Support](#collect-files-for-system76-support)
  - [Find Out Why the Fans Run](#find-out-why-the-fans-run)
    - [What the Report Says](#what-the-report-says)
    - [The Reasons and Their Order](#the-reasons-and-their-order)
    - [Options and Exit Status of diagnose-fans.sh](#options-and-exit-status-of-diagnose-fanssh)
- [Configure](#configure)
  - [Set Up the Private Folder](#set-up-the-private-folder)
  - [The First Day of the Logs](#the-first-day-of-the-logs)
  - [The Account of the Failures](#the-account-of-the-failures)
  - [The Records of the Investigation](#the-records-of-the-investigation)
  - [Check Before a Push](#check-before-a-push)
- [Where the Files Go](#where-the-files-go)
- [Lint & Test](#lint--test)
- [Development](#development)
  - [Layout](#layout)
  - [The Files of fix-audio.sh](#the-files-of-fix-audiosh)
  - [The Files of diagnose-fans.sh](#the-files-of-diagnose-fanssh)
  - [Conventions of the Scripts](#conventions-of-the-scripts)
  - [How the Tests Keep Clear of the Laptop](#how-the-tests-keep-clear-of-the-laptop)

---

## Prerequisites

The scripts are written for the one laptop. They name its hardware: the controller's PCI address, the Yeti X's USB ID (`046d:0aaf`), and the names the laptop's audio set-up gives its microphones. They are of use on another computer only where those match.

The scripts use these, all of which this laptop has:

- **Bash**, the shell the scripts are written in.
- **systemd**, the system manager of Pop!_OS. Its `journalctl` reads the system log, where the kernel and the audio services write their messages. Its `systemctl` restarts services. `udevadm` is the command of its device manager, which keeps a record of every device the system knows.
- **PipeWire**, the audio system of Pop!_OS, an outside project. Three of its services run for each user, and this README calls them the audio services: `pipewire` carries the sound, `wireplumber` decides which device connects to which, and `pipewire-pulse` serves the apps that speak the older PulseAudio protocol. PipeWire's `pw-link` lists the connections between audio devices, and WirePlumber's `wpctl` lists the devices.
- **PulseAudio's command-line tools** (the package `pulseaudio-utils`). `pactl` asks the audio services what they hold and sets the default microphone. `parec` records from a microphone.
- **`lsusb`** (the package `usbutils`) and **`lspci`** (`pciutils`), which list the USB devices and the laptop's internal devices.
- **`getopt`** (`util-linux`), which reads a script's options, **`timeout`** (GNU coreutils), which stops a command that runs past a number of seconds, and **`awk`**, which picks the facts out of the other commands' output.
- **`tar`** and **`xz`**, which pack a folder into one archive, and **`zgrep`** (the package `gzip`), which reads the package manager's logs. `collect-usb-ticket-files.sh` alone uses them.
- **`sudo`**, for `restore-usb-controller.sh` alone.
- **`system76-power`**, System76's power tool, which Pop!_OS installs on System76 laptops. `diagnose-fans.sh` asks it for the power profile and the graphics mode, and never sets either. Without it, that script reads the firmware's power profile and calls the graphics mode unknown.
- **`nvidia-smi`**, from NVIDIA's driver, which tells the NVIDIA card's power draw and the programs using it. `diagnose-fans.sh` alone uses it, and without it the report says that it could not ask the card.
- **`find`**, **`sort`**, **`tee`** and **`getconf`**, tools every Linux system has, which `diagnose-fans.sh` also uses.

`fix-audio.sh` also needs **Yeti-Boosted**, this laptop's own addition to its audio set-up. It is a PipeWire filter, defined in `~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf`, outside this folder. The filter listens to the Yeti X through a stream named `yeti_boosted_capture`, multiplies the sound by 8 (`"Gain 1" = 8.0` in that file), and offers the result as a microphone named Yeti-Boosted (`yeti_boosted`). Apps use that microphone, and it is the default one.

The tests need three more:

- **Node.js** 24 or later, the JavaScript runtime. The tests use its built-in test runner, `node --test`, and no package from npm.
- **ShellCheck** 0.8.0 or later, an outside lint tool for shell scripts (<https://www.shellcheck.net/>). Version 0.8.0 is the first that reads the setting `external-sources` from `.shellcheckrc`, this folder's file of settings for ShellCheck. Without ShellCheck, the tests skip the lint and say so.
- **Git**, the version-control tool, for the tests of `.gitignore`, the file in which git reads what to leave out. Without it, those tests are skipped and say so.

---

## Install

There is nothing to install or build. Each script runs from this folder with `bash` and the script's path, as [Usage](#usage) shows, so none needs to be marked executable.

---

## Usage

### Fix the Microphone

When the Yeti X goes silent, a restart of the audio services sometimes brings it back, and sometimes the cause is a USB fault that no such restart mends. `bin/fix-audio.sh`, this folder's script for that moment, saves a log of what the system looked like, restarts the audio services, and then checks whether the Yeti X is back, or says what is wrong.

```bash
bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh
```

It needs no password, and it refuses to run with `sudo`. In order, it:

1. Saves a log in `~/logs/audio/`, named for the local date and time at which it started. The log holds the kernel's and the audio services' messages from the last three hours, the USB devices, the audio devices and how they connect, the programs using audio, and the microphone levels.
2. Restarts the audio services with one command: `systemctl --user restart wireplumber pipewire pipewire-pulse`.
3. Waits for the microphones to come back, asking up to 15 times, one second apart, whether the audio services list both Yeti-Boosted and the Yeti X. Then it checks Yeti-Boosted, as [What the Check Looks For](#what-the-check-looks-for) describes. When the check passes, it makes Yeti-Boosted the default microphone. When it does not, it says what is wrong.
4. Lists the apps to close completely and open again. An app that was connected to the audio services before the restart has lost every microphone until then. The list leaves out the programs of the desktop and of the audio services, which find the audio services again by themselves, and it marks each app that had a microphone open. When the audio services gave no list before the restart, the script says so, and says to close and reopen each app that uses a microphone.

Steps 2 to 4 run whatever the check before the restart finds, so the script restarts the audio services even when Yeti-Boosted already works. [`--log-only`](#options-and-exit-status-of-fix-audiosh) runs the check without the restart.

The script reads two parts of itself in from the `lib/` folder beside the `bin/` folder it is in ([The Files of fix-audio.sh](#the-files-of-fix-audiosh)). So it runs from any folder and through a link to it, and a copy of its one file, put elsewhere without `lib/`, does not run.

#### What the Check Looks For

Yeti-Boosted keeps giving sound when the Yeti X is gone, because the audio services then connect it to another microphone, such as the webcam's. So sound from Yeti-Boosted does not show that the Yeti X works. The check asks three things instead: whether the Yeti X gives the audio services a microphone, whether that microphone is the one connected to Yeti-Boosted, and whether Yeti-Boosted picks up sound.

To measure sound, the script listens for 2 seconds to Yeti-Boosted and for 2 seconds to the Yeti X itself, once before the restart and once after it, or once in all with `--log-only`. Sound means at least one sample that is not zero, so the hiss of a quiet room counts. A microphone that is muted or cut off gives samples of zero, or no data at all. The script keeps the levels, as the loudest moment and the average in decibels, and nothing it hears.

The check ends in one of eight findings:

| What the check finds | What the script says | [USB report](#the-usb-report) |
| --- | --- | --- |
| The Yeti X feeds Yeti-Boosted, which picks up sound | The levels. After the restart, it then makes Yeti-Boosted the default microphone | No |
| The audio services do not answer | `The audio services do not answer.` | No |
| The audio services list no Yeti-Boosted | That Yeti-Boosted does not exist, and where its definition is | No |
| The Yeti X gives the audio services no microphone | That, and the microphone Yeti-Boosted is carrying in its place, if there is one | Yes |
| The Yeti X's microphone is listed, but another microphone, or none, is connected to Yeti-Boosted | Both microphones' names, and that this is a wrong connection inside the audio services | No |
| The Yeti X feeds Yeti-Boosted, which gives no sound and is muted in the sound settings | That, and the command that unmutes it | No |
| The Yeti X gives sound and feeds Yeti-Boosted, which gives none and is not muted | That Yeti-Boosted's volume may be at zero | No |
| The Yeti X feeds Yeti-Boosted, and neither gives sound | That, and that a Yeti X muted with its own button, its light red, is also silent | Yes |

Only the first finding, followed by Yeti-Boosted becoming the default microphone, ends a repair with exit status 0.

#### The USB Report

A USB fault can take the Yeti X's microphone away or leave it silent, and the kernel's messages show such a fault where the audio services' own messages do not. So for the two findings marked "Yes" above, the script reads the kernel's messages from the last three hours, with the device manager's list of USB devices, and prints a report. The report opens with one line, the first of these that applies:

1. `Likely USB fault: a USB controller has stopped working.` The kernel logged `Host System Error` or `HC died` about a controller and has not logged that controller's start, `new USB bus registered`, since. The report then says that `restore-usb-controller.sh` resets the main controller.
2. `Likely USB fault: the system does not list the Yeti X as a USB device, so it is unplugged or has dropped off USB.`
3. `Likely USB fault: the Yeti X is giving USB errors.` The kernel logged errors at the Yeti X's port.
4. `Likely USB fault: USB errors on a controller or on other devices.`
5. `The kernel logged no USB errors in the last three hours, so USB may not be the cause.`

Under that line the report names each controller that stopped, with the time and whether it has started again. Then it lists each kind of error with its count and the times of the first and the last: memory accesses by a USB controller that the system blocked (the kernel's `DMAR` lines), data transfers a controller lost track of, device resets, setup commands that failed, and hub ports that could not start a device. Last, it gives the count for each device, by name and port, in the order each first gave an error. Disconnects are listed and not counted as errors, since unplugging a device logs one too.

When the kernel log gives no answer within its [time limit](#time-limits), the script prints `The kernel log gave no answer, so this cannot say whether USB is the cause.` in place of the report. When the device manager gives no answer, the report says it cannot tell whether the system lists the Yeti X.

#### Options and Exit Status of fix-audio.sh

| Option | What it does |
| --- | --- |
| `--log-only` | Saves the log and prints what the check finds, with the USB report when it applies. It restarts nothing and changes no setting, and it prints `Nothing was restarted or changed.` |
| `-h`, `--help` | Prints the script's opening comment, which is its help, and does nothing else |

| Exit status | Meaning |
| --- | --- |
| 0 | After the restart, Yeti-Boosted picks up sound from the Yeti X and is the default microphone. Or `--log-only` or `--help` ran |
| 1 | The script's parts could not be read, the log could not be saved, the restart command failed or passed its time limit, the check after the restart did not pass, or Yeti-Boosted could not be made the default microphone |
| 2 | An unknown option, an argument that is not an option, or the script was run with `sudo` |

The script's parts could not be read when `fix-audio-check.sh` or `fix-audio-usb.sh` is missing from the `lib/` folder beside the script's `bin/` folder, or cannot be read there. The shell then names the file, and the script prints `fix-audio.sh could not read its other parts, which are in the lib/ folder beside its bin/ folder.` and `Nothing was saved, restarted or changed.`, all on standard error. The script reads its parts after its options, so `--help` prints the help without them, and a wrong use still ends with exit status 2.

The log could not be saved when its folder or file cannot be made, or when a log of the same name exists, which takes two runs started in the same second.

#### Time Limits

A USB device that does not answer can make a command that reads it wait without end, which is the state the laptop is in when this script is needed. So every command that reads the system log, the devices or the audio services runs under a time limit: 20 seconds for a read of the system log (`JOURNAL_LIMIT_SECONDS`), 5 seconds for any other (`QUERY_LIMIT_SECONDS`), and 120 seconds for the restart of the audio services (`RESTART_LIMIT_SECONDS`). A command still running at its limit is stopped, and its place in the log gets a line such as `(no answer within 5 seconds, so it was stopped: lsusb -t)`.

These limits, the three hours the messages reach back (`LOG_SINCE`), the 2 seconds of each listen (`LISTEN_SECONDS`) and the 15 checks for the microphones (`SETTLE_SECONDS`) are constants at the top of `bin/fix-audio.sh`. No option or setting changes them.

### Restore the USB Controller

When the main USB controller stops, every device on the hub stops with it, and unplugging or plugging in a device changes nothing. `bin/restore-usb-controller.sh`, this folder's script for that moment, resets the controller without a restart of the laptop, which keeps the open windows and the work in them.

```bash
# Says what the script would do, and changes nothing:
bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --check

# Resets the controller, if it has failed:
bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh
```

A reset of a working controller would cut off every device on it for a moment. So the script first reads the kernel's messages since the laptop last started, and goes by the kernel's last line about the controller:

| The kernel's last line about the controller | What the script does |
| --- | --- |
| `HC died`: the system gave up on the controller, and every device on it disconnected | Saves the controller's state, then resets the controller |
| `WARNING: Host System Error`: the controller stopped itself, and the system still lists its devices though none works | When the kernel has since logged a task stuck in a USB device reset, it says so and exits 1, because the controller reset would wait on that task and never finish, and a restart is then the way back. Otherwise it asks for a typed `YES`. With exactly `YES` it saves the state and resets the controller. With anything else it prints `Nothing changed.` |
| `xHCI Host Controller`: the controller started, and has not failed since | Lists the devices on the controller and leaves it alone |
| None of these | Says it cannot tell whether the controller failed, and exits 1 |

The typed `YES` is asked for only after a `Host System Error`. The kernel then still holds every device, so the reset has more to undo than after `HC died`, and a reset that hangs means a forced restart. Save the work in other windows before typing it. If the reset hangs for more than a minute, or USB stays down, restart the laptop.

Run the script as yourself, not with `sudo`. It asks for the password itself, once, at the reset.

#### What the Reset Does

The reset erases the controller's state, so the script first saves it in `~/logs/usb-evidence/`: the controller's PCI status, its driver and power state, and the devices the system still has on it. If the state cannot be saved, the script stops there and changes nothing.

The reset itself is two writes, which disconnect the controller from its driver and connect it again:

```bash
echo 0000:00:14.0 | sudo tee /sys/bus/pci/drivers/xhci_hcd/unbind
echo 0000:00:14.0 | sudo tee /sys/bus/pci/drivers/xhci_hcd/bind
```

If the first write fails, the script does not make the second.

After the second write, the system finds the controller's devices one after another over several seconds, and has found none at the moment the write returns. So the script prints `Waiting up to 30 seconds for the USB devices to come back.` and reads the list of devices once a second, from that moment on. It takes the list as complete when it has stayed the same for 3 seconds (`devices_quiet_seconds`), and waits no more than 30 seconds in all (`devices_wait_seconds`). When devices came back, it then waits up to 15 seconds for the device manager to finish with them (`udevadm settle --timeout=15`), so that the system has set them up.

The controller can fail again within seconds of a reset, while the script is still waiting. So after all the waiting the script reads the kernel log and the list of devices once more, and what it prints at the end comes from that reading alone. It prints the kernel's last line about the controller, and ends in one of five ways:

| What the last reading showed | What the script prints | Exit status |
| --- | --- | --- |
| The kernel's last line about the controller is `HC died` or `Host System Error`, or every device that came back is gone again | `The controller failed again after the reset, so USB is down. Run this again to reset it once more, or restart the laptop.` | 1 |
| Since the controller started, the kernel has logged a memory access by it that the laptop's memory protection blocked: a line that begins `DMAR:` and names the controller | `The controller failed again after the reset: the kernel log shows a memory access by it that was blocked. Its devices have stopped or soon will. Run this with --check in a minute. If it then says the controller can be restored, run this again. If not, restart the laptop.` | 1 |
| No device came back within 30 seconds | `No USB device came back within 30 seconds, so USB is still down. Restart the laptop.` | 1 |
| The list had stayed the same for 3 seconds | `USB devices connected to it now:` and the list | 0 |
| The list was still changing after 30 seconds | `USB devices connected to it after 30 seconds, with their list still changing:` and the list | 0 |

The laptop's own camera and Bluetooth radio are on this controller, so a controller that works always has devices. A list that is still empty after 30 seconds means USB is still down. A list that empties after devices came back means the controller has gone again, so the script stops waiting at that moment.

The controller stops working at a blocked memory access, and the kernel's line that says it failed can come some seconds later. Until that line the system still lists the devices, and the kernel's last line about the controller is still its start. So the script looks for the blocked access itself.

After a list the script prints `A device missing from this list may be slower to come back. Run this with --check to list them again.` A device that the system finds more than 3 seconds after the one before it is missing from a list that the script took as complete.

#### Options and Exit Status of restore-usb-controller.sh

| Option | What it does |
| --- | --- |
| `--check` | Says whether the controller has failed and can be reset, and lists its devices. It changes nothing |
| `-h`, `--help` | Prints the script's opening comment, which is its help, and does nothing else |

| Exit status | Meaning |
| --- | --- |
| 0 | The controller was reset, or it had not failed, or `YES` was not typed. Or `--check` found a controller that can be reset, or `--help` ran |
| 1 | The kernel log says nothing about the controller, a device reset is stuck in the kernel, the state could not be saved, one of the two writes failed, no device came back within 30 seconds of the reset, or the controller failed again after the reset |
| 2 | An unknown option, or the script was run with `sudo` |

This script is for the owner to run. Under the owner's [working rules](#the-records-of-the-investigation) for this folder, Claude never resets a USB controller.

### Collect Files for System76 Support

A support ticket about these faults needs the kernel's messages around each failure and the details of the laptop. `bin/collect-usb-ticket-files.sh`, this folder's script for gathering them, writes them into one folder and packs the folder into one archive to attach to the ticket. It changes nothing else and needs no password.

```bash
bash ~/code/local-hardware-diagnostic/bin/collect-usb-ticket-files.sh
```

It writes the folder `system76-usb-ticket-` followed by the local date and time, and an archive of the same name ending in `.tar.xz`, both in the home folder. The folder holds:

| File | What it holds |
| --- | --- |
| `README.txt` | When the files were collected and from which computer, then the owner's [account of the failures](#the-account-of-the-failures), then a list of these files |
| `key-lines.txt` | The kernel's lines for each failure of a USB controller, then every USB controller error, device reset, disconnect and sleep, in time order |
| `kernel-log.txt` | Every kernel message the system log still holds from the [first day of the logs](#the-first-day-of-the-logs) on, across restarts |
| `power-and-sleep.txt` | Lid, power button, sleep and restart events from that day on |
| `restarts.txt` | When each of the laptop's last 30 starts began and ended |
| `system.txt` | The model, firmware, operating system, kernel, sleep settings and graphics mode |
| `usb-devices.txt` | The USB devices and hubs connected when the script ran |
| `pci-devices.txt` | The laptop's internal devices and the driver each uses |
| `package-history.txt` | The last 100 installs and upgrades of the kernel, firmware and drivers |

The script reads two files from `private/`: its settings file, for the first day of the logs, and the account. It runs without either, as [Configure](#configure) describes.

Four things to know before sending the archive:

- The account in `README.txt` is the text of `private/ticket-account.txt` as it stood when the script ran. A failure that the account does not tell is in `key-lines.txt` and `kernel-log.txt`, and not in `README.txt`.
- `key-lines.txt` does not pick out the kernel's `DMAR` lines, which report a memory access the system blocked. They are in `kernel-log.txt`.
- The files carry the computer's name: `README.txt` and `system.txt` state it, and every line of the kernel log has it. The script asks the system for the name as it runs, so no file that git tracks holds it.
- The script takes no options, and gives its commands no time limit. `lsusb -t` waits for as long as a USB device does not answer, and the script waits with it. Ctrl+C stops the script, and leaves the folder with the files written so far.

The script exits with status 1 when it cannot find the folder it is in, when its settings file is wrong, or when it cannot create the folder or the archive. It exits with 0 otherwise.

### Find Out Why the Fans Run

The laptop sets the speed of its two fans from two temperatures, which its sensors call `CPU temp` and `GPU temp`. When the fans are loud at light work, something is making heat that the owner does not see: an app busy in the background, a power setting that lets the processor reach its top speed, the NVIDIA graphics card drawing the desktop, or heat that cannot get out. `bin/diagnose-fans.sh` watches the laptop for 20 seconds, measures each of those, and says which it found, the largest first. It changes no setting, stops no program and needs no password.

```bash
bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh
```

Run it while the fans are loud, and leave the laptop as it was when they got loud: closing apps first hides the cause. It prints its report when the watch ends, and saves the same text in `~/logs/fans/`.

It asks the system's tools only questions that change nothing: `system76-power profile` and `system76-power graphics`, with no setting after them; `nvidia-smi`, for the NVIDIA card's state and the programs using it; and `journalctl`, for the last 10 minutes of the system log. It asks them after the watch, so that their own work is not measured. When the NVIDIA card is asleep, the script does not run `nvidia-smi`, since asking the card would wake it.

#### What the Report Says

The report gives what the script measured, in sections, and then the reasons, under the heading `WHY THE FANS ARE RUNNING`. A speed or a temperature that changed during the watch is given as its lowest, average and highest. The processor's use is given in threads kept busy on average: 1.00 is one of its threads working the whole time.

| Section | What it gives |
| --- | --- |
| `FANS` | Each fan's speed and its share of full speed, and the two temperatures the laptop sets the fans from |
| `PROCESSOR` | How busy it was, and with what kind of work; its speed and its top speed; its temperature, and the temperature from which heat slows it; how long heat slowed it, during the watch and since the laptop started; the power profile, turbo, and the processor's own energy setting |
| `BUSIEST APPS AND SERVICES` | Up to 8 apps and services, by the threads each kept busy, with up to 3 of the programs in each |
| `GRAPHICS` | The graphics mode; the NVIDIA card's power draw, use, performance state, clock and temperature, and the programs using it; each screen connected, and the graphics that drives it |
| `POWER AND LID` | The charger, the laptop's battery and the lid |
| `OTHER WARM PARTS` | Each other part that reached 60°C, hottest first, such as the memory, a disk or the network chip, with its own high and critical marks when it gives them |
| `DISKS` | Each disk that read or wrote 0.1 MB a second or more |
| `SYSTEM LOG` | The lines the system log took in the last 10 minutes, and the 3 programs that wrote the most |
| `NOTES` | Each command that gave no answer within its time limit, and was stopped |

The script finds an app by its control group, the system's unit for an app or a service, and adds up the work of every program in it. It names a Flatpak app by its ID, such as `org.gnome.Shell`, and some groups in words: `terminal tab` for what runs in a terminal's tab, `login session` for the programs of the login, such as `Xorg`, and `kernel threads` for the kernel's own work.

The report names apps and programs, and never the commands that started them, the files they use or a line of the system log. It names each screen by its connector, such as `HDMI-A-1`, and the NVIDIA card by its model.

#### The Reasons and Their Order

Each reason the script finds gets a score, and the report lists the reasons from the largest score down. A score grows with the heat its cause makes, so the cause likeliest to drive the fans comes first. Each reason ends with what could help. The script only suggests: a change of the power profile or of the graphics mode is the owner's to make.

| Reason | It counts when | Its score |
| --- | --- | --- |
| The processor ran hot | Its highest temperature came within 2°C of the temperature from which heat slows it, or heat slowed it during the watch | 40, and 1 more for each percent of the watch that heat slowed it |
| The NVIDIA card | It was awake and drew 10 W or more, or a program computed on it | 1.5 for each watt, and 50 more when a program computed on it |
| The processor was busy | One thread or more was busy on average, or one app kept half a thread busy | 12 for each busy thread |
| Heat since the start | Heat slowed the processor for 5% or more of the time since the laptop started | 10, and 1 more for each 2% |
| Other hot parts | A part other than the processor reached 70°C | 8 |
| Charging | The battery was charging | 7 |
| The lid | The lid was closed | 6 |
| Busy disks | The disks wrote 20 MB a second or more, together | 5 |
| A flood in the system log | One program wrote 1,000 lines or more in the last 10 minutes | 3 |

When no reason counts, the report says that nothing it measured stands out, and to run it again while the fans are loud.

The advice for a hot processor depends on the power profile. In the Balanced or the Performance profile, it suggests the Battery profile for ten minutes, as a test: that profile caps the processor at half speed with no turbo. It gives the command that switches back. In the Battery profile, it says that the profile already holds the processor back.

#### Options and Exit Status of diagnose-fans.sh

| Option | What it does |
| --- | --- |
| `--seconds N` | Watches for N seconds, from 5 to 300, in place of 20 |
| `-h`, `--help` | Prints the help, which is the script's opening comment |

| Exit status | When |
| --- | --- |
| 0 | It printed and saved its report, or `--help` ran |
| 1 | Its parts in `lib/` could not be read, a report of the same name already exists, or the processor's time could not be measured from `/proc/stat` and `/proc/uptime` |
| 2 | An unknown option, a number of seconds outside 5 to 300, an argument that is not an option, or the script was run with `sudo` |

Each command that asks the system something has a time limit: 15 seconds for each question to `nvidia-smi`, 20 for the system log, and 5 for the others. A command that does not answer within its limit is stopped, the report says so under `NOTES`, and the script goes on without what the command would have told. When `system76-power` is stopped or not installed, the script reads the power profile from the firmware instead.

---

## Configure

Nothing that git tracks in this folder names the owner or the computer, or tells when the laptop failed. What belongs to the one laptop and its owner is in `private/`. `.gitignore`, the file in which git reads what to leave out, lists that folder, so git neither tracks its files nor sends them to a remote such as GitHub. `private.example/` is tracked, and holds an example of each private file that a script reads.

| In `private/` | What it holds | Read by |
| --- | --- | --- |
| `collect-usb-ticket-files.conf` | One setting, [`LOGS_SINCE`](#the-first-day-of-the-logs) | `collect-usb-ticket-files.sh` |
| `ticket-account.txt` | The owner's [account of the failures](#the-account-of-the-failures), for System76 | `collect-usb-ticket-files.sh` |
| `documentation/` | The [records of the investigation](#the-records-of-the-investigation) | No script |

`fix-audio.sh`, `restore-usb-controller.sh` and `diagnose-fans.sh` read nothing from `private/` and have no settings.

### Set Up the Private Folder

A copy of this folder that comes from a remote has no `private/`. To make one, copy the examples and edit the copies:

```bash
cd ~/code/local-hardware-diagnostic
cp -r private.example private
```

`collect-usb-ticket-files.sh` looks for `private/` beside the `bin/` folder it is in, wherever it is run from. Without the folder, or without either of its two files, the script still runs, and it prints a line for each of the two that it does not find.

### The First Day of the Logs

The system log can reach back for weeks, and a ticket needs the stretch that holds the failures, with some normal running before them to compare against. `LOGS_SINCE`, the one setting of `collect-usb-ticket-files.sh`, names the first day of that stretch. It goes in `private/collect-usb-ticket-files.conf`, on a line of its own:

```ini
LOGS_SINCE=2026-01-15
```

The day is written as the year, the month and the day. The script collects the kernel's messages, and the lid, power-button and sleep events, from 00:00:00 on that day in the laptop's local time. In the file, a line that begins with `#` is a comment, and blank lines are skipped. When the file gives `LOGS_SINCE` more than once, the last one counts.

| The settings file | What the script does |
| --- | --- |
| Gives `LOGS_SINCE` as a day the calendar has | Collects from that day on |
| Does not exist, or gives no `LOGS_SINCE` | Collects from 30 days before the day it runs, and prints `No LOGS_SINCE setting was found in`, the file's path and the day the logs start. The 30 is `DEFAULT_DAYS_OF_LOGS`, a constant at the top of the script |
| Gives a `LOGS_SINCE` that is not such a day, such as `2026-02-31`, `tomorrow` or nothing | Prints what the file gives, on standard error, and exits with status 1. It has then read no log and written no file |
| Has a line that is not a comment, blank or `LOGS_SINCE=` | The same, with the line and its number |

### The Account of the Failures

The logs do not say what the owner saw, what has been tried or what is usually plugged in, and a support engineer reads `README.txt` first. `private/ticket-account.txt` is the owner's account of those things, as plain text. The script copies it into `README.txt` word for word, between the opening lines and the list of files, so the file holds the account and nothing else: no comments and no settings. Bring it up to date after a failure, before running the script.

The example has four headings: `WHAT HAPPENS`, `WHEN IT HAPPENED`, `WHAT HAS BEEN TRIED` and `USUALLY CONNECTED`. Whenever the script copies an account in, `usb-devices.txt` says that `README.txt` lists what is usually connected, so keep the last of the four.

When the file does not exist, is empty or cannot be read, `README.txt` says `None was given with these files.` under the heading `THE ACCOUNT OF THE FAILURES`, `usb-devices.txt` leaves that sentence out, and the script prints `No account of the failures could be read from` and the file's path.

### The Records of the Investigation

`private/documentation/` holds the owner's dated records: hand-offs, which say what is known and what to do next, and reports of what was found. Each says how things stood on its date, so a later one corrects an earlier one. They name the computer and the owner's user name and give the time of each failure, which is why they are private. No script reads them.

One of them, `oryx-pro-usb-handoff.md`, holds the owner's working rules for any work in this folder, in its section "Working rules".

### Check Before a Push

In a git repository of this folder, two commands show that the private files stay on the laptop:

```bash
git check-ignore -v private/ticket-account.txt   # prints the line of .gitignore that leaves it out
git ls-files private                             # prints nothing: git tracks no file in private/
```

`tests/gitignore.test.js` asks git the first of these about each kind of private file, and checks that git does track `private.example/`.

---

## Where the Files Go

| Script | What it writes | Where |
| --- | --- | --- |
| `fix-audio.sh` | One log a run | `~/logs/audio/`, as the date, the time and `-fix-audio.txt`, such as `2026-03-14-130544-fix-audio.txt` |
| `restore-usb-controller.sh` | The controller's state, before each reset | `~/logs/usb-evidence/`, as the date, the time and `-state-before-controller-reset.txt`, such as `2026-03-14-1305-state-before-controller-reset.txt` |
| `collect-usb-ticket-files.sh` | One folder and one archive a run | The home folder, as `system76-usb-ticket-` and the date and time, such as `system76-usb-ticket-2026-03-14-1305` |
| `diagnose-fans.sh` | One report a run | `~/logs/fans/`, as the date, the time and `-diagnose-fans.txt`, such as `2026-03-14-130544-diagnose-fans.txt` |

The dates and times in these names are the laptop's local time. Inside the files, each line from the system log carries its own time, with its offset from UTC.

The files of the first three scripts hold lines from the system log, which carry the computer's name, and a log from `fix-audio.sh` names the apps that were using audio. A report from `diagnose-fans.sh` holds no line of the system log, and names the apps and programs that were busy. Read a file before sending it to anyone.

---

## Lint & Test

No test restarts the audio services, asks for `sudo`, resets the controller or reads the laptop's sensors: each runs a script against stand-in commands, as [How the Tests Keep Clear of the Laptop](#how-the-tests-keep-clear-of-the-laptop) describes. Run them from this folder:

```bash
node --test tests/*.test.js                          # every test, with the shell lint among them
shellcheck bin/*.sh lib/*.sh tests/stand-ins/*.sh    # the shell lint alone
```

The tests check each script's exit status, what it prints, the commands it would have run and the files it saves. `tests/shell-lint.test.js` checks that every `.sh` file in `bin/`, `lib/` and `tests/stand-ins/` parses (`bash -n`) and passes ShellCheck with no finding. ShellCheck reads its settings from `.shellcheckrc`, which has it follow `bin/fix-audio.sh` and `bin/diagnose-fans.sh` into the parts they read in. `tests/file-length.test.js` checks that no `.sh` or `.js` file under `bin/`, `lib/` or `tests/` has more than 500 lines of code ([Conventions of the Scripts](#conventions-of-the-scripts)). `tests/gitignore.test.js` checks that git leaves the private files out. Two tests take 5 seconds each, as each waits for a script to stop, at its 5-second limit, a stand-in that gives no answer for 60 seconds: `fix-audio.sh` stops `lsusb -t`, and `diagnose-fans.sh` stops `system76-power profile`.

The JavaScript in `tests/` is in the default format of Prettier, an outside code formatter (<https://prettier.io/>), and this README passes markdownlint, an outside lint tool for Markdown (<https://github.com/DavidAnson/markdownlint>), under LP Ranger's rules. This folder installs no tools, so both checks need the tools from elsewhere, such as the copies that LP Ranger, another of the owner's projects, installs:

```bash
lp_ranger=~/code/lp-ranger-project/lp-ranger
node "$lp_ranger/node_modules/prettier/bin/prettier.cjs" --check "tests/**/*.js"
node "$lp_ranger/node_modules/markdownlint-cli2/markdownlint-cli2-bin.mjs" --config "$lp_ranger/.markdownlint-cli2.jsonc" README.md
```

---

## Development

### Layout

```text
local-hardware-diagnostic/
├── .gitignore                           # Leaves private/ out of git
├── .shellcheckrc                        # ShellCheck's settings: follow a script into its parts
├── README.md
├── bin/
│   ├── collect-usb-ticket-files.sh      # Gathers logs and details for a System76 ticket
│   ├── diagnose-fans.sh                 # Says why the fans are running
│   ├── fix-audio.sh                     # Restarts the audio services and checks the Yeti X
│   └── restore-usb-controller.sh        # Resets the main USB controller
├── lib/                                 # The parts of two scripts that are files of their own
│   ├── diagnose-fans-explain.sh         # The report, its reasons and their wording
│   ├── diagnose-fans-read.sh            # Power, graphics, screens, lid and the system log
│   ├── diagnose-fans-sample.sh          # The sensors, and the counts of the processor's work
│   ├── fix-audio-check.sh               # The check of Yeti-Boosted and its wording
│   └── fix-audio-usb.sh                 # The list of USB devices and the USB report
├── private/                             # The one laptop's own files, which git leaves out
│   ├── collect-usb-ticket-files.conf    # The setting LOGS_SINCE
│   ├── ticket-account.txt               # The owner's account of the failures
│   └── documentation/                   # Dated records of the investigation
├── private.example/                     # An example of each private file a script reads
│   ├── collect-usb-ticket-files.conf
│   └── ticket-account.txt
└── tests/
    ├── collect-usb-ticket-files.test.js # collect-usb-ticket-files.sh: its settings and the account
    ├── diagnose-fans.test.js            # diagnose-fans.sh: options, its parts, what it asks, the report
    ├── diagnose-fans-reasons.test.js    # diagnose-fans.sh: what it measured, and its reasons
    ├── file-length.test.js              # That no file has more than 500 lines of code
    ├── fix-audio.test.js                # fix-audio.sh: options, its parts, the repair, the log
    ├── fix-audio-usb-report.test.js     # fix-audio.sh: what it says about USB
    ├── gitignore.test.js                # That git leaves the private files out
    ├── restore-usb-controller.test.js   # restore-usb-controller.sh: when it resets, and when not
    ├── restore-usb-controller-wait.test.js # restore-usb-controller.sh: after the reset
    ├── shell-lint.test.js               # bash -n and ShellCheck on every script
    ├── fixtures/                        # Made-up output of pactl and udevadm
    ├── helpers/
    │   ├── audio-scene.js               # Runs fix-audio.sh against a made-up audio state
    │   ├── fan-laptop.js                # Writes a made-up laptop's /proc and /sys files
    │   ├── fan-scene.js                 # Runs diagnose-fans.sh against a made-up laptop
    │   ├── sandbox.js                   # The folder a script is run in
    │   └── usb-scene.js                 # Runs restore-usb-controller.sh against made-up devices
    └── stand-ins/
        └── commands.sh                  # Plays every command a test keeps from the laptop
```

### The Files of fix-audio.sh

`fix-audio.sh` is in three files, so that each has no more than 500 lines of code ([Conventions of the Scripts](#conventions-of-the-scripts)): the script in `bin/`, and two parts in `lib/` that it reads in when it runs.

| File | What it holds |
| --- | --- |
| `bin/fix-audio.sh` | The help, every constant, the time limits, the log, and the run itself: the restart, what the script says when the check does not pass, the choice of the default microphone, the list of apps to reopen, and `main` |
| `lib/fix-audio-check.sh` | The check of Yeti-Boosted: listening to a microphone, finding what feeds Yeti-Boosted, the one word for what the check finds, and the sentences that explain it |
| `lib/fix-audio-usb.sh` | The list of USB devices, and the [USB report](#the-usb-report) made from the kernel's messages |

`main` reads the options, refuses a wrong use, and only then reads the parts in with `source`, through the function `load_parts`. That function finds `lib/` beside the `bin/` folder the script's file is in, following a link to that file with `readlink -f`, so the working folder and the path the script was run by make no difference. When a part cannot be read, `main` ends with exit status 1 before anything is saved or restarted.

A part only declares functions. It runs no command when it is read in, and it declares no constant: every constant is at the top of `bin/fix-audio.sh`. A part's functions use those constants and that script's function `bounded`, so they work only once that script has read them in.

`.shellcheckrc` holds two settings for ShellCheck. `external-sources=true` lets it open a file that a script reads in with `source`, and `source-path=SCRIPTDIR` has it look for that file from the folder of the script it is checking. A comment above each `source` line in `load_parts` gives the part's path from `bin/`. With these, ShellCheck counts a constant that `bin/fix-audio.sh` declares and only a part uses, such as `YETI_USB_ID`, as used.

### The Files of diagnose-fans.sh

`diagnose-fans.sh` is in four files, for the same reason: the script in `bin/`, and three parts in `lib/` that it reads in when it runs, through its own `load_parts`, as `fix-audio.sh` does.

| File | What it holds |
| --- | --- |
| `bin/diagnose-fans.sh` | The help, every constant, the time limits, the report's file, the watch itself, and `main` |
| `lib/diagnose-fans-sample.sh` | Finding the sensors and reading them; the counts of the processor's time, of each control group and process, of the disks, and of the time heat slowed the processor; and what those counts come to over the watch |
| `lib/diagnose-fans-read.sh` | What the script reads once, after the watch: the power profile and the processor's settings, the graphics mode and the NVIDIA card, the screens, the charger, the battery, the lid and the system log |
| `lib/diagnose-fans-explain.sh` | The report: the sections of what was measured, and the reasons, with their scores and what could help |

The parts hand on what they find as lines of text, one fact a line: a kind, such as `fan` or `gpu`, then its values, separated by tabs. The functions in `lib/diagnose-fans-explain.sh` read only those lines and never the system, so the report's wording can change without a change to what is measured.

As with `fix-audio.sh`, a part only declares functions, and uses the constants and the function `bounded` of `bin/diagnose-fans.sh`. The paths at which the script reads the system's files are in two variables of that file, `PROC_ROOT` and `SYS_ROOT`, rather than constants, so that a test can point them at a made-up laptop ([How the Tests Keep Clear of the Laptop](#how-the-tests-keep-clear-of-the-laptop)).

### Conventions of the Scripts

`fix-audio.sh`, `restore-usb-controller.sh` and `diagnose-fans.sh` share these, and a new script follows them:

- **The opening comment is the help.** `--help` and `-h` print it, so the help and the comment cannot differ. It leads with what the script is for, then when to use it, what it does, how to run it, its options and its exit codes.
- **Exit status 0, 1 or 2.** 0 when the script did its work or had none to do, 1 when it could not, and 2 for a wrong use: an unknown option, or a run with `sudo`. Messages about a wrong use go to standard error.
- **A command that reads a USB device has a time limit**, because a USB device that does not answer makes such a command wait. `diagnose-fans.sh` gives one to every command that asks the system something, for the same reason.
- **Records go under `~/logs/`**, in a folder for their kind, in files named for the date and time.
- **`main` runs only when the script is run.** Read in with `source`, the file runs no command. A test checks this for `fix-audio.sh`, for `diagnose-fans.sh`, and for each of their parts in `lib/`.
- **Each script passes ShellCheck with no finding, and has tests** that run it against stand-in commands.
- **No file has more than 500 lines of code**, which are the lines that are neither blank nor wholly a comment. This is LP Ranger's limit, and it holds for every `.sh` and `.js` file under `bin/`, `lib/` and `tests/`. A script that would pass it keeps its `main` in `bin/` and moves a set of its functions into a file in `lib/`, named for the script, as [The Files of fix-audio.sh](#the-files-of-fix-audiosh) describes. Code is never packed into fewer lines to fit. `tests/file-length.test.js` checks the limit.

`collect-usb-ticket-files.sh` differs: it takes no options, gives its commands no time limit and writes to the home folder. It runs when it is read in, having no `main`. Its tests cover how it reads its settings and the account, and not what it picks out of the logs.

The form of the tests and of this README follows LP Ranger's conventions (`CLAUDE.md` and `docs/claude/` in that project): tests on Node's test runner with a JSDoc header to each file, a README that leads each topic with its context and describes the scripts as they are.

### How the Tests Keep Clear of the Laptop

The scripts restart the owner's audio services and reset a USB controller, so a test must never run their commands for real. Nor could a test check numbers read from the laptop's own sensors, which change from one second to the next. Each test runs a script in a sandbox, made by `tests/helpers/sandbox.js`: a folder in the system's temp directory, named `local-hardware-diagnostic-test-` with the test's purpose and a random ending, which holds three folders.

- **`stub/`** holds a launcher for each command the test stands in for, such as `systemctl`, `sudo` and `pactl`. Each launcher runs `tests/stand-ins/commands.sh`, which plays the command. It appends the command's name and arguments to one file, so that a test can say what the script would have run, and it answers from fixtures, files that hold made-up output. The stand-in for `sudo` records what it was given to write, and writes nothing.
- **`real/`** holds links to the system tools that the script and the stand-ins need, and that read and write only the files they are given, such as `awk`, `mkdir` and `timeout`. They are taken from `/usr/bin`, `/bin`, `/usr/sbin` and `/sbin`, never from the developer's own `PATH`. The sandbox refuses to link a command that can change the laptop or that reads its devices, audio services, system log, power settings or NVIDIA card, such as `sudo`, `systemctl`, `pactl`, `journalctl` and `nvidia-smi`.
- **`home/`** is what the script sees as the home folder, so its logs land there and never in the owner's `~/logs/`.

The script runs with a `PATH` of `stub/` and `real/` and nothing else. A command that is in neither is not found, and the script fails where the test can see it. In every sandbox the clock reads 2026-03-14 13:05:44 UTC, a made-up moment, so the names of the files a script saves are the same in each run. Every sandbox is removed when the test process exits.

The tests of `fix-audio.sh` describe the audio services twice, as two scenes: one for before the restart and one for after it (`tests/helpers/audio-scene.js`). The stand-in for `systemctl` moves a run from the first scene to the second only when it is given exactly the restart command of step 2. Every run that helper makes fails its test if the script ran `sudo`.

`fix-audio.sh` looks for `lib/` beside its own `bin/` folder. Its tests run the script where it is, so it reads its real parts, which only declare functions. One test runs it by a bare file name, through a link in the sandbox's folder, and two run a copy of its one file, in a `bin/` folder inside the sandbox with no `lib/` beside it.

`collect-usb-ticket-files.sh` looks for `private/` beside its own `bin/` folder. So its tests run a copy of the script, in a `project/bin/` folder inside the sandbox, with a made-up `project/private/` beside it, and the owner's own `private/` is never read.

`restore-usb-controller.sh` reads the list of USB devices from the system's own files, at paths it keeps in two variables, `device` and `usb_devices`. A test cannot have the laptop's own devices come and go, so each test whose run reaches that list gives the script a made-up one (`tests/helpers/usb-scene.js`). A small script in the sandbox reads `restore-usb-controller.sh` in with `source`, points the two variables at made-up folders in the sandbox, and calls its `main`, as the script's own last lines do. After the stand-in for `sudo` is asked for the second write of the reset, the stand-in for `sleep`, which returns at once, counts the seconds it is asked to sleep and changes the made-up list at the seconds the test names. So the tests check the wait for the devices without waiting a real second. The kernel log grows in the same way: the stand-in for `sudo` adds the line of the controller's start to it at the second write, a test can name more lines for any second after that, and it can have the wait for the device manager take some seconds. So the tests also check a controller that fails again while the script is still waiting. The other tests of that script run its file itself, and none of them reaches the list.

`diagnose-fans.sh` reads the laptop's processes, counters and sensors from the system's own files under `/proc` and `/sys`, at paths it keeps in two variables, `PROC_ROOT` and `SYS_ROOT`. Each test whose run reaches them gives the script a made-up laptop, from a scene (`tests/helpers/fan-scene.js`): two copies of those files, written by `tests/helpers/fan-laptop.js`, one for the start of the watch and one for its end, with a link that points at the first. A small script in the sandbox reads `diagnose-fans.sh` in with `source`, points the two variables through the link, and calls its `main`. The stand-in for `sleep` returns at once and points the link at the copy for the end, so a watch of 20 seconds takes no real second. The scene's numbers are chosen so that each figure in the report can be worked out by hand, and the tests compare the report's sections line by line. The stand-ins for `system76-power`, `nvidia-smi` and `journalctl` answer from the scene; the one for `system76-power` answers only `profile` and `graphics`, and refuses anything else. The scene names a computer and a file in its system log, a terminal tab's ID in a control group, and a device's serial number in a sensor's name, all made up, and a test checks that none of them reaches the report.

One thing still comes from the laptop, read-only. `collect-usb-ticket-files.sh` reads the model, the operating system and the kernel's options from the system's own files into `system.txt`, which no test checks and which is removed with the sandbox.
