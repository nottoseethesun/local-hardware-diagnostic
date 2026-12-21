#!/usr/bin/env bash
#
# fix-audio.sh
#
# Gets the Yeti X microphone working again after it goes silent, and
# keeps a record of what the system looked like when it did.
#
# WHEN TO USE IT
#
# The Yeti X sometimes goes silent while Settings still lists it. Apps
# use it through "Yeti-Boosted", the louder copy of the Yeti that is the
# default microphone. Run this when Yeti-Boosted has gone silent.
#
# WHAT IT DOES
#
# 1. It saves a log in ~/logs/audio/, named for the local date and time
#    at which it started. The log holds the kernel's and the audio
#    services' messages from the last three hours, the USB devices, the
#    audio devices and how they connect, the programs using audio, and
#    the microphone levels.
# 2. It restarts the audio services:
#      systemctl --user restart wireplumber pipewire pipewire-pulse
# 3. It waits up to 15 seconds for the microphones to come back, then
#    checks Yeti-Boosted. The Yeti X itself must be feeding it, and it
#    must pick up sound. If so, the script makes Yeti-Boosted the default
#    microphone. If not, it says what is wrong. When the Yeti X gives no
#    microphone or no sound, it also says what the kernel log shows about
#    USB, the likely cause.
# 4. It lists the apps to close completely and open again. An app that
#    was connected to the audio services before the restart has lost
#    every microphone until then.
#
# Yeti-Boosted keeps giving sound when the Yeti X is gone, because the
# audio services then feed it from another microphone, such as the
# webcam's. So sound alone does not show that the Yeti X works, and step
# 3 checks what feeds Yeti-Boosted.
#
# To measure levels, the script listens to Yeti-Boosted and to the Yeti X
# for 2 seconds each, before the restart and after it. It keeps the
# levels and nothing it hears.
#
# Every command that reads the logs or the devices has a time limit, so a
# stuck USB device cannot hold up the repair. The log names each command
# that was cut off.
#
# The script needs no password and must not be run with sudo. It resets
# no USB device. Bringing back a failed USB controller is the job of
# restore-usb-controller.sh, in the same folder.
#
# HOW TO RUN IT
#
#   bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh
#
# The script reads its two other parts, fix-audio-check.sh and
# fix-audio-usb.sh, from the lib/ folder beside the bin/ folder it is in,
# so the two folders must stay together.
#
# Options:
#   --log-only  Save the log and say what it shows. Restart nothing and
#               change no setting.
#   -h, --help  Show this text.
#
# Exit codes:
#   0  Yeti-Boosted picks up sound from the Yeti X and is the default
#      microphone, or --log-only or --help ran.
#   1  The script's other parts could not be read, the log could not be
#      saved, the restart failed, or Yeti-Boosted still does not work.
#   2  An unknown option, or it was run with sudo.

set -u

# The audio services, as the restart names them.
readonly SERVICES=(wireplumber pipewire pipewire-pulse)

# Yeti-Boosted as the audio services name it: the microphone that apps
# use, and the stream through which it listens to the Yeti X. Both names
# are set in ~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf.
readonly BOOSTED_SOURCE="yeti_boosted"
readonly BOOSTED_CAPTURE="yeti_boosted_capture"

# How the name of the Yeti X's own microphone starts, and its USB ID.
readonly YETI_SOURCE_PREFIX="alsa_input.usb-Blue_Microphones_Yeti_X"
readonly YETI_USB_ID="046d:0aaf"

# The command that prints kernel messages. It asks for them by where they
# come from, since "journalctl -k" stops at the laptop's last restart.
readonly KERNEL_LOG=(journalctl _TRANSPORT=kernel -o short-iso --no-pager)

# How far back the saved messages and the count of USB errors reach, as
# journalctl reads it and as the script's own messages say it.
readonly LOG_SINCE="3 hours ago"
readonly LOG_SINCE_WORDS="the last three hours"

# Time limits, in seconds: on a command that reads the system log, on any
# other command that reads the devices or the audio services, and on the
# restart of the audio services.
readonly JOURNAL_LIMIT_SECONDS=20
readonly QUERY_LIMIT_SECONDS=5
readonly RESTART_LIMIT_SECONDS=120

