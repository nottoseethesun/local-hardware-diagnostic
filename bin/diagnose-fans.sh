#!/usr/bin/env bash
#
# diagnose-fans.sh
#
# Says why the laptop's fans are running, from what it measures over 20
# seconds. It changes no setting.
#
# WHEN TO USE IT
#
# Run it when the fans are loud for no reason you know of. Leave
# everything as it was when they got loud. Closing apps first would hide
# the cause.
#
# WHAT IT DOES
#
# 1. It watches the laptop for 20 seconds, reading its sensors once a
#    second. The sensors give the fans' speeds, and the temperatures the
#    laptop sets them from. They also give the processor's temperature
#    and speed, and other parts' temperatures.
# 2. During the watch, it measures how much processor time each app and
#    service used. It also measures how long heat slowed the processor,
#    and how much each disk wrote.
# 3. After the watch, it reads what decides how hot the laptop gets. That
#    includes the power profile, the graphics mode, the screens, the lid
#    and the charger. When the NVIDIA card is awake, it asks the card for
#    its power draw. It also asks which programs use the card. When the
#    card is asleep, it does not ask, since asking would wake it.
# 4. It counts each program's lines in the system log over the last 10
#    minutes. A program that logs the same error over and over is busy
#    in the background.
# 5. It prints what it measured, then the likely reasons for the fans,
#    largest first. Each reason comes with what could help. It saves the
#    same text in ~/logs/fans/, named for the local date and time.
#
# It changes no setting, stops no program and needs no password. Its
# report names apps and programs, but not the commands that started
# them. It names no file they use, and keeps no line of the system log.
#
# HOW TO RUN IT
#
#   bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh
#
# The script has three other parts, which it reads in when it runs. They
# are the files diagnose-fans-*.sh in the lib/ folder beside bin/. So the
# two folders must stay together.
#
# Options:
#   --seconds N  Watch for N seconds, from 5 to 300, in place of 20.
#   -h, --help   Show this text.
#
# Exit codes:
#   0  It printed and saved its report, or --help ran.
#   1  It could not read its parts, save its report, or measure the
#      processor's time.
#   2  It was given a wrong option or argument, or it was run with sudo.

set -u

# How long the watch lasts, in seconds, when --seconds is not given. Then
# the fewest and the most seconds that --seconds takes.
readonly DEFAULT_SECONDS=20
readonly MIN_SECONDS=5
readonly MAX_SECONDS=300

# Time limits, in seconds, on the commands that ask the system something.
# JOURNAL_LIMIT_SECONDS is for the read of the system log.
# NVIDIA_LIMIT_SECONDS is for each question to the NVIDIA card's tool. It
# leaves room for the GPU_SAMPLES seconds that the tool watches the card.
# QUERY_LIMIT_SECONDS is for any other command.
readonly JOURNAL_LIMIT_SECONDS=20
readonly NVIDIA_LIMIT_SECONDS=15
readonly QUERY_LIMIT_SECONDS=5

# The seconds over which the NVIDIA card's tool watches which programs
# use the card.
readonly GPU_SAMPLES=3

# How far back the count of the system log's lines reaches. LOG_SINCE
# gives it to journalctl, and LOG_SINCE_WORDS to the report. A program
# that wrote LOG_FLOOD_LINES lines or more in that time floods the log.
readonly LOG_SINCE="-10min"
readonly LOG_SINCE_WORDS="the last 10 minutes"
readonly LOG_FLOOD_LINES=1000

# The most apps the report lists, and the most programs it names in each.
readonly APP_ROWS=8
readonly PROGRAMS_PER_APP=3

# Temperatures, in °C, for the parts other than the processor. A part
# that reached WARM_C is listed among the warm parts. One that reached
# HOT_C counts among the reasons for the fans.
readonly WARM_C=60
readonly HOT_C=70

# Disk writes, in MB a second, from which they count among the reasons.
readonly BUSY_DISK_MB=20

# NVIDIA's PCI vendor ID, and how a graphics card's PCI class starts.
readonly NVIDIA_VENDOR="0x10de"
readonly DISPLAY_CLASS="0x03"

# The folder, below the home folder, for the reports.
readonly REPORT_FOLDER="logs/fans"

# The folders in which the system shows its processes and its devices.
# They are not read-only, because the tests point them at made-up
# folders.
PROC_ROOT="/proc"
SYS_ROOT="/sys"

# Prints the help, which is this file's opening comment, without the
# "# ". It starts at the file's third line. It stops at the first line
# that is not a comment.
usage() {
  awk 'NR > 2 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# Runs a command under a time limit of $1 seconds. A command that ignores
# the signal to stop is killed 2 seconds later.
bounded() {
  local seconds="$1"
  shift
  timeout --kill-after=2 "${seconds}" "$@"
}

# Prints a fact of kind "note" when a time limit stopped a command. The
# arguments are the command's exit status, its limit in seconds, and the
# command. A stopped command's status is 124, or 137 when it had to be
# killed.
note_if_stopped() {
  local status="$1" seconds="$2"
  shift 2
  case "${status}" in
    124 | 137) printf 'note\tNo answer within %s seconds, so it was stopped: %s\n' "${seconds}" "$*" ;;
  esac
}

# Prints the first line of the file $1. Fails, printing nothing, when the
# file is missing or gives no line. Some sensors give no line when they
# have no reading.
first_line() {
  local line=""
  { IFS= read -r line || [ -n "${line}" ]; } 2> /dev/null < "$1" || return 1
  printf '%s\n' "${line}"
}

