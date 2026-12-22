#!/usr/bin/env bash
#
# fix-audio.sh
#
# Gets the Yeti X microphone working again after it goes silent. It also
# keeps a log of what the system looked like at the time.
#
# WHEN TO USE IT
#
# The Yeti X is a USB microphone. At times it goes silent while Settings
# still lists it. Run this script when that happens.
#
# Some set-ups add Yeti-Boosted, a louder copy of the Yeti X. There, apps
# use Yeti-Boosted as the default microphone. On such a set-up, run the
# script with --yeti-boosted. Without that option, the script does not
# need Yeti-Boosted. The script create-yeti-boosted.sh, in the same
# folder, sets Yeti-Boosted up.
#
# WHAT IT DOES
#
# 1. It saves a log in ~/logs/audio/, named for the local date and time
#    it started. The log holds:
#    - the kernel's and the audio services' messages of the last three
#      hours
#    - the USB devices
#    - the audio devices and how they connect
#    - the programs using audio
#    - the microphone levels
# 2. It restarts the audio services:
#      systemctl --user restart wireplumber pipewire pipewire-pulse
# 3. It asks for the microphones up to 15 times, a second apart, until
#    they are back. Then it checks that the Yeti X picks up sound. If so,
#    the script makes the Yeti X the default microphone. If not, it says
#    what is wrong. A USB fault can make the Yeti X give no microphone,
#    or no sound. For those two faults, it also says what the kernel log
#    shows about USB.
# 4. It lists the apps to close completely and open again. These are the
#    apps that were connected to the audio services before the restart.
#    Each has lost every microphone until it is opened again.
#
# With --yeti-boosted, step 3 checks Yeti-Boosted instead. The Yeti X
# alone must feed it, and Yeti-Boosted must pick up sound. If so, the
# script makes Yeti-Boosted the default microphone.
#
# Sound from Yeti-Boosted does not prove that the Yeti X works. When the
# Yeti X is gone, the audio services switch Yeti-Boosted to another
# microphone. It may be the webcam's, and they give no sign of the
# switch. So that check covers what feeds Yeti-Boosted, not only its
# sound.
#
# The script needs no password, and refuses to run with sudo. It resets
# no USB device. Bringing back a failed USB controller is the job of
# restore-usb-controller.sh, in the same folder.
#
# A stuck USB device can leave a command waiting with no end. So every
# command that reads the logs or the devices has a time limit. When the
# limit cuts off a command the log shows, the log says so.
#
# The script measures the Yeti X's level. With --yeti-boosted, it
# measures Yeti-Boosted's too. It listens to each for 2 seconds, before the
# restart and again after it. It keeps the levels, and nothing of the
# sound itself.
#
# In short: run it when the Yeti X goes silent. Then reopen the apps it
# lists. Add --yeti-boosted on a set-up with Yeti-Boosted. When the
# script cannot fix the fault, it says what it found. The log keeps the
# details.
#
# HOW TO RUN IT
#
#   bash ~/code/local-hardware-diagnostic/bin/fix-audio.sh
#
# The script has three other parts: fix-audio-check.sh, fix-audio-usb.sh
# and settings.sh. It reads them from the lib/ folder beside its own bin/
# folder. So keep the two folders together.
#
# To repair another USB microphone, name it in the settings file, as the
# README tells. That file is
# ~/.config/local-hardware-diagnostic/settings.json. Its "microphone"
# then replaces the Yeti X in everything above.
#
# Options:
#   --yeti-boosted  Check Yeti-Boosted, and make it the default
#                   microphone. Without this option, the Yeti X itself
#                   is checked and made the default.
#   --log-only      Save the log and say what it shows. Restart nothing
#                   and change no setting.
#   -h, --help      Show this text.
#
# Exit codes:
#   0  The restart worked, and the microphone checked picks up sound. It
#      is now the default microphone. Or --log-only saved the log, or
#      --help ran.
#   1  The restart failed, or the microphone checked still does not
#      work. Or it could not be made the default microphone. Or the
#      script could not read its other parts or save the log.
#   2  An unknown option or argument, or it was run with sudo. Or the
#      settings file has a problem.