# Seconds for one listen to a microphone, and the number of checks, one
# second apart, for the restarted audio services to list the microphones.
readonly LISTEN_SECONDS=2
readonly SETTLE_SECONDS=15

# Programs that are part of the desktop, of the audio services or of this
# script. They find the audio services again by themselves after a
# restart, so they are not apps to close and open again.
readonly DESKTOP_PARTS='^(gnome-shell|gsd-.*|gnome-settings-daemon|xdg-desktop-portal.*|evolution-alarm-notify|wireplumber|pipewire|pipewire-pulse|pactl|pacat|parec|pw-.*|wpctl)$'

# Prints this file's opening comment, which is its help: each line from
# the third up to the first that is not a comment, without the "# ".
usage() {
  awk 'NR > 2 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# Runs a command under a time limit of $1 seconds, so that one waiting on
# a stuck USB device cannot hold up the repair. A command that ignores
# the first signal to stop gets one it cannot ignore 2 seconds later.
bounded() {
  local seconds="$1"
  shift
  timeout --kill-after=2 "${seconds}" "$@"
}

# Prints a command as it would be typed, with quotes around each word
# that holds a space.
typed() {
  local word text=""
  for word in "$@"; do
    case "${word}" in
      *" "*) text+=" \"${word}\"" ;;
      *) text+=" ${word}" ;;
    esac
  done
  printf '%s' "${text# }"
}

# Runs a command under a time limit of $1 seconds. When the limit cuts
# the command off, a note takes the place of the rest of its output.
limited() {
  local seconds="$1" status
  shift
  bounded "${seconds}" "$@"
  status=$?
  if [ "${status}" = 124 ] || [ "${status}" = 137 ]; then
    echo "(no answer within ${seconds} seconds, so it was stopped: $(typed "$@"))"
  fi
  return "${status}"
}

# Prints a heading for one part of the log.
heading() {
  printf '\n===== %s =====\n' "$1"
}

# Prints one command and what it prints, under a time limit of $1
# seconds: the form in which the log holds each command's output.
logged() {
  local seconds="$1" status
  shift
  printf '\n%s\n' "\$ $(typed "$@")"
  limited "${seconds}" "$@" 2>&1
  status=$?
  if [ "${status}" != 0 ] && [ "${status}" != 124 ] && [ "${status}" != 137 ]; then
    echo "(it ended with exit status ${status})"
  fi
}

# Prints, for the log, the kernel's and the audio services' messages
# since $1, a time in a form journalctl reads.
logged_messages() {
  local service units=()
  for service in "${SERVICES[@]}"; do
    units+=(-u "${service}")
  done
  logged "${JOURNAL_LIMIT_SECONDS}" "${KERNEL_LOG[@]}" --since "$1"
  logged "${JOURNAL_LIMIT_SECONDS}" journalctl --user "${units[@]}" --since "$1" -o short-iso --no-pager
}

# Prints "program<TAB>name" for each entry in one of the audio services'
# lists: "clients" for every program connected to them, "source-outputs"
# for every stream that has a microphone open. Fails when the audio
# services give no answer.
programs_in() {
  local listing
  listing="$(bounded "${QUERY_LIMIT_SECONDS}" pactl list "$1" 2> /dev/null)" || return 1
  printf '%s\n' "${listing}" | awk '
    function value(line) { sub(/^[^=]*= "/, "", line); sub(/"$/, "", line); return line }
    function flush() { if (program != "") printf "%s\t%s\n", program, name; program = ""; name = "" }
    /^[A-Z][A-Za-z ]* #[0-9]+$/ { flush() }
    /application\.name = / { name = value($0) }
    /application\.process\.binary = / { program = value($0) }
    END { flush() }'
}

