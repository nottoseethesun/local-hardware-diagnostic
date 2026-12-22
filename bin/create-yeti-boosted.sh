#!/usr/bin/env bash
#
# create-yeti-boosted.sh
#
# Creates Yeti-Boosted, a louder copy of the Yeti X microphone, if it is
# missing.
#
# WHEN TO USE IT
#
# Yeti-Boosted is an optional addition to an audio set-up. Apps then
# hear the Yeti X through it, and "fix-audio.sh --yeti-boosted" checks
# it. PipeWire, the audio system, makes it from a setting file. Run this
# script once on a computer without that file, such as a new one. Plug
# in the Yeti X first, since the file names it.
#
# WHAT IT DOES
#
# 1. It looks for its setting file, yeti-boosted.conf, in the folder
#    ~/.config/pipewire/pipewire.conf.d. If the file is there, the
#    script changes nothing.
# 2. It asks the audio services for their microphones. If they already
#    have one named yeti_boosted, another file defines it. The script
#    then changes nothing.
# 3. It finds the Yeti X among the microphones. The Yeti X's name holds
#    its serial number. So the file names this very Yeti X. An unusual
#    name stops the script, since it can mean the Yeti X is failing.
# 4. It writes the file. The file tells PipeWire to listen to the Yeti X.
#    PipeWire multiplies its sound by 8, and offers the result as a
#    microphone named Yeti-Boosted.
#
# The audio services read the file when they start. So run
# "fix-audio.sh --yeti-boosted" next. It restarts them, and makes
# Yeti-Boosted the default microphone.
#
# The script needs no password, and refuses to run with sudo. Its
# question to the audio services is stopped after 5 seconds.
#
# HOW TO RUN IT
#
#   bash ~/code/local-hardware-diagnostic/bin/create-yeti-boosted.sh
#
# To boost another USB microphone, name it in the settings file, as the
# README tells. That file is
# ~/.config/local-hardware-diagnostic/settings.json. Its "microphone"
# then replaces the Yeti X in everything above. The copy keeps the name
# Yeti-Boosted.
#
# The script reads one part from the lib/ folder beside its bin/ folder:
# lib/settings.sh. So keep the two folders together.
#
# Options:
#   --check     Say what the script would do, and change nothing.
#   -h, --help  Show this text.
#
# Exit codes:
#   0  It wrote the file, or found Yeti-Boosted defined already. Or
#      --check found what to write, or --help ran.
#   1  The file was not written. The audio services did not answer, or
#      did not list one usable Yeti X. Or the file could not be made, or
#      lib/settings.sh could not be read.
#   2  A wrong option or argument, or it was run with sudo. Or the
#      settings file has a problem.
#
# In short: plug in the Yeti X, run this once, then run
# "fix-audio.sh --yeti-boosted".

set -u

# Yeti-Boosted's three names. The first names the microphone it offers,
# the second the stream it listens through. The script fix-audio.sh looks
# for both. The third is its name in Settings.
readonly BOOSTED_SOURCE="yeti_boosted"
readonly BOOSTED_CAPTURE="yeti_boosted_capture"
readonly BOOSTED_NAME="Yeti-Boosted"

# The microphone to boost. YETI_NAME is the name the script's words use.
# YETI_SOURCE_PREFIX is how its name starts among the audio services'
# microphones. The rest of that name holds the device's serial number.
# Both are the Yeti X's. The settings file's microphone replaces them,
# when the file has one. Only main changes them.
YETI_NAME="Yeti X"
YETI_SOURCE_PREFIX="alsa_input.usb-Blue_Microphones_Yeti_X"

# How many times louder Yeti-Boosted is than the Yeti X.
readonly GAIN="8.0"

# The setting file, under the home folder.
readonly CONFIG_FOLDER=".config/pipewire/pipewire.conf.d"
readonly CONFIG_NAME="yeti-boosted.conf"

# The most seconds the audio services get to answer.
readonly QUERY_LIMIT_SECONDS=5