set -u

# The audio services, as systemctl and journalctl name them.
readonly SERVICES=(wireplumber pipewire pipewire-pulse)

# Yeti-Boosted's two names in the audio services. The first is the
# microphone that apps use. The second is the stream through which
# Yeti-Boosted listens to the Yeti X. Both are set in
# ~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf.
readonly BOOSTED_SOURCE="yeti_boosted"
readonly BOOSTED_CAPTURE="yeti_boosted_capture"

# 1 when the script checks Yeti-Boosted, for the option --yeti-boosted.
# It is 0 when the script checks the Yeti X itself. Only main changes it,
# and the function checking_boosted reads it.
with_boosted=0

# The microphone the script repairs. YETI_NAME is the name its words
# use. YETI_SOURCE_PREFIX is how its name starts in the audio services.
# YETI_USB_ID is its USB ID. All three are the Yeti X's. The settings
# file's microphone replaces them, when the file has one. Only main
# changes them.
YETI_NAME="Yeti X"
YETI_SOURCE_PREFIX="alsa_input.usb-Blue_Microphones_Yeti_X"
YETI_USB_ID="046d:0aaf"

# The command that prints the kernel's messages. It selects them by where
# they come from, not with "journalctl -k". That would show only the
# messages since the laptop last started.
readonly KERNEL_LOG=(journalctl _TRANSPORT=kernel -o short-iso --no-pager)

# How far back the log's first set of messages and the USB report reach.
# The first form is for journalctl, the second for the script's own words.
readonly LOG_SINCE="3 hours ago"
readonly LOG_SINCE_WORDS="the last three hours"

# Time limits, in seconds. The first is for a command that reads the
# system log. The second is for the commands that ask the devices or the
# audio services. The third is for the restart of the audio services.
readonly JOURNAL_LIMIT_SECONDS=20
readonly QUERY_LIMIT_SECONDS=5
readonly RESTART_LIMIT_SECONDS=120

# How many seconds each listen to a microphone lasts. Then how many
# times, one second apart, to check for the microphones after the
# restart.
readonly LISTEN_SECONDS=2
readonly SETTLE_SECONDS=15

# Programs left out of the list of apps to close and open again. The
# audio services are among them, since the script restarts them. So are
# the desktop's programs named here, which find the audio services again
# by themselves. So are the audio services' command-line tools, such as
# pactl. The script's own pactl shows up in the list of clients it reads.
readonly DESKTOP_PARTS='^(gnome-shell|gsd-.*|gnome-settings-daemon|xdg-desktop-portal.*|evolution-alarm-notify|wireplumber|pipewire|pipewire-pulse|pactl|pacat|parec|pw-.*|wpctl)$'