# Prints the apps among the connected programs, one a line, each with its
# names and a note when it had a microphone open. $1 is programs_in's
# list of clients, $2 its list of source-outputs.
app_lines() {
  printf '%s\n' "$1" | RECORDING="$2" awk -F '\t' -v skip="${DESKTOP_PARTS}" '
    BEGIN {
      lines = split(ENVIRON["RECORDING"], line, "\n")
      for (i = 1; i <= lines; i++) { split(line[i], cell, "\t"); recording[cell[1]] = 1 }
    }
    $1 == "" || $1 ~ skip { next }
    !($1 in names) { order[++count] = $1; names[$1] = $2; next }
    $2 != "" && index(", " names[$1] ", ", ", " $2 ", ") == 0 {
      names[$1] = names[$1] == "" ? $2 : names[$1] ", " $2
    }
    END {
      for (i = 1; i <= count; i++) {
        app = order[i]
        text = "  - " app
        if (names[app] != "") text = text " (" names[app] ")"
        if (app in recording) text = text ", which had a microphone open"
        print text
      }
    }'
}

# Says what is wrong when Yeti-Boosted does not work. When the Yeti X
# gives no microphone or no sound, which a USB fault can cause, it adds
# what the kernel log says about USB. $1 is the record from inspect,
# $2 judge's word for it, $3 usb_devices' table.
report_fault() {
  local record="$1" verdict="$2" table="$3" messages
  explain "${record}" "${verdict}"
  case "${verdict}" in
    no-yeti | silent)
      if messages="$(bounded "${JOURNAL_LIMIT_SECONDS}" "${KERNEL_LOG[@]}" --since "${LOG_SINCE}" 2> /dev/null)"; then
        printf '%s\n' "${messages}" | usb_fault_report "${table}"
      else
        echo "The kernel log gave no answer, so this cannot say whether USB is the cause."
      fi
      if [ "${verdict}" = silent ]; then
        echo "A Yeti X muted with its own button, its light red, is also silent."
      fi
      ;;
    muted)
      echo "This is a setting, not a USB fault. To unmute it: pactl set-source-mute ${BOOSTED_SOURCE} 0"
      ;;
    not-passed)
      echo "This is not a USB fault. Yeti-Boosted's volume may be at zero: see Settings, under Sound."
      ;;
    misfed)
      echo "This is a wrong connection inside the audio services, not a USB fault."
      ;;
  esac
}

# Prints the first part of the log: the messages, the USB devices, the
# audio devices and how they connect, and the programs using audio.
# $1 says what the run is for, $2 is usb_devices' table, $3 and $4 are
# programs_in's lists of clients and of source-outputs.
log_start() {
  echo "fix-audio.sh, $1, started at $(date '+%F %T %Z')."
  echo "Uptime and load: $(bounded "${QUERY_LIMIT_SECONDS}" uptime)"

  heading "KERNEL AND AUDIO SERVICE MESSAGES, ${LOG_SINCE_WORDS}"
  logged_messages "${LOG_SINCE}"

  heading "USB DEVICES"
  logged "${QUERY_LIMIT_SECONDS}" lsusb
  logged "${QUERY_LIMIT_SECONDS}" lsusb -t
  printf '\n%s\n' "By port, from the device manager's records:"
  if [ -n "$2" ]; then
    printf '%s\n' "$2" | awk -F '\t' '{ printf "  %-12s %s  %s\n", $1, $2, $3 }'
  else
    echo "  (the device manager gave no answer)"
  fi

  heading "AUDIO DEVICES AND HOW THEY CONNECT"
  logged "${QUERY_LIMIT_SECONDS}" wpctl status
  logged "${QUERY_LIMIT_SECONDS}" pactl list short sources
  logged "${QUERY_LIMIT_SECONDS}" pactl list short sinks
  logged "${QUERY_LIMIT_SECONDS}" pactl get-default-source
  printf '\n%s\n' "\$ pactl list cards (each card's name, profiles and active profile)"
  limited "${QUERY_LIMIT_SECONDS}" pactl list cards 2>&1 \
    | awk '/^Card #/ || /^\tName: / || /device\.description = / || /^\tProfiles:/ || /available: (yes|no)/ || /^\tActive Profile: /'
  logged "${QUERY_LIMIT_SECONDS}" pw-link -l

  heading "PROGRAMS USING AUDIO"
  echo "Connected to the audio services (program, then its name there):"
  printf '%s\n' "${3:-(none listed)}" | awk -F '\t' '{ printf "  %s  %s\n", $1, $2 }'
  echo "With a microphone open:"
  printf '%s\n' "${4:-(none listed)}" | awk -F '\t' '{ printf "  %s  %s\n", $1, $2 }'
}