# Succeeds when $1 is a whole number of seconds that --seconds takes.
valid_seconds() {
  [[ "$1" =~ ^[0-9]{1,3}$ ]] && [ "$1" -ge "${MIN_SECONDS}" ] && [ "$1" -le "${MAX_SECONDS}" ]
}

# Creates this run's report, empty, and prints its path. The report is a
# file in ~/logs/fans/, named for $1. That is the local date and time at
# which the run started. Fails, saying why, when the folder or the file
# cannot be made. It fails too when a report of that name is already
# there.
new_report() {
  local stamp="${1/ /-}" folder report
  folder="${HOME}/${REPORT_FOLDER}"
  report="${folder}/${stamp//:/}-diagnose-fans.txt"
  if ! mkdir -p "${folder}"; then
    echo "Could not create the folder ${folder}." >&2
    return 1
  fi
  if [ -e "${report}" ]; then
    echo "A report named ${report} already exists. Run this again to save one under a new name." >&2
    return 1
  fi
  if ! : > "${report}"; then
    echo "Could not write the report ${report}." >&2
    return 1
  fi
  printf '%s\n' "${report}"
}

# Watches the laptop for $1 seconds, then prints what it found as facts.
# The report is worded from these facts. Each fact is a line: a kind,
# then its values, separated by tabs. It reads counts, such as of
# processor time, at the watch's start and end. In between, it reads the
# sensors once a second. The commands that ask the system and the NVIDIA
# card run only after the watch. So their own work is not measured.
# Fails when it cannot read /proc/stat or /proc/uptime, the system's
# counts of time. It fails too when the uptime shows no time passing.
measure() {
  local seconds="$1" sensors before after readings count=0
  [ -r "${PROC_ROOT}/stat" ] && [ -r "${PROC_ROOT}/uptime" ] || return 1
  sensors="$(find_sensors)"
  before="$(counters)"
  readings="$(read_sensors "${sensors}")"
  while [ "${count}" -lt "${seconds}" ]; do
    sleep 1
    readings+=$'\n'"$(read_sensors "${sensors}")"
    count=$((count + 1))
  done
  after="$(counters)"$'\n'"$(members)"
  compare_counters "${before}" "${after}" || return 1
  summarize_readings "${readings}" "$(sensor_limits "${sensors}")"
  power_facts
  graphics_facts
  screen_facts
  power_supply_facts
  log_facts
}

# Watches for $1 seconds, then prints the report and saves it.
run() {
  local seconds="$1" report facts
  report="$(new_report "$(date '+%F %T')")" || return 1
  {
    echo "diagnose-fans.sh, run at $(date '+%F %T %Z')."
    echo "Watching the laptop for ${seconds} seconds. Keep using it as you were."
  } | tee -a "${report}"
  if ! facts="$(measure "${seconds}")"; then
    echo "Could not measure the processor's time from ${PROC_ROOT}/stat and ${PROC_ROOT}/uptime, so there is no report." | tee -a "${report}" >&2
    return 1
  fi
  {
    echo
    print_details "${facts}"
    echo
    print_reasons "${facts}"
  } | tee -a "${report}"
  echo
  echo "Saved this report to ${report}"
}

# Reads in the script's three other parts. Each only declares functions:
#   lib/diagnose-fans-sample.sh   measures over the watch
#   lib/diagnose-fans-read.sh     reads the settings and asks the system
#   lib/diagnose-fans-explain.sh  words the report
#
# The lib/ folder is the one beside the bin/ folder that holds this file.
# It is found from this file's real path, with any links followed. So
# the script can be run from any folder, and through a link. Fails when
# a part cannot be read.
load_parts() {
  local script lib
  script="$(readlink -f -- "${BASH_SOURCE[0]}")" || return 1
  lib="${script%/*/*}/lib"
  # shellcheck source=../lib/diagnose-fans-sample.sh
  source "${lib}/diagnose-fans-sample.sh" || return 1
  # shellcheck source=../lib/diagnose-fans-read.sh
  source "${lib}/diagnose-fans-read.sh" || return 1
  # shellcheck source=../lib/diagnose-fans-explain.sh
  source "${lib}/diagnose-fans-explain.sh" || return 1
}

# The script's entry point. It checks the options, and refuses to run as
# root. Then it reads in the other parts, and runs. The file's last lines
# call it only when the file is run. Reading the file in with "source"
# does not call it.
main() {
  local parsed seconds="${DEFAULT_SECONDS}"
  if ! parsed="$(getopt --name diagnose-fans.sh --options h --longoptions help,seconds: -- "$@")"; then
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
      --seconds)
        seconds="$2"
        shift
        ;;
    esac
    shift
  done
  shift
  if [ "$#" -gt 0 ]; then
    echo "diagnose-fans.sh takes options only, and got: $*" >&2
    echo "Run it with --help to see its options." >&2
    return 2
  fi
  if ! valid_seconds "${seconds}"; then
    echo "--seconds takes a whole number from ${MIN_SECONDS} to ${MAX_SECONDS}, and got: ${seconds}" >&2
    return 2
  fi
  if [ "$(id -u)" = 0 ]; then
    echo "Run this as yourself, not with sudo. It needs no special rights, and it saves its report in your own home folder." >&2
    return 2
  fi
  if ! load_parts; then
    echo "diagnose-fans.sh could not read its other parts, which are in the lib/ folder beside its bin/ folder." >&2
    echo "Nothing was measured or saved." >&2
    return 1
  fi
  run "${seconds}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