# Prints the help, which is this file's opening comment. It prints the
# lines from the third up to the first non-comment line. It drops the
# leading "#" and the space after it.
usage() {
  awk 'NR > 2 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# Succeeds when the script checks Yeti-Boosted, for --yeti-boosted. The
# part in lib/fix-audio-check.sh asks this too.
checking_boosted() {
  [ "${with_boosted}" = 1 ]
}

# Runs a command under a time limit of $1 seconds. A command waiting on a
# stuck USB device then cannot hold up the repair. A command that ignores
# the signal to stop is killed 2 seconds later. Its status is then 124,
# or 137 when it had to be killed.
bounded() {
  local seconds="$1"
  shift
  timeout --kill-after=2 "${seconds}" "$@"
}

# Prints a command as it would be typed. Each word that holds a space
# gets double quotes around it.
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

# Runs a command under a time limit of $1 seconds, as bounded does. When
# the limit cuts the command off, it prints a note that names it. It
# returns the exit status that bounded gave.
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

# Prints one command and its output, the form in which the log holds most
# commands. It runs the command under a time limit of $1 seconds. The
# output includes the command's errors. A note says when the command
# failed or was cut off.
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

# Prints, for the log, the kernel's and the audio services' messages. They
# start at $1, a time in a form journalctl reads.
logged_messages() {
  local service units=()
  for service in "${SERVICES[@]}"; do
    units+=(-u "${service}")
  done
  logged "${JOURNAL_LIMIT_SECONDS}" "${KERNEL_LOG[@]}" --since "$1"
  logged "${JOURNAL_LIMIT_SECONDS}" journalctl --user "${units[@]}" --since "$1" -o short-iso --no-pager
}

# Prints the programs in one of the audio services' lists, named by $1.
# The "clients" list holds every program connected to them. The
# "source-outputs" list holds every stream that has a microphone open.
# Each entry that names its program gives a line "program<TAB>name". The
# name is the one the program gave the audio services. Fails when the
# audio services give no answer.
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

# Prints the apps for step 4, one a line. They are the programs in the
# list of clients $1, apart from DESKTOP_PARTS. Each line gives the
# program and its names in that list. An app in the list of
# source-outputs $2 had a microphone open. Its line says so. Both lists
# are as programs_in prints them.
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

# Says what a look at the microphone found, and for some faults, what to
# do. The look's record from inspect is $1, and judge's verdict on it
# $2. It starts with explain's words. A USB fault can cause the verdicts
# no-yeti and silent. For those, it adds what the kernel log says about
# USB. The report names devices from usb_devices' table $3. If the
# kernel log gives no answer, it says so instead. For silent, it also
# points to the Yeti X's own mute button. For muted, not-passed and
# misfed, it says USB is not the cause.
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
        echo "A ${YETI_NAME} muted with a button of its own is also silent."
      fi
      ;;
    muted)
      echo "This is a setting, not a USB fault. To unmute it: pactl set-source-mute $(checked_source "${record}") 0"
      ;;
    not-passed)
      echo "This is not a USB fault. Yeti-Boosted's volume may be at zero: see Settings, under Sound."
      ;;
    misfed)
      echo "This is a wrong connection inside the audio services, not a USB fault."
      ;;
  esac
}

# Prints the first part of the log. Its first line says when the run
# started and what it is for, $1. The next gives the uptime and load.
# Then come four parts:
#   - the kernel's and the audio services' messages
#   - the USB devices, with usb_devices' table $2
#   - the audio devices and how they connect
#   - the programs using audio, from programs_in's lists of clients $3
#     and source-outputs $4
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

# Prints the part of the log for one look at the microphone. Its heading
# says when the look was taken, $1. Then come inspect's record $2 and
# judge's verdict $3.
log_look() {
  heading "MICROPHONE CHECK, $1"
  printf '%s\n' "$2"
  echo "verdict=$3"
}

# Waits for the restarted audio services to list the Yeti X's
# microphone. With --yeti-boosted, it waits for Yeti-Boosted too. The
# services take a few seconds to set up each USB device again. It checks
# up to SETTLE_SECONDS times, one second apart. Fails when they are
# still not listed by then.
settle() {
  local checks=0 sources
  while [ "${checks}" -lt "${SETTLE_SECONDS}" ]; do
    sources="$(sources_now)"
    if [ -n "$(yeti_among "${sources}")" ] && { ! checking_boosted || boosted_among "${sources}"; }; then
      return 0
    fi
    sleep 1
    checks=$((checks + 1))
  done
  return 1
}

# Makes the microphone checked the default, and says whether it could.
# That microphone is named in inspect's record $1. Fails when it could
# not be made the default.
select_default() {
  local words="Yeti-Boosted"
  if ! checking_boosted; then
    words="The ${YETI_NAME}"
  fi
  if limited "${QUERY_LIMIT_SECONDS}" pactl set-default-source "$(checked_source "$1")"; then
    echo "${words} is now the default microphone."
  else
    echo "${words} could not be made the default microphone. Choose it in Settings, under Sound."
    return 1
  fi
}