# Prints the part of the log for one look at Yeti-Boosted: the record
# from inspect and judge's word for it. $1 is when the look was taken,
# $2 the record, $3 the word.
log_look() {
  heading "YETI-BOOSTED AND MICROPHONE LEVELS, $1"
  printf '%s\n' "$2"
  echo "verdict=$3"
}

# Waits for the restarted audio services to list both Yeti-Boosted and
# the Yeti X's microphone, checking up to SETTLE_SECONDS times, one
# second apart. They take a few seconds to set up each USB device again.
settle() {
  local checks=0 sources
  while [ "${checks}" -lt "${SETTLE_SECONDS}" ]; do
    sources="$(sources_now)"
    if boosted_among "${sources}" && [ -n "$(yeti_among "${sources}")" ]; then
      return 0
    fi
    sleep 1
    checks=$((checks + 1))
  done
  return 1
}

# Makes Yeti-Boosted the default microphone and says so.
select_boosted() {
  if limited "${QUERY_LIMIT_SECONDS}" pactl set-default-source "${BOOSTED_SOURCE}"; then
    echo "Yeti-Boosted is now the default microphone."
  else
    echo "Yeti-Boosted could not be made the default microphone. Choose it in Settings, under Sound."
    return 1
  fi
}

# Restarts the audio services, then waits for the microphones to come
# back: step 2. Fails when the restart command fails or is cut off at its
# time limit.
restart_services() {
  local status=0
  echo "Restarting the audio services: systemctl --user restart ${SERVICES[*]}"
  if ! limited "${RESTART_LIMIT_SECONDS}" systemctl --user restart "${SERVICES[@]}"; then
    echo "The restart did not finish cleanly."
    status=1
  fi
  echo "Waiting up to ${SETTLE_SECONDS} seconds for the microphones to come back."
  settle
  return "${status}"
}

# Says what the look after the restart found and, when Yeti-Boosted
# works, makes it the default microphone: step 3. Succeeds when
# Yeti-Boosted works and is the default microphone. $1 is the record from
# inspect, $2 judge's word for it, $3 usb_devices' table.
finish() {
  echo "After the restart:"
  if [ "$2" != working ]; then
    report_fault "$1" "$2" "$3"
    return 1
  fi
  explain "$1" "$2"
  select_boosted
}

# Prints step 4: the apps to close completely and open again. $1 and $2
# are programs_in's lists of clients and of source-outputs, both taken
# before the restart, and $3 is 0 when the audio services gave the list
# of clients.
closing_list() {
  local apps
  if [ "$3" != 0 ]; then
    echo "The audio services did not say which apps were connected before the restart."
    echo "Close completely and open again each app that uses a microphone."
    return
  fi
  apps="$(app_lines "$1" "$2")"
  if [ -z "${apps}" ]; then
    echo "No app was connected to the audio services before the restart, so none needs reopening."
    return
  fi
  echo "Close these apps completely and open them again. They were connected to the audio"
  echo "services before the restart, so they have lost every microphone until then:"
  printf '%s\n' "${apps}"
}

# Creates this run's log, empty, and prints its path: a file in
# ~/logs/audio/ named for $1, the local date and time at which the run
# started. Fails, saying why, when the folder or the file cannot be made,
# or when a log of that name is already there.
new_log() {
  local stamp="${1/ /-}" folder log
  folder="${HOME}/logs/audio"
  log="${folder}/${stamp//:/}-fix-audio.txt"
  if ! mkdir -p "${folder}"; then
    echo "Could not create the folder ${folder}." >&2
    return 1
  fi
  if [ -e "${log}" ]; then
    echo "A log named ${log} already exists. Run this again to save one under a new name." >&2
    return 1
  fi
  if ! : > "${log}"; then
    echo "Could not write the log ${log}." >&2
    return 1
  fi
  printf '%s\n' "${log}"
}

