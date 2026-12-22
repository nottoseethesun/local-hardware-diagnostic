#!/bin/bash
#
# commands.sh
#
# Stands in, in tests, for the commands that this project's scripts run
# and that a test must keep away from the laptop: the ones that restart
# the audio services, ask for sudo, or read the laptop's own devices,
# audio services, system log, clock, name, package history, power
# settings and NVIDIA card.
#
# A sandbox (tests/helpers/sandbox.js) puts one launcher per command in
# its stub/ folder, named for the command, and the launcher runs this
# file with the command's name in ${PLAYS}, which decides the command it
# plays. Each run first appends the name and the arguments to the file
# ${STUB_CALLS}, so that a test can say what the script under test would
# have run.
#
# What a command answers comes from fixtures, files named for what they
# hold: the test's own copy in the sandbox folder ${SANDBOX} when it
# wrote one, or else the shared copy in ${FIXTURES}, tests/fixtures/.
# The audio commands answer from the fixtures of one of two phases:
# "before" until the stand-in for systemctl has restarted the audio
# services, and "after" from then on.
#
# A test changes how a command behaves by writing a marker, an empty
# file, into the sandbox folder:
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
# watch: ${SANDBOX}/fan-now, a link to fan-before/, which holds the
# laptop's /proc and /sys files at the start of the watch. The stand-in
# for sleep, which returns at once, points the link at fan-after/, the
# same files at the end of the watch, when the test wrote that folder.
#
# The tests of bin/restore-usb-controller.sh give that script a made-up
# list of USB devices: ${SANDBOX}/usb-now, a link to a folder that holds
# one folder per device. A test that has the list change after the reset
# writes a folder for each second at which it changes,
# ${SANDBOX}/usb-after-reset/<seconds>. The stand-in for sudo points the
# link at the folder for second 0 when it is asked to write to .../bind.
# From then on the stand-in for sleep, which returns at once, adds up the
# seconds it is asked to sleep and points the link at the folder for
# that second, when the test wrote one.
#
# The kernel log grows after the reset in the same way. The write to
# .../bind adds the line of the controller's start to it, as the kernel
# does. A test that has the kernel log more after the reset writes the
# lines for each second at which it does, in the file
# ${SANDBOX}/kernel-after-reset/<seconds>. A test can also have the wait
# for the device manager, "udevadm settle", take some seconds, by writing
# their number into ${SANDBOX}/settle-seconds: the seconds then go by one
# at a time, as they do for sleep.

set -u

# Prints a fixture by name, or nothing when neither the sandbox nor the
# shared folder has one.
fixture() {
  if [ -e "${SANDBOX}/$1" ]; then
    cat "${SANDBOX}/$1"
  elif [ -e "${FIXTURES}/$1" ]; then
    cat "${FIXTURES}/$1"
  fi
}

# Prints the phase the run is in: "before" or "after" the restart of the
# audio services.
phase() {
  if [ -e "${SANDBOX}/restarted" ]; then
    echo after
  else
    echo before
  fi
}

# Records that $1 seconds have gone by since the reset. Points the
# made-up list of USB devices at the folder for that second when the test
# wrote one, and adds to the kernel log the lines for that second when
# the test wrote some. Both stay as they were when there is none.
usb_moment() {
  if [ -d "${SANDBOX}/usb-after-reset/$1" ]; then
    ln -sfn "usb-after-reset/$1" "${SANDBOX}/usb-now"
  fi
  if [ -e "${SANDBOX}/kernel-after-reset/$1" ]; then
    cat "${SANDBOX}/kernel-after-reset/$1" >> "${SANDBOX}/kernel-since-reset"
  fi
  echo "$1" > "${SANDBOX}/usb-seconds"
}

# Lets $1 seconds go by since the reset, one at a time, so that each
# second's changes are made in turn. Does nothing before the reset, or
# when $1 is empty.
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
# call with -d converts a date that the script names, which reads no
# clock, so the real date answers it, in UTC.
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

# The system log: one start of the computer for "--list-boots", the
# audio services' messages for "--user", the lid and sleep events for
# "-u systemd-logind", every program's messages for "--since=-10min",
# and the kernel's messages for anything else: the fixture, then what the
# kernel has logged since a reset of the controller.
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

# The USB device list, which can hang as it does while a hub holds a
# device's lock.
play_lsusb() {
  if [ "${1:-}" = -t ] && [ -e "${SANDBOX}/lsusb-tree-hangs" ]; then
    exec "${REAL_SLEEP}" 60
  fi
  echo "Bus 001 Device 032: ID 046d:0aaf Blue Microphones Yeti X"
}

# The audio services, as pactl shows them.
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
    "get-source-mute yeti_boosted") fixture "mute.$(phase)" ;;
    "set-default-source yeti_boosted") [ ! -e "${SANDBOX}/fail-set-default" ] ;;
    *)
      echo "The stand-in for pactl has no answer for: $*" >&2
      return 64
      ;;
  esac
}

# A microphone: the sound fixture for the device asked for, as raw
# samples, or no data when the test wrote none.
play_parec() {
  local word device=""
  for word in "$@"; do
    case "${word}" in
      --device=*) device="${word#--device=}" ;;
    esac
  done
  fixture "sound.${device}.$(phase)"
}

# NVIDIA's tool for its cards: the card's state for --query-gpu, and the
# programs using the card for pmon.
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

# sleep: returns at once. It moves a made-up laptop to the end of the
# watch, when the test wrote one. After a USB reset, it lets the seconds
# it was asked to sleep go by for the made-up devices and kernel log.
play_sleep() {
  if [ -d "${SANDBOX}/fan-after" ]; then
    ln -sfn fan-after "${SANDBOX}/fan-now"
  fi
  pass_seconds "$1"
}

# System76's power tool: the power profile and the graphics mode, as it
# prints them when asked with no setting. Asked anything else, such as to
# set a profile, it changes nothing and fails, so the test sees the call.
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

# sudo: records what it was given to write, and runs nothing. A write to
# .../bind is the reset. So it adds the line of the controller's start to
# the kernel log, and starts the seconds by which the made-up devices and
# kernel log change after the reset.
play_sudo() {
  printf '%s\n' "sudo was given: $(cat)" >> "${STUB_CALLS}"
  case "$*" in
    *unbind) [ ! -e "${SANDBOX}/fail-unbind" ] ;;
    *bind)
      if [ -e "${SANDBOX}/fail-bind" ]; then
        return 1
      fi
      echo "xhci_hcd 0000:00:14.0: xHCI Host Controller" > "${SANDBOX}/kernel-since-reset"
      usb_moment 0
      ;;
  esac
}

# The restart of the audio services, which moves the run to its "after"
# phase. Asked whether a sleep unit is enabled, it answers that the unit
# is masked.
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

# The device manager: its records for "info". On "settle" it has nothing
# to wait for, and returns at once, after letting go by the seconds the
# test gave for it, if any.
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
