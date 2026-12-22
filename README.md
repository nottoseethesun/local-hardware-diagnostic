# Local Hardware Diagnostic

## Overview

This is a set of tools for diagnosing hardware issues on Intel-based Ubuntu laptops. Each tool is a shell script that the owner runs by hand, in a terminal. Each prints what it found, and what to do next.

The tools were written for one such laptop, a System76 Oryx Pro (model oryp12). It runs Pop!_OS 22.04, which is built on Ubuntu 22.04. Some scripts hold its own hardware's values, as [Prerequisites](#prerequisites) tells. A [settings file](#the-settings-file) can give another computer's values instead.

On the Oryx Pro, the outside devices connect through a USB hub. They are a keyboard, trackpad, drawing tablet, webcam, speakers and microphone. Three troubles keep coming back on the Oryx Pro:

- **The main USB controller stops.** The controller is the part through which the hub and its devices reach the system. Its PCI address is `0000:00:14.0`. When it stops, every device on it stops too. They stay stopped until the controller is reset, or the laptop restarts.
- **The microphone goes silent.** It is a Blue Yeti X, and Settings still lists it while it is silent. USB errors are the likely cause.
- **The fans run loud.** They run fast even when the owner knows of no heavy work.

The scripts in [`bin/`](bin/) are for those moments, for a support ticket and for set-up:

| Script | When to run it | What it changes |
| --- | --- | --- |
| [`fix-audio.sh`](#fix-the-microphone) | The Yeti X has gone silent | It restarts the audio services. It makes the Yeti X the default microphone, once it is back. With `--yeti-boosted`, it makes Yeti-Boosted the default instead |
| [`restore-usb-controller.sh`](#restore-the-usb-controller) | Every device on the hub has stopped | It resets the main USB controller, with `sudo` |
| [`collect-usb-ticket-files.sh`](#collect-files-for-a-support-ticket) | A support ticket needs the logs | Nothing; it writes one folder and one archive |
| [`diagnose-fans.sh`](#find-out-why-the-fans-run) | The fans are loud at light work | Nothing; it writes one report |
| [`create-yeti-boosted.sh`](#set-up-yeti-boosted) | Once, to add the optional Yeti-Boosted | It writes the setting file that defines Yeti-Boosted, if none exists |

Five more folders support the scripts:

- [`docs/`](docs/) holds [`project-commands.md`](docs/project-commands.md): every command, its options and a line to copy.
- [`lib/`](lib/) holds parts of the scripts, which each script reads in as it runs. Two of them read the settings file.
- [`settings/`](settings/) holds the settings file's schema, and an example with the Oryx Pro's values.
- [`tests/`](tests/) holds tests that run the scripts against stand-in commands. So no test restarts the audio services, resets the controller or reads the laptop's sensors.
- `private/` holds the owner's own files, such as the account of the failures. Git leaves it out, so it reaches no remote such as GitHub ([Configure](#configure)).

In short: find the laptop's trouble in the table, and follow its script's link.

## Table of Contents

- [Overview](#overview)
- [Disclaimer](#disclaimer)
- [Prerequisites](#prerequisites)
  - [The Laptop](#the-laptop)
  - [On a Similar Computer](#on-a-similar-computer)
  - [The Tools the Scripts Use](#the-tools-the-scripts-use)
  - [Yeti-Boosted](#yeti-boosted)
  - [The Tools the Checks Use](#the-tools-the-checks-use)
- [Install](#install)
  - [Get the Project](#get-the-project)
  - [Install the System Packages](#install-the-system-packages)
  - [Install the Checks' Tools](#install-the-checks-tools)
  - [Create Yeti-Boosted](#create-yeti-boosted)
- [Usage](#usage)
  - [Fix the Microphone](#fix-the-microphone)
    - [What the Check Looks For](#what-the-check-looks-for)
    - [The USB Report](#the-usb-report)
    - [Options and Exit Status of fix-audio.sh](#options-and-exit-status-of-fix-audiosh)
    - [Time Limits](#time-limits)
  - [Restore the USB Controller](#restore-the-usb-controller)
    - [What the Reset Does](#what-the-reset-does)
    - [Options and Exit Status of restore-usb-controller.sh](#options-and-exit-status-of-restore-usb-controllersh)
  - [Collect Files for a Support Ticket](#collect-files-for-a-support-ticket)
  - [Find Out Why the Fans Run](#find-out-why-the-fans-run)
    - [What the Report Says](#what-the-report-says)
    - [The Reasons and Their Order](#the-reasons-and-their-order)
    - [Options and Exit Status of diagnose-fans.sh](#options-and-exit-status-of-diagnose-fanssh)
  - [Set Up Yeti-Boosted](#set-up-yeti-boosted)
- [Configure](#configure)
  - [The Settings File](#the-settings-file)
  - [The First Day of the Logs](#the-first-day-of-the-logs)
  - [Set Up the Private Folder](#set-up-the-private-folder)
  - [The Account of the Failures](#the-account-of-the-failures)
  - [Check Before a Push](#check-before-a-push)
- [Where the Files Go](#where-the-files-go)
- [Lint & Test](#lint--test)
- [Development](#development)
  - [Layout](#layout)
  - [The Files of fix-audio.sh](#the-files-of-fix-audiosh)
  - [The Files of diagnose-fans.sh](#the-files-of-diagnose-fanssh)
  - [Conventions of the Scripts](#conventions-of-the-scripts)
  - [How the Tests Keep Clear of the Laptop](#how-the-tests-keep-clear-of-the-laptop)
- [License](#license)

---

## Disclaimer

These tools are provided "as is", without warranty of any kind. They have not been formally audited, and may contain bugs.

Using them could harm the computer they run on. Some of them change it while it runs:

- `restore-usb-controller.sh` resets a USB controller. Every device on that controller drops out. If the reset fails, they may stay out until a restart.
- `fix-audio.sh` restarts the audio services. Sound stops for a moment, and a call or recording can be cut off.
- `create-yeti-boosted.sh` writes a setting file for the audio services. A wrong file can break the sound until it is removed.

The other two scripts only read the computer's state. Still, they write files into the home folder. The files that `collect-usb-ticket-files.sh` gathers carry the computer's name. Read them before sending them to anyone.

The scripts were written for one laptop, a System76 Oryx Pro. On another computer, they may act in ways nobody has tested. Neither System76 nor the maker of any device named here made or endorsed this project.

Use these tools at your own risk. Save your work before running a script that changes the computer.

In short: read what a script does before running it, and save your work first.

---

## Prerequisites

The scripts need a laptop much like the one they were written for. They also need common system tools. The checks, which are the tests and the lint, need a few more.

### The Laptop

The scripts are written for this specific laptop, with the following major hardware characteristics:

| Part | The Oryx Pro | What relies on it |
| --- | --- | --- |
| Maker and model | System76 Oryx Pro, model `oryp12`. Its firmware is System76's, built on coreboot | No script checks the model. `collect-usb-ticket-files.sh` names it in its files, and names its folder after the maker |
| Operating system | Pop!_OS 22.04 LTS, built on Ubuntu 22.04. Linux kernel 7.2.15, and systemd 249 | Every script. All but `create-yeti-boosted.sh` read the system log, through systemd |
| Processor | Intel Core i9-14900HX, of the 14th generation. 24 cores: 8 for performance and 16 for efficiency. 32 threads, up to 5.8 GHz | `diagnose-fans.sh` counts how many threads were busy |
| The processor's sensors and speed | Intel's: `coretemp` reads its temperatures, and `intel_pstate` sets its speed, with turbo. The kernel counts the time heat slowed it | `diagnose-fans.sh` reads all three |
| Memory | 96 GiB of DDR5, with a temperature sensor | `diagnose-fans.sh` names the memory among the warm parts, at 60°C or more |
| Storage | Two NVMe drives, Samsung 990 PRO: 2 TB and 4 TB | `diagnose-fans.sh` names the busy disks, and the warm ones |
| Main USB controller | Intel's, PCI ID `8086:7a60`, at PCI address `0000:00:14.0`. Its driver is `xhci_hcd` | `restore-usb-controller.sh` resets this controller alone, unless the settings file names another. `fix-audio.sh` and `collect-usb-ticket-files.sh` read the kernel's messages about any `xhci_hcd` controller |
| What the main USB controller serves | The USB hub and all on it, the built-in camera and the Bluetooth radio | They all stop when it stops. `restore-usb-controller.sh` lists them after a reset |
| Thunderbolt | A Thunderbolt controller, PCI ID `8086:1134`, with a USB controller of its own, `8086:1135` | No script acts on them |
| IOMMU | Intel VT-d, turned on | It can block a USB controller's memory access. The kernel logs that as a DMAR fault. `fix-audio.sh` and `restore-usb-controller.sh` look for such faults |
| Intel graphics | In the processor: PCI ID `8086:a788`, driver `i915` | `diagnose-fans.sh` tells which graphics drives each screen |
| NVIDIA graphics card | GeForce RTX 4050 Laptop GPU, PCI ID `10de:28e1`, with NVIDIA's driver 580 | `diagnose-fans.sh` asks `nvidia-smi` for its power draw, when the card is awake |
| Graphics modes | System76's four: `integrated`, `hybrid`, `nvidia` and `compute`. `system76-power graphics` sets them | `diagnose-fans.sh` reads the mode, and may suggest `hybrid` |
| Screens | The built-in screen is `eDP-1`, on the Intel graphics. Both cards have outputs. Among them, `DP-1` is on the Intel graphics, and `HDMI-A-3` on the NVIDIA card | `diagnose-fans.sh` names each screen by its connector |
| Fans | Two, `CPU fan` and `GPU fan`. The laptop sets their speed from `CPU temp` and `GPU temp`. Linux reads all four through the driver `system76_acpi` | `diagnose-fans.sh` reads any fans that Linux lists, with the temperatures beside them |
| Keyboard and touchpad | Built in, and not on USB. The keyboard uses the PS/2 interface, and the touchpad uses I2C | Both keep working when USB stops, so the owner can still type the commands |
| Built-in sound | Intel HD Audio, PCI ID `8086:7a50`. The NVIDIA card adds HDMI sound | `fix-audio.sh` lists the sound devices in its log |
| Network | Intel Wi-Fi, PCI ID `8086:272b`, and Realtek RTL8125 2.5 GbE Ethernet | No script relies on them |
| Battery, charger and lid | Battery `BAT0`, charger `AC` and lid `LID0` | `diagnose-fans.sh` counts charging and a closed lid among its reasons |
| USB microphone | Blue Yeti X, USB ID `046d:0aaf` | `fix-audio.sh` and `create-yeti-boosted.sh` find it by its name in PipeWire. `fix-audio.sh` also finds it by its USB ID. The settings file can name another microphone |
| Webcam | Logitech BRIO, USB ID `046d:085e`, with a microphone of its own | When the Yeti X is gone, Yeti-Boosted carries this microphone instead. `fix-audio.sh --yeti-boosted` tells the two apart |
| USB hub | StarTech USB 3.1 Gen 2 hub | It connects the outside devices to the main USB controller |

### On a Similar Computer

A different computer can still use these scripts. Some run as they are. Others need the computer's own values, in a [settings file](#the-settings-file):

- **`diagnose-fans.sh`** finds the fans, sensors, screens and disks by itself. Without `system76-power`, it asks `powerprofilesctl` for the power profile, or reads the firmware's. Its advice then names that tool, or the system's power settings. Without an NVIDIA card, its report says that none was found.
- **`collect-usb-ticket-files.sh`** reads the messages of any USB controller. It names the laptop's maker and model as the firmware gives them.
- **`restore-usb-controller.sh`** resets one controller, at `0000:00:14.0` on the Oryx Pro. `lspci -D` lists a computer's USB controllers, with their addresses. To reset another, give its address as `usbController` in the settings file.
- **`fix-audio.sh`** and **`create-yeti-boosted.sh`** are built around the Yeti X. To use another USB microphone, name it under `microphone` in the settings file. Their messages then use that microphone's name.
- **The audio scripts** need PipeWire as the sound server. Pop!_OS 22.04 uses it, and so does Ubuntu from 22.10 on. Ubuntu 22.04 uses PulseAudio, unless it is switched.

A settings file needs Node.js 24 or later, and the npm package Ajv. Without the file, no script runs Node.js.

In short, compare the parts each script relies on with the other computer's. Then give its own values in the settings file.

### The Tools the Scripts Use

The scripts use these tools. The Oryx Pro, with Pop!_OS 22.04, has all of them:

- **Bash**, the shell the scripts are written in.
- **systemd**, the system manager of Pop!_OS, with three of its commands:
  - `journalctl` reads the system log, where the kernel and the services write.
  - `systemctl` restarts services, and tells whether sleep is turned off.
  - `udevadm` asks the device manager, which keeps a record of every device.
- **PipeWire**, the audio system of Pop!_OS, an outside project. The scripts were written for PipeWire 1.0.3, with WirePlumber 0.4.17. Three of its services run for each user. This README calls them the audio services:
  - `pipewire` carries the sound.
  - `wireplumber` decides which device connects to which.
  - `pipewire-pulse` serves the apps that speak the older PulseAudio protocol.
- **`pw-link`** and **`wpctl`**, from PipeWire and WirePlumber, which list the audio connections and devices.
- **PulseAudio's command-line tools**, the package `pulseaudio-utils`. `pactl` asks the audio services what they hold, and sets the default microphone. `parec` records from a microphone.
- **`lsusb`** and **`lspci`**, from the packages `usbutils` and `pciutils`. They list the USB devices and the laptop's internal devices.
- **`getopt`**, from `util-linux`, which reads a script's options.
- **`timeout`**, from GNU coreutils, which stops a command after a number of seconds.
- **`tar`** and **`xz`**, which pack a folder into one archive. Only `collect-usb-ticket-files.sh` uses them.
- **`zgrep`**, from `gzip`, which reads the package manager's logs. Only `collect-usb-ticket-files.sh` uses it.
- **`sudo`**, which `restore-usb-controller.sh` alone uses.
- **`system76-power`**, System76's power tool, which Pop!_OS installs on System76 laptops. `diagnose-fans.sh` asks it for the power profile and the graphics mode, and never sets either. Without it, that script calls the graphics mode unknown. `collect-usb-ticket-files.sh` also asks it for the graphics mode, when it is installed.
- **`powerprofilesctl`**, the power-profile tool that Ubuntu installs. `diagnose-fans.sh` asks it for the power profile when `system76-power` is missing. Without either tool, that script reads the firmware's power profile.
- **`nvidia-smi`**, from NVIDIA's driver, which reports the card's power draw, and what runs on it. `diagnose-fans.sh` alone uses it. Without it, the report says the card's power draw cannot be read.
- **`awk`**, which picks facts out of other commands' output.
- **Tools every Linux system has**, such as `grep`, `find`, `sort`, `tee`, `tr`, `od` and `getconf`.
- **Node.js** 24 or later, with the npm package Ajv, only for a [settings file](#the-settings-file). `lib/read-settings.js` checks the file, with Ajv. Without the file, no script runs Node.js.

[Install the System Packages](#install-the-system-packages) names the package that holds each tool.

### Yeti-Boosted

Yeti-Boosted is an optional addition to an audio set-up. Only `fix-audio.sh --yeti-boosted` needs it. It is a PipeWire filter, defined in `~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf`. That file is outside this folder. The filter does three things:

1. It listens to the Yeti X, through a stream named `yeti_boosted_capture`.
2. It multiplies the sound by 8, set as `"Gain 1" = 8.0` in that file.
3. It offers the result as a microphone, Yeti-Boosted, named `yeti_boosted`.

Apps then use that microphone. `fix-audio.sh --yeti-boosted` checks that the Yeti X feeds it, and makes it the default one. `create-yeti-boosted.sh` writes the file when it is missing ([Set Up Yeti-Boosted](#set-up-yeti-boosted)). With a settings file that names another microphone, Yeti-Boosted listens to that one. It keeps the name Yeti-Boosted.

### The Tools the Checks Use

The checks are the tests and the lint. They need four more tools:

- **Node.js** 24 or later, the JavaScript runtime, with npm, its package manager. The tests use Node's built-in test runner, `node --test`.
- **Three npm packages.** Ajv checks JSON against a JSON Schema (<https://ajv.js.org/>). It checks the settings file, so the tests of that need it. The other two are for the lint. Prettier is a code formatter (<https://prettier.io/>). markdownlint-cli2 runs markdownlint, a lint tool for Markdown (<https://github.com/DavidAnson/markdownlint>). `package.json` gives the exact version of each. npm installs them into `node_modules/`, inside this folder.
- **ShellCheck** 0.8.0 or later, an outside lint tool for shell scripts (<https://www.shellcheck.net/>). Version 0.8.0 is the first that reads `external-sources` from `.shellcheckrc`. That file holds this folder's settings for ShellCheck. Without ShellCheck, the tests skip the lint and say so.
- **Git**, the version-control tool, for the tests of `.gitignore`. That is the file in which git reads what to leave out. Without git, those tests are skipped and say so.

Nothing comes from another project's folder. [Install the Checks' Tools](#install-the-checks-tools) tells how to get each.

---

## Install

Setting up takes three steps: the project, the system packages and the checks' tools. On Pop!_OS 22.04, most of the system packages come installed already. Nothing needs to be built. Two more steps are optional: Yeti-Boosted, and a [settings file](#the-settings-file) on another computer.

### Get the Project

The examples in this README run the scripts from `~/code/local-hardware-diagnostic`. So clone the repository into that folder:

```bash
git clone <the repository's URL> ~/code/local-hardware-diagnostic
```

Each script runs with `bash` and its path, as [Usage](#usage) shows. So none needs to be marked executable.

### Install the System Packages

The scripts run tools from Ubuntu's packages. These are the packages, and what each gives the scripts:

| Package | What it gives the scripts |
| --- | --- |
| `bash` | The shell the scripts are written in |
| `coreutils` | `timeout`, and basic tools such as `sort`, `tee`, `mktemp` and `od` |
| `util-linux` | `getopt`, which reads a script's options |
| `mawk`, `grep`, `findutils`, `libc-bin` | `awk`, `grep`, `find` and `getconf` |
| `procps` | `uptime` |
| `systemd`, `udev` | `journalctl`, `systemctl` and `udevadm` |
| `pipewire`, `pipewire-bin`, `pipewire-pulse`, `wireplumber` | The audio services, with `pw-link` and `wpctl` |
| `pulseaudio-utils` | `pactl` and `parec` |
| `usbutils`, `pciutils` | `lsusb` and `lspci` |
| `tar`, `xz-utils`, `gzip` | `tar`, `xz` and `zgrep` |
| `sudo` | `sudo`, for the reset of the USB controller |

One command installs them all. apt skips each package that is installed already:

```bash
sudo apt install bash coreutils findutils grep gzip libc-bin mawk pciutils pipewire pipewire-bin pipewire-pulse procps pulseaudio-utils sudo systemd tar udev usbutils util-linux wireplumber xz-utils
```

Three more packages help with power settings and NVIDIA cards. None is required:

- **`system76-power`** comes with Pop!_OS on System76 laptops. `diagnose-fans.sh` and `collect-usb-ticket-files.sh` ask it for its settings. Both work without it.
- **`power-profiles-daemon`** gives `powerprofilesctl`, and comes with Ubuntu. `diagnose-fans.sh` asks it for the power profile when `system76-power` is missing.
- **`nvidia-smi`** comes with NVIDIA's driver, in a package such as `nvidia-utils-580`. `diagnose-fans.sh` asks it about the card, and works without it.

### Install the Checks' Tools

The checks need these tools. The scripts need only Node.js and Ajv, and only to read a [settings file](#the-settings-file). Install them in three steps:

1. **Node.js 24 or later**, which comes with npm. Ubuntu 22.04's own `nodejs` package is version 12, which is too old. So install Node.js from <https://nodejs.org/>, or with a version manager. One such manager is nvm (<https://github.com/nvm-sh/nvm>).
2. **ShellCheck and Git**, from Ubuntu's packages. Ubuntu 22.04 gives ShellCheck 0.8.0, which is new enough:

   ```bash
   sudo apt install shellcheck git
   ```

3. **The npm packages**, from this folder. `npm ci` installs the exact versions that `package-lock.json` lists. It puts them in `node_modules/`, which git leaves out:

   ```bash
   cd ~/code/local-hardware-diagnostic
   npm ci
   ```

[Lint & Test](#lint--test) tells how to run the checks.

### Create Yeti-Boosted

Yeti-Boosted is optional, and only `fix-audio.sh --yeti-boosted` needs it. To use it, plug in the Yeti X. Then create Yeti-Boosted, and load it:

```bash
bash ~/code/local-hardware-diagnostic/bin/create-yeti-boosted.sh
bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --yeti-boosted
```

The first command writes Yeti-Boosted's setting file, when it is missing. The second restarts the audio services, which then read that file. [Set Up Yeti-Boosted](#set-up-yeti-boosted) tells more.

In short: clone the project, install the packages, and run `npm ci`. Yeti-Boosted and a settings file are optional.

---

## Usage

Each script below serves one of the laptop's troubles, or its set-up. Each section says when to run the script, what it does and how it ends.

**For every command**, with its options and a line to copy, see **[`docs/project-commands.md`](docs/project-commands.md)**.

### Fix the Microphone

The Yeti X is the laptop's microphone, and at times it goes silent. A restart of the audio services sometimes brings it back. At other times a USB fault is the cause, and no restart mends it. `bin/fix-audio.sh` is for that moment. It saves a log, then restarts the audio services. Then it checks whether the Yeti X is back, or says what is wrong. With `--yeti-boosted`, it checks [Yeti-Boosted](#yeti-boosted) too.

```bash
bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh

# On a set-up with Yeti-Boosted:
bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh --yeti-boosted
```

It needs no password, and it refuses to run with `sudo`. In order, it:

1. Saves a log in `~/logs/audio/`, named for the local date and time it started. The log holds the kernel's and the audio services' messages from the last three hours. It also holds the USB devices, the audio devices and how they connect. Last come the programs using audio, and the microphone levels.
2. Restarts the audio services with one command: `systemctl --user restart wireplumber pipewire pipewire-pulse`.
3. Waits for the microphones to come back. Up to 15 times, one second apart, it asks the audio services for them. It stops asking once the Yeti X is listed. With `--yeti-boosted`, Yeti-Boosted must be listed too. Then it checks the microphone, as [What the Check Looks For](#what-the-check-looks-for) describes. That is the Yeti X, or Yeti-Boosted with `--yeti-boosted`. When the check passes, it makes that microphone the default. When it does not, it says what is wrong.
4. Lists the apps to close completely and open again. An app connected to the audio services before the restart has lost every microphone. The list leaves out the desktop's own programs and the audio services. Those reconnect by themselves. The list marks each app that had a microphone open. If the audio services gave no list before the restart, the script says so. It then says to reopen each app that uses a microphone.

Steps 2 to 4 run whatever the check before the restart finds. So the script restarts the audio services even when the microphone already works. [`--log-only`](#options-and-exit-status-of-fix-audiosh) runs the check without the restart.

The script reads three parts of itself from `lib/`, beside its `bin/` folder. So it runs from any folder, and through a link to it. A copy of its one file alone stops with an error, though `--help` still works. [The Files of fix-audio.sh](#the-files-of-fix-audiosh) describes the parts.

A [settings file](#the-settings-file) can name another USB microphone, in place of the Yeti X. The script then checks that one, and its messages use its name.

In short, it mends what a restart can mend, and names what a restart cannot.

#### What the Check Looks For

The check decides whether the Yeti X works. By default, it checks the Yeti X itself, and asks two questions:

1. Does the Yeti X give the audio services a microphone?
2. Does that microphone pick up sound?

With `--yeti-boosted`, the check decides whether the Yeti X works through Yeti-Boosted. Sound from Yeti-Boosted alone does not prove it. When the Yeti X is gone, Yeti-Boosted carries another microphone, such as the webcam's. So the check asks three questions:

1. Does the Yeti X give the audio services a microphone?
2. Is that microphone the one connected to Yeti-Boosted?
3. Does Yeti-Boosted pick up sound?

To measure sound, the script listens to a microphone for 2 seconds. By default, it listens to the Yeti X. With `--yeti-boosted`, it listens to Yeti-Boosted, then to the Yeti X itself. It does so before the restart and after it, or once with `--log-only`. Sound means at least one sample that is not zero. So even the hiss of a quiet room counts. A muted or cut-off microphone gives samples of zero, or no data at all. The script keeps only the levels: the loudest moment and the average, in decibels. It keeps nothing of the sound itself.

The check ends in one of eight findings. Three of them come only with `--yeti-boosted`:

| What the check finds | What the script says | [USB report](#the-usb-report) |
| --- | --- | --- |
| The Yeti X picks up sound. With `--yeti-boosted`, it feeds Yeti-Boosted, which picks up sound | The levels. After the restart, it also makes the microphone checked the default | No |
| The audio services do not answer | `The audio services do not answer.` | No |
| With `--yeti-boosted` only: the audio services list no Yeti-Boosted | That Yeti-Boosted does not exist, and where its definition is | No |
| The Yeti X gives the audio services no microphone | That. With `--yeti-boosted`, also the microphone Yeti-Boosted carries in its place, if any | Yes |
| With `--yeti-boosted` only: the Yeti X's microphone is listed, but does not feed Yeti-Boosted | The two microphones' names, and that this is a wrong connection in the audio services | No |
| The microphone checked is silent, and muted in the sound settings | That, and the command that unmutes it | No |
| With `--yeti-boosted` only: the Yeti X gives sound, but Yeti-Boosted, unmuted, gives none | That Yeti-Boosted's volume may be at zero | No |
| The microphone checked gives no sound. With `--yeti-boosted`, neither gives sound | That, and that a Yeti X muted with its own button is also silent | Yes |

Only the first finding ends a repair with exit status 0. The microphone checked must then also become the default microphone.

A [settings file](#the-settings-file) can name another microphone. The findings then use its name in place of the Yeti X.

#### The USB Report

Some findings come from a USB fault, not from the audio services. Such a fault can take away the Yeti X's microphone, or leave it silent. The kernel's messages show such a fault, while the audio services' messages do not. So for the two findings marked "Yes" above, the script prints a USB report. It reads the kernel's messages from the last three hours. It also reads the device manager's list of USB devices.

The report opens with one line, the first of these that applies:

1. `Likely USB fault: a USB controller has stopped working.` The kernel logged `Host System Error` or `HC died` about a controller. It has not logged that controller's start, `new USB bus registered`, since. The report then says that `restore-usb-controller.sh` resets the main controller.
2. `Likely USB fault: the system does not list the Yeti X as a USB device, so it is unplugged or has dropped off USB.`
3. `Likely USB fault: the Yeti X is giving USB errors.` The kernel logged errors at the Yeti X's port.
4. `Likely USB fault: USB errors on a controller or on other devices.`
5. `The kernel logged no USB errors in the last three hours, so USB may not be the cause.`

With a settings file, the report names the microphone given there. It finds that microphone by the USB ID given there.

Under that line come the details, in this order:

- Each controller that stopped, with the time, and whether it has started again.
- Each kind of error, with its count and the times of its first and last. The kinds are:
  - memory accesses by a USB controller that the system blocked, the kernel's `DMAR` lines;
  - data transfers that a controller lost track of;
  - device resets;
  - setup commands that failed;
  - hub ports that could not start a device.
- The count for each device, by name and port. Devices come in the order each first gave an error.

Disconnects are listed too, but not counted as errors. Unplugging a device logs one as well.

When the kernel log gives no answer within its [time limit](#time-limits), there is no report. The script prints `The kernel log gave no answer, so this cannot say whether USB is the cause.` instead. If the device manager gives no answer, the report says so. It then cannot tell whether the system lists the Yeti X.

The first line is the report's verdict, and the rest is the evidence for it.

#### Options and Exit Status of fix-audio.sh

| Option | What it does |
| --- | --- |
| `--yeti-boosted` | Checks Yeti-Boosted, and makes it the default microphone. Without this option, the script checks the Yeti X itself, and makes it the default |
| `--log-only` | Saves the log, and prints the check's finding and any USB report. It restarts nothing, changes no setting, and prints `Nothing was restarted or changed.` |
| `-h`, `--help` | Prints the script's opening comment, which is its help, and does nothing else |

The script ends with one of three exit statuses:

- **0**: the repair worked. After the restart, the Yeti X picks up sound, and is the default microphone. With `--yeti-boosted`, Yeti-Boosted picks up the Yeti X, and is the default. A run with `--log-only` or `--help` also ends with 0.
- **1**: the repair did not finish, for one of these reasons:
  - The script's parts could not be read.
  - The log could not be saved.
  - The restart command failed, or ran past its time limit.
  - The check after the restart did not pass.
  - The microphone checked could not be made the default microphone.
- **2**: a wrong use. That is an unknown option, or an argument that is not an option. A run with `sudo` is a wrong use too. So is a [settings file](#the-settings-file) with a problem.

The parts are `fix-audio-check.sh`, `fix-audio-usb.sh` and `settings.sh`, in the `lib/` folder beside `bin/`. When either is missing or unreadable, the shell names the file. Then the script prints these two lines, on standard error:

```text
fix-audio.sh could not read its other parts, which are in the lib/ folder beside its bin/ folder.
Nothing was saved, restarted or changed.
```

The script reads its parts only after its options. So `--help` works without them, and a wrong use still ends with exit status 2. It reads the settings file after its parts. So `--help` also works with a broken settings file.

The log cannot be saved when its folder or file cannot be made. The script also refuses to replace a log of the same name. That happens only when two runs start in the same second.

#### Time Limits

A USB device that does not answer can make a command wait forever. That can be the laptop's state when this script is needed. So each command the script runs on the system has a time limit:

- 20 seconds for a read of the system log, `JOURNAL_LIMIT_SECONDS`;
- 120 seconds for the restart of the audio services, `RESTART_LIMIT_SECONDS`;
- 5 seconds for any other command, `QUERY_LIMIT_SECONDS`.

A command still running at its limit is stopped. Its place in the log then holds a line such as `(no answer within 5 seconds, so it was stopped: lsusb -t)`.

These are constants at the top of `bin/fix-audio.sh`, along with three more:

- `LOG_SINCE`, the three hours that the messages reach back;
- `LISTEN_SECONDS`, the 2 seconds of each listen;
- `SETTLE_SECONDS`, the 15 checks for the microphones.

No option or setting changes them.

### Restore the USB Controller

When the main USB controller stops, every device on the hub stops with it. Unplugging a device and plugging it in again changes nothing. A restart of the laptop brings USB back, but closes every open window. `bin/restore-usb-controller.sh` resets the controller instead, and keeps the windows and the work in them.

```bash
# Says what the script would do, and changes nothing:
bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh --check

# Resets the controller, if it has failed:
bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh
```

A reset cuts off every device on the controller for a moment. So the script resets only a controller that has failed. To tell, it reads the kernel's messages since the laptop started. It goes by the kernel's last line about the controller:

| The kernel's last line about the controller | What the script does |
| --- | --- |
| `HC died`: the system gave up on the controller, and every device on it disconnected | Saves the controller's state, then resets the controller |
| `WARNING: Host System Error`: the controller stopped itself. The system still lists its devices, though none works | Asks for a typed `YES`. Then it saves the state and resets the controller. Anything but exactly `YES` prints `Nothing changed.` |
| `WARNING: Host System Error`, and since then a USB device reset stuck in the kernel | Says to restart the laptop instead, and exits with status 1. The controller reset would wait on the stuck one forever |
| `xHCI Host Controller`: the controller started, and has not failed since | Lists the devices on the controller, and leaves it alone |
| None of these | Says it cannot tell whether the controller failed, and exits with status 1 |

The typed `YES` is asked for only after a `Host System Error`. The kernel then still holds every device, so the reset has more to undo. A reset that hangs then means a forced restart. Save the work in other windows before typing it. If the reset hangs for over a minute, or USB stays down, restart the laptop.

Run the script as yourself, not with `sudo`. It asks for the password itself, once, at the reset.

In short, run it with `--check` first, to see whether a reset would help.

#### What the Reset Does

The reset disconnects the controller from its driver, then connects it again. That erases the controller's state, so the script first saves it in `~/logs/usb-evidence/`:

- the controller's PCI status;
- its driver and power state;
- the devices the system still has on it.

If the state cannot be saved, the script stops there and changes nothing.

The reset itself is two writes of the controller's PCI address. The script takes that address from `usbController`, in the [settings file](#the-settings-file). Without one, it uses its line `controller=`, which holds the Oryx Pro's. On the Oryx Pro, the address is `0000:00:14.0`, so the writes are:

```bash
echo 0000:00:14.0 | sudo tee /sys/bus/pci/drivers/xhci_hcd/unbind
echo 0000:00:14.0 | sudo tee /sys/bus/pci/drivers/xhci_hcd/bind
```

If the first write fails, the script does not make the second.

After the second write, the system finds the controller's devices one by one. That takes several seconds, and none is back when the write returns. So the script prints `Waiting up to 30 seconds for the USB devices to come back.` Then it reads the list of devices once a second:

- It takes the list as complete once it has stayed the same for 3 seconds. That is `devices_quiet_seconds`.
- It waits no more than 30 seconds in all, `devices_wait_seconds`.
- When devices came back, it waits up to 15 more seconds for the device manager. That is `udevadm settle --timeout=15`, which lets the system finish setting them up.

The controller can fail again within seconds of a reset. So after the waiting, the script reads the kernel log and the device list again. What it prints at the end comes from that last reading alone. It prints the kernel's last line about the controller, then one of five endings:

| What the last reading showed | What the script prints | Exit status |
| --- | --- | --- |
| The kernel's last line about the controller is `HC died` or `Host System Error`. Or every device that came back is gone again | `The controller failed again after the reset, so USB is down. Run this again to reset it once more, or restart the laptop.` | 1 |
| Since the controller started, the laptop blocked a memory access by it. The kernel logs that as a line that begins `DMAR:` and names the controller | `The controller failed again after the reset: the kernel log shows a memory access by it that was blocked. Its devices have stopped or soon will. Run this with --check in a minute. If it then says the controller can be restored, run this again. If not, restart the laptop.` | 1 |
| No device came back within 30 seconds | `No USB device came back within 30 seconds, so USB is still down. Restart the laptop.` | 1 |
| The list had stayed the same for 3 seconds | `USB devices connected to it now:` and the list | 0 |
| The list was still changing after 30 seconds | `USB devices connected to it after 30 seconds, with their list still changing:` and the list | 0 |

On the Oryx Pro, the built-in camera and Bluetooth radio are on this controller. So a working controller always has devices. On another computer, `lsusb -t` shows what is on each controller. A list still empty after 30 seconds means USB is likely still down. A list that empties after devices came back means the controller likely failed again. The script stops waiting at that moment.

A blocked memory access stops the controller at once. But the kernel's line saying it failed can come seconds later. Until then, the system still lists the devices. And the kernel's last line about the controller is still its start. So the script looks for the blocked access itself.

After a list, the script warns that a device may be slower to come back. Such a device was found more than 3 seconds after the one before it. By then, the script had taken the list as complete. A run with `--check` lists the devices again.

In short, the script trusts only its last reading, taken after all the waiting.

#### Options and Exit Status of restore-usb-controller.sh

| Option | What it does |
| --- | --- |
| `--check` | Says whether the controller has failed and can be reset, and lists its devices. It changes nothing |
| `-h`, `--help` | Prints the script's opening comment, which is its help, and does nothing else |

The script ends with one of three exit statuses:

- **0**: the controller was reset, or had not failed, or `YES` was not typed. `--help` ends with 0. So does `--check`, unless one of the causes for 1 applies.
- **1**: the script stopped, for one of these reasons:
  - Its part `lib/settings.sh`, beside its `bin/` folder, could not be read.
  - The kernel log says nothing about the controller.
  - A device reset is stuck in the kernel.
  - The controller's state could not be saved.
  - One of the two writes failed.
  - No device came back within 30 seconds of the reset.
  - The controller failed again after the reset.
- **2**: a wrong use. That is an unknown option, or a run with `sudo`. So is a settings file with a problem.

This script is for the owner to run. Under the owner's working rules, Claude never resets a USB controller.

### Collect Files for a Support Ticket

A support ticket about these faults needs evidence from the laptop. The maker's support team needs the kernel's messages around each failure, and the laptop's details. `bin/collect-usb-ticket-files.sh` gathers them into one folder, then packs that folder into one archive. Attach the archive to the ticket. The script changes nothing else, and needs no password.

```bash
bash ~/code/local-hardware-diagnostic/bin/collect-usb-ticket-files.sh
```

It writes both into the home folder:

- a folder named for the laptop's maker, then `-usb-ticket-` and the local date and time;
- an archive of the same name, ending in `.tar.xz`.

The maker's name comes from the firmware, in lowercase. So on the Oryx Pro, the folder's name starts `system76-usb-ticket-`. Where the firmware gives no maker, it starts `unknown-usb-ticket-`.

The folder holds these files:

| File | What it holds |
| --- | --- |
| `README.txt` | The maker and model, as the firmware gives them. When and on which computer the files were collected. Then the owner's [account of the failures](#the-account-of-the-failures), and a list of the files |
| `key-lines.txt` | The kernel's lines for each failure of a USB controller. Then every controller error, device reset, disconnect and sleep, in time order |
| `kernel-log.txt` | Every kernel message the log holds since the [first day of the logs](#the-first-day-of-the-logs), across restarts |
| `power-and-sleep.txt` | Lid, power button, sleep and restart events since that day |
| `restarts.txt` | When each of the laptop's last 30 starts began and ended |
| `system.txt` | The model, firmware, operating system, kernel, sleep settings, graphics mode and uptime |
| `usb-devices.txt` | The USB devices and hubs connected when the script ran |
| `pci-devices.txt` | The laptop's internal devices, and the driver each one uses |
| `package-history.txt` | The last 100 installs and upgrades of the kernel, firmware and drivers |

The script also reads two optional files. The [settings file](#the-settings-file) can name the [first day of the logs](#the-first-day-of-the-logs). `private/ticket-account.txt` holds the owner's [account of the failures](#the-account-of-the-failures). The script runs without either.

Four things to know before sending the archive:

- `README.txt` holds the account as `private/ticket-account.txt` gave it when the script ran. A failure the account does not tell is only in `key-lines.txt` and `kernel-log.txt`.
- `key-lines.txt` does not pick out the kernel's `DMAR` lines. Those report a memory access the system blocked, and are in `kernel-log.txt`.
- The files carry the computer's name. `README.txt` and `system.txt` state it, and each line of the kernel log has it. The script asks the system for the name as it runs. So no file that git tracks holds it.
- The script takes no options, and gives its commands no time limit. So when a USB device does not answer, `lsusb -t` waits, and the script with it. Ctrl+C stops the script, and keeps the files written so far.

The script exits with status 2 when the [settings file](#the-settings-file) has a problem. It then collects nothing. It exits with status 1 when it cannot finish for another reason, such as when:

- it cannot find the folder it is in, or `lib/settings.sh`;
- it cannot create the folder or the archive.

Otherwise it exits with status 0.

In short: update the account, run the script, read the files, then attach the archive.

### Find Out Why the Fans Run

The Oryx Pro sets the speed of its two fans from two temperatures. Its sensors call them `CPU temp` and `GPU temp`. Loud fans at light work mean that something makes heat the owner does not see. It may be one of these:

- an app busy in the background;
- a power setting that lets the processor reach its top speed;
- the NVIDIA graphics card drawing the desktop;
- heat that cannot get out.

`bin/diagnose-fans.sh` watches the laptop for 20 seconds, and measures each of these. Then it says which it found, the largest first. It changes no setting, stops no program and needs no password.

```bash
bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh
```

Run it while the fans are loud, and leave the laptop as it was. Closing apps first would hide the cause. It prints its report when the watch ends. It also saves the report in `~/logs/fans/`.

The script asks the system's tools only questions that change nothing:

- `system76-power profile` and `system76-power graphics`, with no setting after them;
- `powerprofilesctl get`, when `system76-power` gives no power profile;
- `nvidia-smi`, for the NVIDIA card's state and the programs that use it;
- `journalctl`, for the last 10 minutes of the system log.

It asks them after the watch, so their own work is not measured. When the NVIDIA card is asleep, the script leaves `nvidia-smi` alone. Asking the card would wake it.

In short, the report ranks what made heat during the watch.

#### What the Report Says

The report has two parts. First come the measurements, in sections. Then come the reasons, under the heading `WHY THE FANS ARE RUNNING`. A speed or temperature that changed is given as its lowest, average and highest. The processor's use is given in threads kept busy on average. 1.00 means one thread worked the whole time.

| Section | What it gives |
| --- | --- |
| `FANS` | Each fan's speed and share of full speed, and the two temperatures the fans follow |
| `PROCESSOR` | How busy it was, and with what kind of work. Its speed, its temperature, and the temperature from which heat slows it. How long heat slowed it, during the watch and since the laptop started. The power profile, turbo, and the processor's own energy setting |
| `BUSIEST APPS AND SERVICES` | Up to 8 apps and services, by the threads each kept busy. Each with up to 3 of its programs |
| `GRAPHICS` | The graphics mode. The NVIDIA card's power draw, use, performance state, clock and temperature. The programs using the card. Each screen, and the graphics that drives it |
| `POWER AND LID` | The charger, the laptop's battery and the lid |
| `OTHER WARM PARTS` | Each other part that reached 60°C, hottest first, such as the memory or a disk. Its own high and critical marks, when it gives them |
| `DISKS` | Each disk that read or wrote 0.1 MB a second or more |
| `SYSTEM LOG` | The lines logged in the last 10 minutes, and the 3 programs that wrote most |
| `NOTES` | Each command that gave no answer within its time limit, and was stopped |

The script finds each app by its control group. A control group is the system's unit for an app or a service. The script adds up the work of every program in that group. It names a Flatpak app by its ID, such as `org.mozilla.firefox`. It names a service by its unit's name, such as `org.gnome.Shell`. Some groups get names in words:

- `terminal tab`, for what runs in a terminal's tab;
- `login session`, for the programs of the login, such as `Xorg`;
- `kernel threads`, for the kernel's own work.

The report names apps and programs, and never the commands that started them. It never names the files they use, nor copies a line of the system log. It names each screen by its connector, such as `HDMI-A-1`. It names the NVIDIA card by its model.

So read the reasons first, then the sections for the figures behind them.

#### The Reasons and Their Order

Each reason the script finds gets a score. The report lists the reasons from the largest score down. The scores rank the causes by the heat each likely makes. So the likeliest cause of the fans comes first. Each reason ends with what could help. The script only suggests. Changing the power profile or the graphics mode is the owner's choice.

| Reason | It counts when | Its score |
| --- | --- | --- |
| The processor ran hot | Its highest temperature came within 2°C of the point where heat slows it. Or heat slowed it during the watch | 40, plus 1 for each percent of the watch that heat slowed it |
| The NVIDIA card | It was awake and drew 10 W or more. Or a program computed on it | 1.5 for each watt, plus 50 when a program computed on it |
| The processor was busy | One thread or more was busy on average. Or one app kept half a thread busy | 12 for each busy thread |
| Heat since the start | Heat slowed the processor for 5% or more of the time since the start | 10, plus 1 for each 2% of that time |
| Other hot parts | A part other than the processor reached 70°C | 8 |
| Charging | The battery was charging | 7 |
| The lid | The lid was closed | 6 |
| Busy disks | The disks wrote 20 MB a second or more, together | 5 |
| A flood in the system log | One program wrote 1,000 lines or more in the last 10 minutes | 3 |

When no reason counts, the report says that nothing measured stands out. It then suggests a run while the fans are loud.

The advice for a hot processor follows the power profile. It also follows the tool that gave the profile:

- **`system76-power`**: in Balanced or Performance, it suggests the Battery profile, as a ten-minute test. That profile caps the processor at half speed, with no turbo. The advice also gives the command that switches back. Another profile gets the same test, without that command.
- **`powerprofilesctl`**: it suggests the Power Saver mode in the same way, with that tool's commands.
- **Neither**: it suggests a power-saving mode, from the system's power settings.

The Battery profile, or another that saves power, already holds the processor back. In one of those, the advice says so.

So try the first reason's advice, then run the script again to compare.

#### Options and Exit Status of diagnose-fans.sh

| Option | What it does |
| --- | --- |
| `--seconds N` | Watches for N seconds, from 5 to 300, in place of 20 |
| `-h`, `--help` | Prints the help, which is the script's opening comment |

The script ends with one of three exit statuses:

- **0**: it printed and saved its report, or `--help` ran.
- **1**: there is no report, for one of these reasons:
  - Its parts in `lib/` could not be read.
  - The report could not be created, or one of that name already exists.
  - The processor's time could not be measured from `/proc/stat` and `/proc/uptime`.
- **2**: a wrong use. That is an unknown option, or an extra argument. So is a number of seconds outside 5 to 300, or a run with `sudo`.

Each command that asks the system something has a time limit:

- 15 seconds for each question to `nvidia-smi`;
- 20 seconds for the system log;
- 5 seconds for the others.

A command that runs past its limit is stopped. The report says so under `NOTES`, and goes on without that command's answer. When `system76-power` is stopped or missing, the script asks `powerprofilesctl`. Without an answer from either, it reads the firmware's power profile.

### Set Up Yeti-Boosted

[Yeti-Boosted](#yeti-boosted) is an optional, louder copy of the Yeti X, which apps can use instead. PipeWire makes Yeti-Boosted from a setting file, which a new computer lacks. `bin/create-yeti-boosted.sh` writes that file, once. Plug in the Yeti X first, since the file names it:

```bash
bash ~/code/local-hardware-diagnostic/bin/create-yeti-boosted.sh
```

It needs no password, and it refuses to run with `sudo`. In order, it:

1. Looks for the file `~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf`. If the file is there, the script changes nothing.
2. Asks the audio services for their microphones, and stops the question after 5 seconds. If one is named `yeti_boosted` already, another file defines it. Then, too, the script changes nothing.
3. Finds the Yeti X among the microphones. The Yeti X's name there holds its serial number. So the file names this very Yeti X. With no Yeti X, or with two, the script stops. It also stops at an unusual name, which can mean the Yeti X is failing. A file naming such a name would point at nothing once the Yeti X recovers. With a [settings file](#the-settings-file), the script looks for the microphone named there instead.
4. Writes the file. It tells PipeWire to listen to the Yeti X, and multiply its sound by 8. PipeWire offers the result as a microphone, Yeti-Boosted.

The audio services read the file only when they start. So run [`fix-audio.sh --yeti-boosted`](#fix-the-microphone) next. It restarts them, and makes Yeti-Boosted the default microphone.

The script never replaces a file. It writes the new file under a temporary name first, then gives it its name. So the file is never left half written.

| Option | What it does |
| --- | --- |
| `--check` | Says what the script would write, and writes nothing |
| `-h`, `--help` | Prints the help, which is the script's opening comment |

The script ends with one of three exit statuses:

- **0**: it wrote the file, or found Yeti-Boosted defined already. `--check` and `--help` end with 0 too.
- **1**: the file was not written, for one of these reasons:
  - The audio services gave no answer.
  - They listed no Yeti X, or more than one.
  - The Yeti X's name is unusual. A usual one ends in `.analog-stereo` or `.iec958-stereo`.
  - The file or its folder could not be made.
  - Its part `lib/settings.sh` could not be read.
- **2**: a wrong use. That is an unknown option, an extra argument or a run with `sudo`. So is a settings file with a problem.

In short: plug in the Yeti X, run the script once, then run `fix-audio.sh --yeti-boosted`.

---

## Configure

Two kinds of file fit the scripts to one computer and its owner. Both are optional, and git tracks neither:

- The [settings file](#the-settings-file) gives the computer's own values, such as its USB controller's address. It can also name the first day of the logs for a ticket. Four scripts read it.
- The [private files](#set-up-the-private-folder) hold the owner's own words, such as the account of the failures. Only `collect-usb-ticket-files.sh` reads them.

On the Oryx Pro, the scripts need no settings file.

### The Settings File

The scripts hold some of the Oryx Pro's own values. A settings file gives another computer's values in their place. It can also name the first day of the logs for a support ticket. It is `~/.config/local-hardware-diagnostic/settings.json`, outside this folder, so git never tracks it. The scripts look for it there alone.

The file holds one JSON object, with up to three settings. Any of them may be left out. Without one, the scripts use its default. Most defaults are the Oryx Pro's values:

| Setting | What it gives | Read by | Default |
| --- | --- | --- | --- |
| `usbController` | The PCI address of the USB controller to reset. `lspci -D` lists each controller's address | `restore-usb-controller.sh` | `0000:00:14.0` |
| `microphone.name` | The microphone's name, for the scripts' messages | `fix-audio.sh`, `create-yeti-boosted.sh` | `Yeti X` |
| `microphone.usbId` | Its USB ID, as `lsusb` lists it | `fix-audio.sh` | `046d:0aaf` |
| `microphone.sourcePrefix` | How its name starts among the audio services' microphones. `pactl list short sources` lists them | `fix-audio.sh`, `create-yeti-boosted.sh` | `alsa_input.usb-Blue_Microphones_Yeti_X` |
| `logsSince` | The [first day of the logs](#the-first-day-of-the-logs) for a ticket, as year, month and day | `collect-usb-ticket-files.sh` | 30 days before the run |

`microphone` needs all three of its keys. Yeti-Boosted keeps its own name, whichever microphone it carries. `settings/example.json` holds the Oryx Pro's values. It leaves out `logsSince`, whose day depends on the failures:

```json
{
  "usbController": "0000:00:14.0",
  "microphone": {
    "name": "Yeti X",
    "usbId": "046d:0aaf",
    "sourcePrefix": "alsa_input.usb-Blue_Microphones_Yeti_X"
  }
}
```

To start a settings file, copy the example, then change its values:

```bash
mkdir -p ~/.config/local-hardware-diagnostic
cp ~/code/local-hardware-diagnostic/settings/example.json ~/.config/local-hardware-diagnostic/settings.json
```

`lib/read-settings.js` checks the file against `settings/schema.json`, a JSON Schema. The npm package Ajv does the checking. So a settings file needs Node.js 24 or later, and `npm ci` in this folder. `lib/settings.sh` runs that check for each script that reads the file. It runs the first `node` on the `PATH`.

The check names every problem at once, on standard error. Each line starts with the file's full path, such as:

```text
…/settings.json → usbController must be a PCI address with its domain, in lowercase, such as 0000:00:14.0; it is "00:14.0"
```

Then the script stops with exit status 2, and changes nothing. A missing or old Node.js stops it the same way, with its own message. So does a missing Ajv. `--help` still works. Without the file, no script runs Node.js.

In short: copy the example, change its values, and run `npm ci` once.

### The First Day of the Logs

The system log can reach back for weeks. A ticket needs the stretch that holds the failures. It also needs some normal running before them, to compare against. `logsSince`, in the [settings file](#the-settings-file), names the first day of that stretch. `collect-usb-ticket-files.sh` reads it:

```json
{
  "logsSince": "2026-01-15"
}
```

In a file with other settings, it goes beside them. The day is written as year, month and day. The script collects from 00:00:00 on that day, in the laptop's local time. It collects the kernel's messages, and the lid, power-button and sleep events.

| The settings file | What the script does |
| --- | --- |
| Gives `logsSince` as a day the calendar has | Collects from that day on |
| Does not exist, or gives no `logsSince` | Collects from 30 days before the day it runs. It prints `No logsSince setting was found in`, the file's path and the first day. The 30 is `DEFAULT_DAYS_OF_LOGS`, set at the top of the script |
| Gives a `logsSince` that is not such a day, such as `2026-02-31` or `tomorrow` | Names the problem on standard error, and exits with status 2. It has then read no log and written no file |
| Has another problem, such as a misspelled setting | The same, naming each problem |

In short: name a day about a month before the first failure. Without it, the files hold the last 30 days.

### Set Up the Private Folder

`collect-usb-ticket-files.sh` reads one file that the owner writes: the [account of the failures](#the-account-of-the-failures). It belongs to the owner and the laptop, so it lives in `private/`, as `private/ticket-account.txt`. Git leaves that folder out. So nothing that git tracks names the owner or the computer. Nor does anything tracked tell when the laptop failed.

`.gitignore`, the file in which git reads what to leave out, lists `private/`. So git neither tracks its files nor sends them to a remote, such as GitHub. `private.example/` is tracked, and holds an example account. No other script reads `private/`.

A copy of this folder that comes from a remote has no `private/`. To make one, copy the example, then edit the copy:

```bash
cd ~/code/local-hardware-diagnostic
cp -r private.example private
```

`collect-usb-ticket-files.sh` looks for `private/` beside its own `bin/` folder. That holds wherever the script is run from. Without the folder, or without the account, the script still runs. It then says that no account could be read.

### The Account of the Failures

The logs show what the kernel saw, but not what the owner saw. They do not say what has been tried, or what is usually plugged in. A support engineer reads `README.txt` first, so it should say those things. `private/ticket-account.txt` is the owner's account of them, in plain text. The script copies it into `README.txt` word for word. It goes between the opening lines and the list of files. So the file holds the account alone: no comments and no settings. Bring it up to date after each failure, before running the script.

The example has four headings: `WHAT HAPPENS`, `WHEN IT HAPPENED`, `WHAT HAS BEEN TRIED` and `USUALLY CONNECTED`. Keep the last of them. With an account, `usb-devices.txt` says that `README.txt` lists what is usually connected.

When the file is missing, empty or unreadable, three things change:

- `README.txt` says `None was given with these files.`, under `THE ACCOUNT OF THE FAILURES`.
- `usb-devices.txt` leaves out its sentence about `README.txt`.
- The script prints `No account of the failures could be read from` and the file's path.

### Check Before a Push

Before a push, it is worth checking that the private files stay on the laptop. In a git repository of this folder, two commands show it:

```bash
git check-ignore -v private/ticket-account.txt   # prints the line of .gitignore that leaves it out
git ls-files private                             # prints nothing: git tracks no file in private/
```

`tests/gitignore.test.js` runs the first check for each kind of private file. It also checks that git does track `private.example/`.

---

## Where the Files Go

Four scripts save records of what they find, so the evidence outlasts the run. The fifth, `create-yeti-boosted.sh`, writes a setting file instead:

| Script | What it writes | Where |
| --- | --- | --- |
| `fix-audio.sh` | One log a run | `~/logs/audio/`, in files such as `2026-03-14-130544-fix-audio.txt` |
| `restore-usb-controller.sh` | The controller's state, before each reset | `~/logs/usb-evidence/`, in files such as `2026-03-14-1305-state-before-controller-reset.txt` |
| `collect-usb-ticket-files.sh` | One folder and one archive a run | The home folder, named for the maker, such as `system76-usb-ticket-2026-03-14-1305` |
| `diagnose-fans.sh` | One report a run | `~/logs/fans/`, in files such as `2026-03-14-130544-diagnose-fans.txt` |
| `create-yeti-boosted.sh` | One setting file, once | `~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf` |

Each record's name holds the run's date and time, in the laptop's local time. Inside the files, each line from the system log carries its own time. That time includes its offset from UTC.

The logs of `fix-audio.sh` hold lines from the system log. So do the collected files. Those lines carry the computer's name. A log from `fix-audio.sh` also names the apps that were using audio. A report from `diagnose-fans.sh` holds no line of the system log. It does name the apps and programs that were busy. The setting file holds the Yeti X's serial number, in the microphone's name. So read a file before sending it to anyone.

---

## Lint & Test

The checks are the tests and the lint. The tests run each script against stand-in commands, never against the laptop itself. So no test restarts the audio services, asks for `sudo` or resets the controller. Nor does any test read the laptop's sensors. [How the Tests Keep Clear of the Laptop](#how-the-tests-keep-clear-of-the-laptop) tells how.

The checks use only the tools that [Install the Checks' Tools](#install-the-checks-tools) sets up. `package.json` gives each check a name, which npm runs. Run them from this folder:

```bash
npm run check          # the whole gate: the lint, then every test
npm test               # every test, with the shell lint among them
npm run lint           # ShellCheck, Prettier's check and markdownlint
npm run lint:shell     # ShellCheck alone, on every script
npm run format:check   # Prettier alone: are the JavaScript and JSON in its format?
npm run lint:md        # markdownlint alone, on this README and docs/
npm run format         # rewrites the JavaScript and JSON in Prettier's format
```

Each runs a tool from `node_modules/`, or ShellCheck from the system. None borrows a tool from another project.

The tests check four things about each script: its exit status, and what it prints. They also check the commands it would have run, and the files it saves.

Three tests check the files themselves:

- `tests/shell-lint.test.js` checks each `.sh` file in `bin/`, `lib/` and `tests/stand-ins/`. Each must parse with `bash -n`, and pass ShellCheck with no finding. ShellCheck follows `bin/fix-audio.sh` and `bin/diagnose-fans.sh` into their parts. Its settings for that are in `.shellcheckrc`.
- `tests/file-length.test.js` checks the length of each `.sh` and `.js` file in `bin/`, `lib/` and `tests/`. None may have more than 500 lines of code ([Conventions of the Scripts](#conventions-of-the-scripts)).
- `tests/gitignore.test.js` checks that git leaves the private files out.

Two tests take 5 seconds each, on purpose. Each waits for a script to stop a stand-in that gives no answer. `fix-audio.sh` stops `lsusb -t`, and `diagnose-fans.sh` stops `system76-power profile`. Both stop it at their 5-second limit.

Two npm packages check the format. The JavaScript in `tests/` and `lib/` is in Prettier's default format. So is the JSON in `settings/`. A lint tool for Markdown, markdownlint, checks this README and the files in `docs/`. Its rules are in `.markdownlint-cli2.jsonc`, and they match LP Ranger's. LP Ranger is another of the owner's projects. `npm run format` fixes the JavaScript's format; markdownlint's findings are fixed by hand.

GitHub runs the same checks, as set up in `.github/workflows/ci.yml`. It runs them on each pull request to `main`, and on each push to `main`. One job runs on Node.js 24, and one on 26: `Check (Node 24)` and `Check (Node 26)`. Each job takes ShellCheck 0.12.0 from ShellCheck's own release, once its SHA-256 sum matches. GitHub can protect `main` with a rule that requires both jobs. A pull request then merges only once both pass, as in LP Ranger.

Before a push, run `npm run check`. It ends with exit status 0 only when every check passes.

---

## Development

### Layout

The folder holds these files, each with what it is for:

```text
local-hardware-diagnostic/
├── .github/
│   └── workflows/
│       └── ci.yml                       # The checks GitHub runs on each pull request to main
├── .gitignore                           # Leaves private/ and node_modules/ out of git
├── .markdownlint-cli2.jsonc             # markdownlint's rules, the same as LP Ranger's
├── .shellcheckrc                        # ShellCheck's settings: follow a script into its parts
├── LICENSE                              # The Apache License, Version 2.0
├── README.md
├── package.json                         # The npm packages, and the commands of the checks
├── package-lock.json                    # The exact version of every npm package
├── bin/
│   ├── collect-usb-ticket-files.sh      # Gathers logs and details for a support ticket
│   ├── create-yeti-boosted.sh           # Writes Yeti-Boosted's setting file, if missing
│   ├── diagnose-fans.sh                 # Says why the fans are running
│   ├── fix-audio.sh                     # Restarts the audio services and checks the Yeti X
│   └── restore-usb-controller.sh        # Resets the main USB controller
├── docs/
│   └── project-commands.md              # Every command, its options and an example
├── lib/                                 # The parts of the scripts that are files of their own
│   ├── diagnose-fans-explain.sh         # The report, its reasons and their wording
│   ├── diagnose-fans-read.sh            # Power, graphics, screens, lid and the system log
│   ├── diagnose-fans-sample.sh          # The sensors, and the counts of the processor's work
│   ├── fix-audio-check.sh               # The check of the microphone and its wording
│   ├── fix-audio-usb.sh                 # The list of USB devices and the USB report
│   ├── read-settings.js                 # Checks the settings file against its schema, with Ajv
│   └── settings.sh                      # Reads the settings file, for four scripts
├── node_modules/                        # The npm packages, from npm ci, which git leaves out
├── private/                             # One computer's private files, which git leaves out
│   └── ticket-account.txt               # The owner's account of the failures
├── private.example/                     # An example of each private file a script reads
│   └── ticket-account.txt
├── settings/
│   ├── example.json                     # A settings file with the Oryx Pro's values
│   └── schema.json                      # The JSON Schema that a settings file must meet
└── tests/
    ├── collect-usb-ticket-files.test.js # collect-usb-ticket-files.sh: logsSince, the account, the names
    ├── create-yeti-boosted.test.js      # create-yeti-boosted.sh: when it writes, and what
    ├── diagnose-fans.test.js            # diagnose-fans.sh: options, its parts, what it asks, the report
    ├── diagnose-fans-reasons.test.js    # diagnose-fans.sh: what it measured, and its reasons
    ├── file-length.test.js              # That no file has more than 500 lines of code
    ├── fix-audio.test.js                # fix-audio.sh: options, its parts, the repair, the log
    ├── fix-audio-boosted.test.js        # fix-audio.sh: the repair with --yeti-boosted
    ├── fix-audio-settings.test.js       # fix-audio.sh: with a settings file
    ├── fix-audio-usb-report.test.js     # fix-audio.sh: what it says about USB
    ├── gitignore.test.js                # That git leaves the private files out
    ├── restore-usb-controller.test.js   # restore-usb-controller.sh: when it resets, and when not
    ├── restore-usb-controller-wait.test.js # restore-usb-controller.sh: after the reset
    ├── settings.test.js                 # read-settings.js and settings.sh: the settings file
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

Each file in this project has at most 500 lines of code. `fix-audio.sh` would pass that limit as one file. So it is in three files: the script in `bin/`, and two parts in `lib/`. The script reads the parts in when it runs. It also reads `lib/settings.sh`, which two other scripts share.

| File | What it holds |
| --- | --- |
| `bin/fix-audio.sh` | The help, every constant, the time limits and the log. The restart, and what it says when the check fails. The choice of default microphone, the apps to reopen, and `main` |
| `lib/fix-audio-check.sh` | The check of the microphone: listening to it and, with `--yeti-boosted`, finding what feeds Yeti-Boosted. The one word for what the check finds, and the sentences that explain it |
| `lib/fix-audio-usb.sh` | The list of USB devices, and the [USB report](#the-usb-report) made from the kernel's messages |

`main` reads the options, and refuses a wrong use. Only then does it read the parts in, through the function `load_parts`. `load_parts` finds `lib/` beside the `bin/` folder that holds the script's file. It follows a link to that file with `readlink -f`. So the working folder, and the path used to run it, make no difference. When a part cannot be read, `main` ends with exit status 1. Then `main` reads the settings file, through `apply_settings`. A problem there ends it with exit status 2. In both cases, nothing has been saved or restarted.

A part only declares functions, so reading it in runs nothing. It declares no constant: every constant is at the top of `bin/fix-audio.sh`. A part's functions use those constants and the script's function `bounded`. So they work only once that script has read them in.

ShellCheck, by default, checks each file on its own. `.shellcheckrc` holds two settings that let it follow `source`:

- `external-sources=true` lets it open a file that a script reads in with `source`.
- `source-path=SCRIPTDIR` has it look for that file from the checked script's folder.

A comment above each `source` line in `load_parts` gives the part's path from `bin/`. So ShellCheck sees that a part uses a constant the script declares, such as `YETI_USB_ID`. Without that, it would report the constant as unused.

In short, `bin/` holds the script and its constants, and `lib/` holds functions only.

### The Files of diagnose-fans.sh

`diagnose-fans.sh` is split the same way, for the same reason. It is in four files: the script in `bin/`, and three parts in `lib/`. Its own `load_parts` reads them in, as in `fix-audio.sh`.

| File | What it holds |
| --- | --- |
| `bin/diagnose-fans.sh` | The help, every constant, the time limits and the report's file. The watch itself, and `main` |
| `lib/diagnose-fans-sample.sh` | Finding the sensors, and reading them once a second. The counts of the processor's time, of each control group and of each process. The disks' counts, and the time heat slowed the processor. What those counts come to over the watch |
| `lib/diagnose-fans-read.sh` | What the script reads once, after the watch: the power profile and the processor's settings. The graphics mode, the NVIDIA card and the screens. The charger, the battery, the lid and the system log |
| `lib/diagnose-fans-explain.sh` | The report: the sections of what was measured. The reasons, with their scores and what could help |

The parts pass on what they find as lines of text, one fact a line. A fact line holds a kind, such as `fan` or `gpu`, then its values. Tabs separate the values. `lib/diagnose-fans-explain.sh` reads only those lines, never the system. So the report's wording can change without changing what is measured.

As in `fix-audio.sh`, a part only declares functions. It uses the constants and the function `bounded` of `bin/diagnose-fans.sh`. The script reads the system's files at paths held in two variables. They are `PROC_ROOT` and `SYS_ROOT`, variables rather than constants. So a test can point them at a [made-up laptop](#how-the-tests-keep-clear-of-the-laptop).

### Conventions of the Scripts

The scripts follow shared conventions, so each works and reads like the others. Four scripts share these: `fix-audio.sh`, `restore-usb-controller.sh`, `diagnose-fans.sh` and `create-yeti-boosted.sh`. A new script follows them too:

- **The opening comment is the help.** `--help` and `-h` print it, so the two cannot differ. It leads with what the script is for, then when to use it. Then come what it does, how to run it, its options and its exit codes.
- **Exit status 0, 1 or 2.** 0 means the script did its work, or had none to do. 1 means it could not, and 2 means a wrong use. A wrong use is an unknown option, or a run with `sudo`. So is a settings file with a problem. Messages about a wrong use go to standard error.
- **A value that differs between computers or owners is a setting.** The script holds a default, most often the Oryx Pro's value. The [settings file](#the-settings-file) can replace it. `lib/settings.sh` reads the file, and `settings/schema.json` says what it may hold. A new setting goes into the schema, with a refusal's words in its `description`.
- **A command that reads a USB device has a time limit.** A USB device that does not answer makes such a command wait. `diagnose-fans.sh` limits every command that asks the system something, for the same reason. `create-yeti-boosted.sh` limits its question to the audio services.
- **Records go under `~/logs/`.** Each kind goes in its own folder, in files named for the date and time. `create-yeti-boosted.sh` keeps no record. Its one file goes where PipeWire reads its settings.
- **`main` runs only when the script is run.** Read in with `source`, the file runs no command. A test checks this for `fix-audio.sh`, `diagnose-fans.sh` and `create-yeti-boosted.sh`. It also checks each part of the first two.
- **Each script passes ShellCheck with no finding, and has tests.** The tests run it against stand-in commands.
- **No file has more than 500 lines of code.** Lines of code are lines that are neither blank nor wholly a comment. This is LP Ranger's limit. It holds for each `.sh` and `.js` file under `bin/`, `lib/` and `tests/`. A script that would pass it keeps its `main` in `bin/`. Some of its functions move into a file in `lib/`, named for the script. Code is never packed into fewer lines to fit. `tests/file-length.test.js` checks the limit.

`collect-usb-ticket-files.sh` differs in four ways:

- It takes no options.
- It gives its commands no time limit.
- It writes to the home folder, not to `~/logs/`.
- It has no `main`, so it runs when it is read in.

Its tests cover how it reads `logsSince` and the account. They also cover how it names the laptop. They do not cover what it picks out of the logs.

The form of the tests and of this README follows LP Ranger's conventions. Those are in its `CLAUDE.md` and `docs/claude/`. Tests run on Node's test runner, each file with a JSDoc header. The README leads each topic with its context, and describes the scripts as they are.

### How the Tests Keep Clear of the Laptop

The scripts act on the laptop itself. They restart its audio services and reset its USB controller. So a test must never run their commands for real. Nor could a test check numbers read from the computer's own sensors. Those change from one second to the next.

So each test runs a script in a sandbox, made by `tests/helpers/sandbox.js`. A sandbox is a folder in the system's temp directory. Its name is `local-hardware-diagnostic-test-`, the test's purpose and a random ending. It holds three folders:

- **`stub/`** holds a launcher for each command the test stands in for. Examples are `systemctl`, `sudo` and `pactl`. Each launcher runs `tests/stand-ins/commands.sh`, which plays the command. It records the command's name and arguments in one file. So a test can say what the script would have run. It answers from fixtures, which are files of made-up output. The stand-in for `sudo` records what it was given to write, and writes nothing.
- **`real/`** holds links to the system tools that the script and the stand-ins need. Each reads and writes only the files it is given, like `awk`, `mkdir` and `timeout`. They come from `/usr/bin`, `/bin`, `/usr/sbin` and `/sbin`, never from the developer's `PATH`. The one exception is `node`: the sandbox links the Node.js that runs the tests. The system's own may be too old to read a settings file. The sandbox refuses to link a command that can change the laptop. It also refuses one that reads its devices, audio services or system log. The same goes for its power settings and its NVIDIA card. Examples are `sudo`, `systemctl`, `pactl`, `journalctl` and `nvidia-smi`.
- **`home/`** is what the script sees as the home folder. So its logs land there, and never in the owner's `~/logs/`. A test can write a settings file there. So no test reads the owner's own settings file.

The script runs with a `PATH` of `stub/` and `real/`, and nothing else. A command in neither is not found. The script then fails where the test can see it. In every sandbox the clock reads 2026-03-14 13:05:44 UTC, a made-up moment. So a script names its files the same way in each run. Every sandbox is removed when the test process exits.

The tests of `fix-audio.sh` describe the audio services twice, as two scenes. One holds before the restart, and one after it (`tests/helpers/audio-scene.js`). The stand-in for `systemctl` moves a run to the second scene at one call only. That call is exactly the restart command of step 2. Every run that helper makes fails its test if the script ran `sudo`.

`fix-audio.sh` looks for `lib/` beside its own `bin/` folder. Its tests run the script where it is, so it reads its real parts. Those parts only declare functions. One test runs it by a bare file name, through a link in the sandbox. Two others run a copy of its one file, in a `bin/` folder without `lib/`.

`collect-usb-ticket-files.sh` looks for `private/` and `lib/` beside its own `bin/` folder. So its tests run a copy of it, in a `project/bin/` folder in the sandbox. A made-up `project/private/` sits beside it. So the owner's own `private/` is never read. `project/lib/` there is a link to the project's own `lib/`.

`restore-usb-controller.sh` reads the list of USB devices from the system's own files. It keeps their paths in two variables, `pci_devices` and `usb_devices`. A test cannot make the computer's own devices come and go. So each test whose run reaches that list gives the script a made-up one. That list comes from `tests/helpers/usb-scene.js`. A small script in the sandbox reads `restore-usb-controller.sh` in with `source`. It points the two variables at made-up folders, and calls the script's `main`. The script's own last lines call `main` the same way.

The made-up list changes as the test directs. The stand-in for `sleep` returns at once, but counts the seconds it was asked for. After the reset's second write, it changes the list at the seconds a test names. So the tests check the wait for the devices without waiting a real second. The kernel log grows in the same way. At the second write, the stand-in for `sudo` adds the controller's start to it. A test can name more lines for any second after that. A test can also make the wait for the device manager take some seconds. So the tests also check a controller that fails again during the wait. The script's other tests run its file itself, and none reaches the list.

Four tests of `restore-usb-controller.sh` run a copy of it instead. The copy has another address in its line `controller=`. Two more tests give another address in a settings file. Their kernel logs also name the first address. So they check that the script acts only on the address it was given. Another test checks that no other line of its code names `00:14`.

`diagnose-fans.sh` reads the laptop's processes, counters and sensors from the system's own files. Those are under `/proc` and `/sys`, at paths held in `PROC_ROOT` and `SYS_ROOT`. Each test whose run reaches them gives the script a made-up laptop. A scene in `tests/helpers/fan-scene.js` describes that laptop. `tests/helpers/fan-laptop.js` writes two copies of its files from the scene. One copy is for the start of the watch, and one for its end. A link points at the first. A small script in the sandbox reads `diagnose-fans.sh` in with `source`. It points the two variables through the link, and calls the script's `main`. The stand-in for `sleep` returns at once, and points the link at the end's copy. So a watch of 20 seconds takes no real second.

Each figure in the report can be worked out by hand from the scene. So the tests compare the report's sections line by line. The stand-ins for `system76-power`, `powerprofilesctl`, `nvidia-smi` and `journalctl` answer from the scene. The one for `system76-power` answers only `profile` and `graphics`, and refuses anything else. The one for `powerprofilesctl` answers only `get`. The scene also holds made-up secrets, which must never reach the report:

- a computer's name and a file's path, in its system log;
- a terminal tab's ID, in a control group;
- a device's serial number, in a sensor's name.

A test checks that none of them appears.

`create-yeti-boosted.sh` writes in the home folder, and asks `pactl` for the microphones. Its tests give it the sandbox's `home/`, either empty or holding a test's file. The stand-in for `pactl` lists the microphones that the test names. So no test asks the real audio services, or touches the owner's setting file. Two tests also write a settings file that names another microphone.

`collect-usb-ticket-files.sh` names the maker and the model from the firmware's files. Its tests run a copy whose line `DMI_FOLDER=` points at a made-up table. So the names are the same on every computer.

One thing still comes from the laptop, read-only. `collect-usb-ticket-files.sh` copies the operating system and the kernel's options into `system.txt`. It reads them from the system's own files. No test checks those lines, and the file is removed with the sandbox.

In short, each test sees stand-ins and made-up files, with that one read-only exception.

---

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) for the full text.