# Saves the log and, unless $1 is 1 for --log-only, repairs: steps 1 to 4.
# Each part of the output is written to the log before the next starts,
# so the log holds the parts in the order they happened.
run() {
  local log_only="$1" started log table clients clients_status=0 recording record verdict restart_status status
  local purpose="run to repair"
  if [ "${log_only}" = 1 ]; then
    purpose="run with --log-only"
  fi
  started="$(date '+%F %T')"
  log="$(new_log "${started}")" || return 1
  echo "Saving the log to ${log}"
  table="$(usb_devices)"
  clients="$(programs_in clients)" || clients_status=1
  recording="$(programs_in source-outputs)"
  log_start "${purpose}" "${table}" "${clients}" "${recording}" >> "${log}" 2>&1
  record="$(inspect)"
  verdict="$(judge "${record}")"
  {
    log_look "before any restart" "${record}" "${verdict}"
    echo
  } >> "${log}"

  if [ "${log_only}" = 1 ]; then
    report_fault "${record}" "${verdict}" "${table}" | tee -a "${log}"
    echo "Nothing was restarted or changed."
    return 0
  fi

  echo "Before the restart:"
  explain "${record}" "${verdict}" | tee -a "${log}"
  heading "THE RESTART" >> "${log}"
  restart_services 2>&1 | tee -a "${log}"
  restart_status="${PIPESTATUS[0]}"
  record="$(inspect)"
  verdict="$(judge "${record}")"
  {
    log_look "after the restart" "${record}" "${verdict}"
    heading "KERNEL AND AUDIO SERVICE MESSAGES SINCE THIS RUN STARTED"
    logged_messages "${started}"
    echo
  } >> "${log}" 2>&1
  {
    finish "${record}" "${verdict}" "${table}"
    status=$?
    echo
    closing_list "${clients}" "${recording}" "${clients_status}"
    exit "${status}"
  } 2>&1 | tee -a "${log}"
  status="${PIPESTATUS[0]}"
  if [ "${restart_status}" != 0 ]; then
    return 1
  fi
  return "${status}"
}

# Reads in the two parts of this script that are files of their own:
# lib/fix-audio-check.sh, which checks Yeti-Boosted, and
# lib/fix-audio-usb.sh, which knows about USB. The lib/ folder is the one
# beside the bin/ folder this file is in, wherever the script is run from
# and through whatever link. Each part only declares functions. Fails
# when a part cannot be read.
load_parts() {
  local script lib
  script="$(readlink -f -- "${BASH_SOURCE[0]}")" || return 1
  lib="${script%/*/*}/lib"
  # shellcheck source=../lib/fix-audio-check.sh
  source "${lib}/fix-audio-check.sh" || return 1
  # shellcheck source=../lib/fix-audio-usb.sh
  source "${lib}/fix-audio-usb.sh" || return 1
}

# Reads the options, reads in the script's other parts, then runs. This
# is the only code that runs when the file is run; reading it in with
# "source" runs nothing.
main() {
  local parsed log_only=0
  if ! parsed="$(getopt --name fix-audio.sh --options h --longoptions help,log-only -- "$@")"; then
    echo "Run it with --help to see its options." >&2
    return 2
  fi
  eval set -- "${parsed}"
  while [ "$1" != -- ]; do
    case "$1" in
      -h | --help)
        usage
        return 0
        ;;
      --log-only) log_only=1 ;;
    esac
    shift
  done
  shift
  if [ "$#" -gt 0 ]; then
    echo "fix-audio.sh takes options only, and got: $*" >&2
    echo "Run it with --help to see its options." >&2
    return 2
  fi
  if [ "$(id -u)" = 0 ]; then
    echo "Run this as yourself, not with sudo. The audio services it restarts are yours, not root's." >&2
    return 2
  fi
  if ! load_parts; then
    echo "fix-audio.sh could not read its other parts, which are in the lib/ folder beside its bin/ folder." >&2
    echo "Nothing was saved, restarted or changed." >&2
    return 1
  fi
  run "${log_only}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
