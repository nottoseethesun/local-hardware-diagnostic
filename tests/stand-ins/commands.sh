#!/bin/bash
#
# commands.sh
#
# The tests run this project's scripts in a sandbox that
# tests/helpers/sandbox.js makes. There this file plays each command that
# a test keeps from the laptop. Some would change the laptop, such as
# sudo, and systemctl, which restarts the audio services. The rest read
# the computer's own state, which each test sets for itself:
#   - its devices, audio services and microphones;
#   - its system log, clock, name, uptime and package history;
#   - its power settings and NVIDIA card;
#   - the ID of the user who runs the script.
# It also plays sleep, which returns at once, so that no test waits for
# it.
#
# The sandbox puts a launcher named for each command in its stub/
# folder. The launcher runs this file, with the command's name in
# ${PLAYS}. Each run first appends that name and the call's arguments to
# the file ${STUB_CALLS}. So a test can tell what the script under test
# would have run.
#
# Many answers come from fixtures, files named for what they hold. The
# test's own copy, in the sandbox folder ${SANDBOX}, comes first. Else
# the shared copy in ${FIXTURES}, tests/fixtures/, answers. The other
# answers are written in this file, such as the clock's.
#
# The audio commands answer from the fixtures of one of two phases. The
# phase is "before" until systemctl is asked to restart the audio
# services. From then on it is "after", even when the restart fails.
#
# A test can also make a command fail or hang. It writes a marker, an
# empty file, into the sandbox folder:
#   no-service.<phase>   pactl fails, as when the audio services give no
#                        answer
#   fail-restart         systemctl fails
#   fail-set-default     pactl cannot set the default microphone
#   lsusb-tree-hangs     "lsusb -t" gives no answer for 60 seconds
#   no-device-manager    "udevadm info" fails
#   no-kernel-log        journalctl fails when asked for kernel messages
#   fail-unbind          sudo fails when asked to write to .../unbind
#   fail-bind            sudo fails when asked to write to .../bind
#   no-journal           journalctl fails when asked for the last 10
#                        minutes of the system log
#   power-profile-hangs  "system76-power profile" gives no answer for 60
#                        seconds
#
# The tests of bin/diagnose-fans.sh give that script a made-up laptop to
# watch. Its /proc and /sys files for the start of the watch are in
# fan-before/. Those for its end are in fan-after/. The script reads them
# through ${SANDBOX}/fan-now, a link to fan-before/. The stand-in for
# sleep points that link at fan-after/, when the test wrote that folder.
#
# The tests of bin/restore-usb-controller.sh give it made-up USB devices
# and a kernel log. Both can change after the reset, second by second, as
# the script waits. The devices are in ${SANDBOX}/usb-now, a link to a
# folder with one folder per device. The kernel log is the fixture, then
# what the kernel logged since the reset. For each second at which they
# change, a test writes that second's devices or lines. The devices go in
# the folder ${SANDBOX}/usb-after-reset/<seconds>, and the lines in the
# file ${SANDBOX}/kernel-after-reset/<seconds>.
#
# The stand-in for sudo plays the reset, on a write to .../bind. It adds
# the line of the controller's start to the kernel log. Then it makes the
# changes of second 0. From then on, each sleep lets its seconds go by,
# one at a time. Each second brings its own changes. The wait for the
# device manager, "udevadm settle", can take seconds too. A test writes
# their number into ${SANDBOX}/settle-seconds.
#
# In short, a test sets the scene with fixtures, markers and folders. It
# then reads back the script's calls to the stand-ins, from
# ${STUB_CALLS}.

set -u

# Prints the fixture named $1, the sandbox's copy first, else the shared
# one. Prints nothing when neither folder has it.
fixture() {
  if [ -e "${SANDBOX}/$1" ]; then
    cat "${SANDBOX}/$1"
  elif [ -e "${FIXTURES}/$1" ]; then
    cat "${FIXTURES}/$1"
  fi
}

# The run's phase, for the audio commands. Prints "after" once systemctl
# was asked to restart the audio services, else "before".
phase() {
  if [ -e "${SANDBOX}/restarted" ]; then
    echo after
  else
    echo before
  fi
}

# One second of the made-up time after a USB reset: second $1. It
# records the second, and makes the changes the test wrote for it. The
# made-up list of USB devices moves to that second's folder. The kernel
# log gains that second's lines. Each happens only when the test wrote
# it.
usb_moment() {
  if [ -d "${SANDBOX}/usb-after-reset/$1" ]; then
    ln -sfn "usb-after-reset/$1" "${SANDBOX}/usb-now"
  fi
  if [ -e "${SANDBOX}/kernel-after-reset/$1" ]; then
    cat "${SANDBOX}/kernel-after-reset/$1" >> "${SANDBOX}/kernel-since-reset"
  fi
  echo "$1" > "${SANDBOX}/usb-seconds"
}