# Restarts the audio services, which is step 2. Then it waits for the
# microphones to come back, as step 3 starts. Fails when the restart
# command fails or is cut off at its time limit. Its status does not
# depend on whether the microphones came back.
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

# Ends step 3: says what the look after the restart found. When the
# microphone checked works, the function makes it the default. Succeeds
# only when it works and is now the default. It takes inspect's record
# $1, judge's verdict $2 and usb_devices' table $3.
finish() {
  echo "After the restart:"
  if [ "$2" != working ]; then
    report_fault "$1" "$2" "$3"
    return 1
  fi
  explain "$1" "$2"
  select_default "$1"
}

# Prints step 4: the apps to close completely and open again. It takes
# programs_in's lists from before the restart: the clients $1 and the
# source-outputs $2. The status $3 is 0 when the audio services gave the
# list of clients. Otherwise it cannot name the apps, and asks to reopen
# each that uses a microphone.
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

# Creates this run's log, empty, in ~/logs/audio/, and prints its path.
# Its name comes from $1, the local date and time the run started.
# Fails, saying why, when the folder or the file cannot be made. It also
# fails when a log of that name is already there.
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

# Does the work of one run, steps 1 to 4. The flag $1 is 1 for
# --log-only. Then it only saves the log and says what it shows. Each
# part of the output goes into the log before the next part starts. So
# the log holds the parts in the order they happened. Fails when the log
# cannot be made, or when step 2 or step 3 fails.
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

# Prints the lib/ folder beside the bin/ folder that holds this file. It
# finds that folder wherever the script is run from, and through any
# link.
parts_folder() {
  local script
  script="$(readlink -f -- "${BASH_SOURCE[0]}")" || return 1
  printf '%s\n' "${script%/*/*}/lib"
}

# Reads in the script's three other parts, which are files of their own.
# One, lib/fix-audio-check.sh, checks the microphone. Another,
# lib/fix-audio-usb.sh, knows about USB. The third, lib/settings.sh,
# reads the settings file. Each only declares functions. Fails when a
# part cannot be read.
load_parts() {
  local lib
  lib="$(parts_folder)" || return 1
  # shellcheck source=../lib/fix-audio-check.sh
  source "${lib}/fix-audio-check.sh" || return 1
  # shellcheck source=../lib/fix-audio-usb.sh
  source "${lib}/fix-audio-usb.sh" || return 1
  # shellcheck source=../lib/settings.sh
  source "${lib}/settings.sh" || return 1
}

# Takes the microphone from the settings file, when the file names one.
# Fails when the settings file has a problem, which it prints on
# standard error.
apply_settings() {
  local lines
  lines="$(settings_lines "$(parts_folder)")" || return 1
  YETI_NAME="$(setting "${lines}" microphone.name "${YETI_NAME}")"
  YETI_SOURCE_PREFIX="$(setting "${lines}" microphone.sourcePrefix "${YETI_SOURCE_PREFIX}")"
  YETI_USB_ID="$(setting "${lines}" microphone.usbId "${YETI_USB_ID}")"
}

# The script's entry point: the only code that runs when the file is
# run. Reading the file in with "source" does not run it. It reads the
# options, and sets with_boosted for --yeti-boosted. It refuses to run as
# root. Then it reads in the other parts and the settings, and calls run.
# So --help works even when the parts are missing.
main() {
  local parsed log_only=0
  if ! parsed="$(getopt --name fix-audio.sh --options h --longoptions help,log-only,yeti-boosted -- "$@")"; then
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
      --yeti-boosted) with_boosted=1 ;;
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
  if ! apply_settings; then
    echo "Fix the settings file, then run this again. Nothing was saved, restarted or changed." >&2
    return 2
  fi
  run "${log_only}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
