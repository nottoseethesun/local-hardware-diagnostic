#!/usr/bin/env bash
#
# diagnose-fans.sh
#
# Says why the laptop's fans are running, from what it measures over 20
# seconds. It changes nothing.
#
# WHEN TO USE IT
#
# Run it while the fans are loud and the laptop is doing nothing heavy
# that you know of. Leave everything as it was when they got loud:
# closing apps first would hide the cause.
#
# WHAT IT DOES
#
# 1. For 20 seconds it reads, once a second, the fan speeds, the
#    temperatures the laptop sets them from, and the processor's
#    temperature and speed.
# 2. Over the same 20 seconds it measures how much of the processor each
#    app and service used, how long heat slowed the processor, and how
#    much each disk wrote.
# 3. It reads what decides how much heat the processor and the graphics
#    card make: the power profile, the graphics mode, the screens
#    connected, the lid and the charger. When the NVIDIA graphics card is
#    awake, it asks the card for its power draw and for the programs
#    using it. When the card is asleep, it does not ask, since asking
#    would wake it.
# 4. It counts the lines each program wrote to the system log in the
#    last 10 minutes. A program that logs the same error over and over is
#    busy in the background.
# 5. It prints what it measured, then the likely reasons for the fans,
#    the largest first, each with what could help. It saves the same
#    text in ~/logs/fans/, named for the local date and time.
#
# It changes no setting, stops no program and needs no password. It
# names apps and programs, never the commands that started them or the
# files they use, and it keeps no line of the system log.
#
# HOW TO RUN IT
#
#   bash ~/code/local-hardware-diagnostic/bin/diagnose-fans.sh
#
# The script reads its three other parts, diagnose-fans-*.sh, from the
# lib/ folder beside the bin/ folder it is in, so the two folders must
# stay together.
#
# Options:
#   --seconds N  Watch for N seconds, from 5 to 300, in place of 20.
#   -h, --help   Show this text.
#
# Exit codes:
#   0  It printed and saved its report, or --help ran.
#   1  Its other parts could not be read, the report could not be saved,
#      or the processor's time could not be measured.
#   2  An unknown option, a number of seconds outside 5 to 300, an
#      argument that is not an option, or it was run with sudo.

set -u

# The seconds to watch for when --seconds is not given, and the fewest
# and the most that --seconds takes.
readonly DEFAULT_SECONDS=20
readonly MIN_SECONDS=5
readonly MAX_SECONDS=300

# Time limits, in seconds: on the read of the system log, on each
# question to the NVIDIA card's tool, which watches the card for
# GPU_SAMPLES seconds when asked which programs use it, and on any other
# command that asks the system something.
readonly JOURNAL_LIMIT_SECONDS=20
readonly NVIDIA_LIMIT_SECONDS=15
readonly QUERY_LIMIT_SECONDS=5

# The seconds over which the NVIDIA card's tool watches which programs
# use the card.
readonly GPU_SAMPLES=3

# How far back the count of log lines reaches, as journalctl reads it and
# as the report words it, and the count of lines in that time from which
# one program's lines are called a flood.
readonly LOG_SINCE="-10min"
readonly LOG_SINCE_WORDS="the last 10 minutes"
readonly LOG_FLOOD_LINES=1000

# The most apps the report lists, and the most programs it names in each.
readonly APP_ROWS=8
readonly PROGRAMS_PER_APP=3

# Temperatures, in °C, of a part other than the processor: from WARM_C
# the report lists it, and from HOT_C it counts among the reasons.
readonly WARM_C=60
readonly HOT_C=70

# Disk writes, in MB a second, from which they count among the reasons.
readonly BUSY_DISK_MB=20

# The PCI vendor ID of NVIDIA, and how the PCI class of a graphics card
# starts.
readonly NVIDIA_VENDOR="0x10de"
readonly DISPLAY_CLASS="0x03"

# The folder, below the home folder, for the reports.
readonly REPORT_FOLDER="logs/fans"

# The folders in which the system shows its processes and its devices.
# They are not read-only, because the tests point them at made-up
# folders.
PROC_ROOT="/proc"
SYS_ROOT="/sys"

# Prints this file's opening comment, which is its help: each line from
# the third up to the first that is not a comment, without the "# ".
usage() {
  awk 'NR > 2 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# Runs a command under a time limit of $1 seconds. A command that ignores
# the first signal to stop gets one it cannot ignore 2 seconds later.
bounded() {
  local seconds="$1"
  shift
  timeout --kill-after=2 "${seconds}" "$@"
}

# Prints a fact of kind "note" when the exit status $1 says that the time
# limit of $2 seconds stopped the command that follows them.
note_if_stopped() {
  local status="$1" seconds="$2"
  shift 2
  case "${status}" in
    124 | 137) printf 'note\tNo answer within %s seconds, so it was stopped: %s\n' "${seconds}" "$*" ;;
  esac
}

# Prints the first line of the file $1. Fails, printing nothing, when the
# file is missing or gives no line, as some sensors do when they have no
# reading.
first_line() {
  local line=""
  { IFS= read -r line || [ -n "${line}" ]; } 2> /dev/null < "$1" || return 1
  printf '%s\n' "${line}"
}

# Succeeds when $1 is a whole number of seconds that --seconds takes.
valid_seconds() {
  [[ "$1" =~ ^[0-9]{1,3}$ ]] && [ "$1" -ge "${MIN_SECONDS}" ] && [ "$1" -le "${MAX_SECONDS}" ]
}

# Creates this run's report, empty, and prints its path: a file in
# ~/logs/fans/ named for $1, the local date and time at which the run
# started. Fails, saying why, when the folder or the file cannot be made,
# or when a report of that name is already there.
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

# Watches the laptop for $1 seconds and prints what it found as facts, a
# line each: a kind, then its values, separated by tabs. The counts are
# read at the start and at the end, and the sensors once a second in
# between. The commands that ask the system and the NVIDIA card run only
# after the watch, so that their own work is not measured. Fails when the
# system's count of processor time cannot be read, or shows no time
# passing during the watch.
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

# Reads in the three parts of this script that are files of their own:
# lib/diagnose-fans-sample.sh, which measures over the watch,
# lib/diagnose-fans-read.sh, which reads the settings and asks the
# system, and lib/diagnose-fans-explain.sh, which words the report. The
# lib/ folder is the one beside the bin/ folder this file is in, wherever
# the script is run from and through whatever link. Each part only
# declares functions. Fails when a part cannot be read.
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

# Reads the options, reads in the script's other parts, then runs. This
# is the only code that runs when the file is run; reading it in with
# "source" runs nothing.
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