# Prints this file's opening comment, which is its help. It starts at the
# third line, and stops where the comment ends.
usage() {
  awk 'NR > 2 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# Runs a command, and stops it after $1 seconds. A command that ignores
# the signal to stop is killed 2 seconds later.
bounded() {
  local seconds="$1"
  shift
  timeout --kill-after=2 "${seconds}" "$@"
}

# Prints the audio services' sources, one a line. Tabs separate each
# line's ID, name, driver, format and state. Fails when the audio
# services do not answer in time.
sources_now() {
  bounded "${QUERY_LIMIT_SECONDS}" pactl list short sources 2> /dev/null
}

# Prints the name of each of the microphone's sources among the sources
# $1. There is one for each such microphone plugged in.
yeti_names() {
  printf '%s\n' "$1" | awk -F '\t' -v prefix="${YETI_SOURCE_PREFIX}" 'index($2, prefix) == 1 { print $2 }'
}

# Succeeds when $1 is a usual name for the microphone. That is its
# start, YETI_SOURCE_PREFIX, then plain characters and one of two usual
# ends. Names ending in a number, or other odd names, appeared while the
# Yeti X failed. The start is matched as plain text, not as a pattern.
usual_name() {
  local rest
  [[ "$1" == "${YETI_SOURCE_PREFIX}"* ]] || return 1
  rest="${1#"${YETI_SOURCE_PREFIX}"}"
  [[ "${rest}" =~ ^[A-Za-z0-9_.:-]*\.(analog|iec958)-stereo$ ]]
}

# Reads in lib/settings.sh, from the lib/ folder beside the bin/ folder
# that holds this file. Then it takes the microphone from the settings
# file, when the file names one. Fails when the part cannot be read:
# then $? is 3. Fails too when the settings file has a problem, which it
# prints on standard error.
apply_settings() {
  local script lib lines
  script="$(readlink -f -- "${BASH_SOURCE[0]}")" || return 3
  lib="${script%/*/*}/lib"
  # shellcheck source=../lib/settings.sh
  source "${lib}/settings.sh" || return 3
  lines="$(settings_lines "${lib}")" || return 1
  YETI_NAME="$(setting "${lines}" microphone.name "${YETI_NAME}")"
  YETI_SOURCE_PREFIX="$(setting "${lines}" microphone.sourcePrefix "${YETI_SOURCE_PREFIX}")"
}

# Succeeds when the sources $1 include Yeti-Boosted.
has_boosted() {
  printf '%s\n' "$1" | awk -F '\t' -v name="${BOOSTED_SOURCE}" '$2 == name { found = 1 } END { exit found ? 0 : 1 }'
}

# Prints the setting file for the microphone named $1. A filter chain
# listens to that microphone, and multiplies its sound by GAIN. Its
# output is the microphone Yeti-Boosted. The flag nofail lets PipeWire
# start even when the chain cannot.
config_text() {
  cat << EOF
# Yeti-Boosted: the ${YETI_NAME}'s sound, ${GAIN%.0} times louder.
# Written by create-yeti-boosted.sh, of local-hardware-diagnostic.
context.modules = [
  { name = libpipewire-module-filter-chain
    flags = [ nofail ]
    args = {
      node.description = "${BOOSTED_NAME}"
      media.name = "${BOOSTED_NAME}"
      filter.graph = {
        nodes = [
          { type = builtin name = gain label = mixer control = { "Gain 1" = ${GAIN} } }
        ]
        inputs = [ "gain:In 1" ]
        outputs = [ "gain:Out" ]
      }
      audio.channels = 2
      audio.position = [ FL FR ]
      capture.props = {
        node.name = "${BOOSTED_CAPTURE}"
        target.object = "$1"
        node.passive = true
      }
      playback.props = {
        node.name = "${BOOSTED_SOURCE}"
        media.class = Audio/Source
      }
    }
  }
]
EOF
}

# Writes standard input to the file $1, which must not exist yet. The
# text goes first into a new file beside it. A hard link then gives it
# its name, which fails if the name is taken. So no file is replaced, or
# left half written. Fails when the folder or the file cannot be made.
write_new() {
  local file="$1" temporary
  mkdir -p "${file%/*}" || return 1
  temporary="$(mktemp "${file}.XXXXXX")" || return 1
  if cat > "${temporary}" && chmod 644 "${temporary}" && ln "${temporary}" "${file}"; then
    rm -f "${temporary}"
    return 0
  fi
  rm -f "${temporary}"
  return 1
}

# Reads the options, then makes the checks of steps 1 to 3 of the help.
# Writes the file only when those checks leave a single Yeti X to name.
main() {
  local parsed check=0 file sources names
  if ! parsed="$(getopt --name create-yeti-boosted.sh --options h --longoptions help,check -- "$@")"; then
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
      --check) check=1 ;;
    esac
    shift
  done
  shift
  if [ "$#" -gt 0 ]; then
    echo "create-yeti-boosted.sh takes options only, and got: $*" >&2
    echo "Run it with --help to see its options." >&2
    return 2
  fi
  if [ "$(id -u)" = 0 ]; then
    echo "Run this as yourself, not with sudo. The audio services that read the file are yours, not root's." >&2
    return 2
  fi
  apply_settings
  case $? in
    0) ;;
    3)
      echo "create-yeti-boosted.sh could not read lib/settings.sh, in the lib/ folder beside its bin/ folder. Nothing changed." >&2
      return 1
      ;;
    *)
      echo "Fix the settings file, then run this again. Nothing changed." >&2
      return 2
      ;;
  esac
  file="${HOME}/${CONFIG_FOLDER}/${CONFIG_NAME}"
  if [ -e "${file}" ]; then
    echo "Yeti-Boosted is defined already, in ${file}. Nothing changed."
    echo "To write it again, for another ${YETI_NAME}, move that file away first."
    return 0
  fi
  if ! sources="$(sources_now)"; then
    echo "The audio services gave no answer, so the ${YETI_NAME} cannot be found. Nothing changed." >&2
    return 1
  fi
  if has_boosted "${sources}"; then
    echo "The audio services already have Yeti-Boosted, defined outside ${file}. Nothing changed."
    return 0
  fi
  names="$(yeti_names "${sources}")"
  if [ -z "${names}" ]; then
    echo "The audio services list no ${YETI_NAME} microphone. Plug it in, then run this again. Nothing changed." >&2
    return 1
  fi
  if [ "$(printf '%s\n' "${names}" | awk 'END { print NR }')" -gt 1 ]; then
    echo "The audio services list more than one ${YETI_NAME} microphone, so this cannot tell which to name:" >&2
    printf '%s\n' "${names}" | awk '{ print "  " $0 }' >&2
    echo "Leave one plugged in, then run this again. Nothing changed." >&2
    return 1
  fi
  if ! usual_name "${names}"; then
    echo "The ${YETI_NAME}'s microphone has an unusual name: ${names}" >&2
    echo "Its name usually ends in .analog-stereo or .iec958-stereo. Other names appeared while a Yeti X was failing." >&2
    echo "Run fix-audio.sh, which restarts the audio services, then run this again. Nothing changed." >&2
    return 1
  fi
  if [ "${check}" = 1 ]; then
    echo "Yeti-Boosted is not defined yet. Without --check, this would write ${file},"
    echo "naming the ${YETI_NAME} ${names}."
    return 0
  fi
  if ! config_text "${names}" | write_new "${file}"; then
    echo "Could not write ${file}. Nothing changed." >&2
    return 1
  fi
  echo "Wrote ${file}."
  echo "It defines Yeti-Boosted, the sound of the ${YETI_NAME} ${names}, ${GAIN%.0} times louder."
  echo "The audio services read it when they start. To load it now, run fix-audio.sh --yeti-boosted, in the same folder."
  echo "That restarts the audio services, and makes Yeti-Boosted the default microphone."
}

# Runs main only when the file itself is run. A test may read the file in
# with source, which then runs nothing.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