# Lets $1 seconds of the made-up time go by, for sleep or "udevadm
# settle". They go one at a time, so each second's changes are made in
# turn. Does nothing before the reset, or when $1 is empty.
pass_seconds() {
  local now count="${1:-0}"
  [ -e "${SANDBOX}/usb-seconds" ] || return 0
  now="$(cat "${SANDBOX}/usb-seconds")"
  while [ "${count}" -gt 0 ]; do
    now=$((now + 1))
    usb_moment "${now}"
    count=$((count - 1))
  done
}

# The clock: every format the scripts ask for, at one fixed moment. A
# call with -d converts a date the script names, and reads no clock. So
# the real date answers it, in UTC.
play_date() {
  if [ "${1:-}" = -d ]; then
    TZ=UTC exec "${REAL_DATE}" "$@"
  fi
  case "$*" in
    "+%F") echo "2026-03-14" ;;
    "+%F %T") echo "2026-03-14 13:05:44" ;;
    "+%F %T %Z") echo "2026-03-14 13:05:44 UTC" ;;
    "+%Y-%m-%d-%H%M") echo "2026-03-14-1305" ;;
    "+%Y-%m-%d %H:%M %Z") echo "2026-03-14 13:05 UTC" ;;
    "+%B %-d, %Y at %-I:%M %p %Z") echo "March 14, 2026 at 1:05 PM UTC" ;;
    *)
      echo "The stand-in for date has no answer for: $*" >&2
      return 64
      ;;
  esac
}

# The system log. It answers by the first of these that the call holds:
#   --list-boots        one start of the computer
#   --user              the audio services' messages
#   -u systemd-logind   the lid and sleep events
#   --since=-10min      the last 10 minutes of every program's messages
#   anything else       the kernel's messages, then those since a USB
#                       reset
play_journalctl() {
  case "$*" in
    *--list-boots*) echo " 0 0123456789abcdef0123456789abcdef Thu 2026-03-12 03:00:01 UTC—Sat 2026-03-14 13:05:44 UTC" ;;
    *--user*) fixture audio.log ;;
    *"-u systemd-logind"*) fixture logind.log ;;
    *--since=-10min*)
      if [ -e "${SANDBOX}/no-journal" ]; then
        return 1
      fi
      fixture journal-recent.log
      ;;
    *)
      if [ -e "${SANDBOX}/no-kernel-log" ]; then
        return 1
      fi
      fixture kernel.log
      if [ -e "${SANDBOX}/kernel-since-reset" ]; then
        cat "${SANDBOX}/kernel-since-reset"
      fi
      ;;
  esac
}

# The USB device list, which holds one microphone, the Yeti X. With a
# marker, "lsusb -t" hangs for 60 seconds. The real one can hang so while
# a hub holds a device's lock.
play_lsusb() {
  if [ "${1:-}" = -t ] && [ -e "${SANDBOX}/lsusb-tree-hangs" ]; then
    exec "${REAL_SLEEP}" 60
  fi
  echo "Bus 001 Device 032: ID 046d:0aaf Blue Microphones Yeti X"
}

# The audio services, as pactl shows them. The scene says whether the
# microphone checked is muted. So pactl gives that answer for any
# microphone.
play_pactl() {
  if [ -e "${SANDBOX}/no-service.$(phase)" ]; then
    echo "Connection failure: Connection refused" >&2
    return 1
  fi
  case "$*" in
    "list short sources") fixture "sources.$(phase)" ;;
    "list short sinks") printf '55\talsa_output.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED\n' ;;
    "list clients") fixture pactl-clients.txt ;;
    "list source-outputs") fixture pactl-source-outputs.txt ;;
    "list cards") fixture pactl-cards.txt ;;
    "get-default-source") echo yeti_boosted ;;
    "get-source-mute "?*) fixture "mute.$(phase)" ;;
    "set-default-source "?*) [ ! -e "${SANDBOX}/fail-set-default" ] ;;
    *)
      echo "The stand-in for pactl has no answer for: $*" >&2
      return 64
      ;;
  esac
}

# A microphone: the sound fixture for the device asked for, as raw
# samples. With no fixture, it gives no data.
play_parec() {
  local word device=""
  for word in "$@"; do
    case "${word}" in
      --device=*) device="${word#--device=}" ;;
    esac
  done
  fixture "sound.${device}.$(phase)"
}

# NVIDIA's tool for its cards. It gives the card's state for
# --query-gpu, and the programs using it for pmon.
play_nvidia_smi() {
  case "${1:-}" in
    --query-gpu=*) fixture nvidia-smi-query.txt ;;
    pmon) fixture nvidia-smi-pmon.txt ;;
    *)
      echo "The stand-in for nvidia-smi has no answer for: $*" >&2
      return 64
      ;;
  esac
}

# sleep, which returns at once. It points fan-now at fan-after/, when the
# test wrote that folder. After a USB reset, it lets the seconds asked
# for go by.
play_sleep() {
  if [ -d "${SANDBOX}/fan-after" ]; then
    ln -sfn fan-after "${SANDBOX}/fan-now"
  fi
  pass_seconds "$1"
}

# The tool of Ubuntu's power profiles. Asked with "get", it prints the
# profile. Asked anything else, such as to set one, it changes nothing
# and fails.
play_powerprofilesctl() {
  case "$*" in
    get) fixture powerprofilesctl-get.txt ;;
    *)
      echo "The stand-in for powerprofilesctl changes nothing, and was asked: $*" >&2
      return 64
      ;;
  esac
}

# System76's power tool. Asked with no setting, it prints the power
# profile or the graphics mode. Asked anything else, such as to set a
# profile, it changes nothing and fails.
play_system76_power() {
  case "$*" in
    profile)
      if [ -e "${SANDBOX}/power-profile-hangs" ]; then
        exec "${REAL_SLEEP}" 60
      fi
      fixture system76-power-profile.txt
      ;;
    graphics) fixture system76-power-graphics.txt ;;
    *)
      echo "The stand-in for system76-power changes nothing, and was asked: $*" >&2
      return 64
      ;;
  esac
}

# sudo, which runs nothing. It records what it was given to write, on the
# line after the call. A write to .../bind is the USB reset. So it adds
# the start of the controller it was given to the kernel log. Then it
# starts the made-up time, at second 0. With a marker, a write to
# .../unbind or .../bind fails.
play_sudo() {
  local given
  given="$(cat)"
  printf '%s\n' "sudo was given: ${given}" >> "${STUB_CALLS}"
  case "$*" in
    *unbind) [ ! -e "${SANDBOX}/fail-unbind" ] ;;
    *bind)
      if [ -e "${SANDBOX}/fail-bind" ]; then
        return 1
      fi
      echo "xhci_hcd ${given}: xHCI Host Controller" > "${SANDBOX}/kernel-since-reset"
      usb_moment 0
      ;;
  esac
}

# systemctl. Asked to restart the audio services, it moves the run to its
# "after" phase. Asked whether a unit is enabled, it answers "masked",
# whatever the unit. Other calls do nothing. With the marker fail-restart,
# every call but is-enabled fails. A failed restart still moves the run to
# "after".
play_systemctl() {
  if [ "${1:-}" = is-enabled ]; then
    echo masked
    return 0
  fi
  if [ "$*" = "--user restart wireplumber pipewire pipewire-pulse" ]; then
    : > "${SANDBOX}/restarted"
  fi
  if [ -e "${SANDBOX}/fail-restart" ]; then
    echo "Failed to restart pipewire.service: Unit pipewire.service not found." >&2
    return 1
  fi
}

# The device manager. For "info", it prints its records, from a fixture.
# On "settle", it lets go by the seconds the test gave for it, if any.
# Other calls do nothing.
play_udevadm() {
  if [ "${1:-}" = settle ]; then
    pass_seconds "$(fixture settle-seconds)"
    return 0
  fi
  if [ "${1:-}" != info ]; then
    return 0
  fi
  if [ -e "${SANDBOX}/no-device-manager" ]; then
    return 1
  fi
  fixture udev-export-db.txt
}

# The computer's name for "-n", and its name and kernel for anything else.
play_uname() {
  if [ "${1:-}" = -n ]; then
    echo laptop
  else
    echo "Linux laptop 7.2.15-generic #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux"
  fi
}

# Records the call, then plays the command ${PLAYS} names.
main() {
  local name="${PLAYS}"
  printf '%s\n' "${name}${*:+ $*}" >> "${STUB_CALLS}"
  case "${name}" in
    date) play_date "$@" ;;
    id) echo "${STUB_UID:-1000}" ;;
    journalctl) play_journalctl "$@" ;;
    lspci) echo "00:14.0 USB controller: Intel Corporation Raptor Lake USB 3.2 Gen 2x2 (20 Gb/s) XHCI Host Controller" ;;
    lsusb) play_lsusb "$@" ;;
    nvidia-smi) play_nvidia_smi "$@" ;;
    pactl) play_pactl "$@" ;;
    parec) play_parec "$@" ;;
    powerprofilesctl) play_powerprofilesctl "$@" ;;
    pw-link) fixture "links.$(phase)" ;;
    sleep) play_sleep "$@" ;;
    sudo) play_sudo "$@" ;;
    system76-power) play_system76_power "$@" ;;
    systemctl) play_systemctl "$@" ;;
    udevadm) play_udevadm "$@" ;;
    uname) play_uname "$@" ;;
    uptime) echo " 13:05:44 up 2 days,  7:30,  1 user,  load average: 0.10, 0.20, 0.30" ;;
    wpctl) echo "PipeWire 'pipewire-0' [1.0.3]" ;;
    zgrep) echo "2026-02-03 09:12:44 install linux-image-7.2.15-generic:amd64 <none> 7.2.15" ;;
    *)
      echo "commands.sh was run as ${name}, a command it does not play." >&2
      return 64
      ;;
  esac
}

main "$@"
exit $?
