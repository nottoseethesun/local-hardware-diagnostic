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
# Options:
#   --log-only  Save the log and say what it shows. Restart nothing and
#               change no setting.
#   -h, --help  Show this text.
#
# Exit codes:
#   0  Yeti-Boosted picks up sound from the Yeti X and is the default
#      microphone, or --log-only or --help ran.
#   1  The log could not be saved, the restart failed, or Yeti-Boosted
#      still does not work.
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

# Prints the USB devices the system lists, one a line: port, ID
# (vendor:product) and name, separated by tabs. It reads the device
# manager's records, which answer even when a device itself does not.
# Fails when the device manager gives no answer.
usb_devices() {
  local records
  records="$(bounded "${QUERY_LIMIT_SECONDS}" udevadm info --export-db 2> /dev/null)" || return 1
  printf '%s\n' "${records}" | awk '
    BEGIN { RS = ""; FS = "\n" }
    /E: DEVTYPE=usb_device/ {
      port = ""; vendor = ""; product = ""; name = ""
      for (i = 1; i <= NF; i++) {
        if ($i ~ /^P: /) { port = $i; sub(/.*\//, "", port) }
        else if ($i ~ /^E: ID_VENDOR_ID=/) vendor = substr($i, 17)
        else if ($i ~ /^E: ID_MODEL_ID=/) product = substr($i, 16)
        else if ($i ~ /^E: ID_MODEL=/) name = substr($i, 13)
      }
      gsub(/_/, " ", name)
      printf "%s\t%s:%s\t%s\n", port, vendor, product, name
    }' | sort -V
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

# Listens to one microphone for LISTEN_SECONDS and prints what it heard:
# "nodata" when no sound data arrived, "silent" when every sample was
# zero, or "sound <loudest> <average>", both levels in decibels below the
# loudest possible. The samples go straight into the sums; none is kept.
listen() {
  bounded "${LISTEN_SECONDS}" parec --device="$1" --raw \
    --format=float32le --rate=48000 --channels=1 --latency-msec=50 \
    --client-name=fix-audio.sh --stream-name="level check" 2> /dev/null \
    | od -An -v -tf4 \
    | awk '
        {
          for (i = 1; i <= NF; i++) {
            if ($i !~ /^-?[0-9]/) continue
            sample = $i < 0 ? -$i : $i
            if (sample > loudest) loudest = sample
            squares += sample * sample
            samples++
          }
        }
        END {
          if (samples == 0) { print "nodata"; exit }
          if (loudest == 0) { print "silent"; exit }
          printf "sound %.1f %.1f\n", 20 * log(loudest) / log(10), 10 * log(squares / samples) / log(10)
        }'
}

# Puts what listen printed into words.
level_words() {
  local kind loudest average
  read -r kind loudest average <<< "$1"
  case "${kind}" in
    sound) echo "sound: loudest moment ${loudest} dB, average ${average} dB (0 dB is the loudest possible)" ;;
    silent) echo "silence: every sample was zero" ;;
    *) echo "no sound data at all" ;;
  esac
}

# Prints the audio services' microphones, one a line, as
# "pactl list short sources" gives them. Fails when they give no answer.
sources_now() {
  bounded "${QUERY_LIMIT_SECONDS}" pactl list short sources 2> /dev/null
}

# Prints the name of the Yeti X's own microphone from sources_now's list,
# or nothing when the list has none.
yeti_among() {
  printf '%s\n' "$1" | awk -F '\t' -v prefix="${YETI_SOURCE_PREFIX}" 'index($2, prefix) == 1 { print $2; exit }'
}

# Succeeds when sources_now's list has Yeti-Boosted.
boosted_among() {
  printf '%s\n' "$1" | awk -F '\t' -v name="${BOOSTED_SOURCE}" '$2 == name { found = 1 } END { exit found ? 0 : 1 }'
}

# Prints the name of each microphone that feeds Yeti-Boosted, one a line.
feeders() {
  bounded "${QUERY_LIMIT_SECONDS}" pw-link -l 2> /dev/null | awk -v capture="${BOOSTED_CAPTURE}:" '
    /^[^ ]/ { ours = (index($0, capture) == 1) }
    ours && /^  \|<- / {
      name = $0
      sub(/^  \|<- /, "", name)
      sub(/:[^:]*$/, "", name)
      if (!(name in seen)) { seen[name] = 1; print name }
    }'
}

# Prints one value from a record of "name=value" lines.
field() {
  printf '%s\n' "$1" | awk -v name="$2" 'index($0, name "=") == 1 { print substr($0, length(name) + 2); exit }'
}

# Looks at Yeti-Boosted as it is now and prints what it finds, as a
# record of "name=value" lines:
#   service     yes when the audio services answer
#   boosted     yes when Yeti-Boosted exists
#   yeti        the name of the Yeti X's own microphone, or nothing
#   heard       what listen heard on Yeti-Boosted
#   yeti_heard  what listen heard on the Yeti X itself
#   feeders     what feeds Yeti-Boosted, separated by commas, or nothing
#   muted       yes when Yeti-Boosted is muted in the sound settings
# It listens before it reads the feeders, which gives the audio services
# those seconds to connect them after a restart.
inspect() {
  local sources yeti service=no boosted=no
  if sources="$(sources_now)"; then
    service=yes
  fi
  yeti="$(yeti_among "${sources}")"
  if boosted_among "${sources}"; then
    boosted=yes
  fi
  echo "service=${service}"
  echo "boosted=${boosted}"
  echo "yeti=${yeti}"
  if [ "${boosted}" = yes ]; then
    echo "heard=$(listen "${BOOSTED_SOURCE}")"
  fi
  if [ -n "${yeti}" ]; then
    echo "yeti_heard=$(listen "${yeti}")"
  fi
  echo "feeders=$(feeders | paste -sd, -)"
  echo "muted=$(bounded "${QUERY_LIMIT_SECONDS}" pactl get-source-mute "${BOOSTED_SOURCE}" 2> /dev/null | awk '{ print $2 }')"
}

# Decides what one of inspect's records means and prints one word:
#   working     the Yeti X feeds Yeti-Boosted, which picks up sound
#   no-service  the audio services do not answer
#   no-boosted  Yeti-Boosted does not exist
#   no-yeti     the Yeti X gives the audio services no microphone
#   misfed      the Yeti X's microphone exists, but something else, or
#               nothing, feeds Yeti-Boosted
#   muted       the Yeti X feeds Yeti-Boosted, which is muted
#   not-passed  the Yeti X gives sound and feeds Yeti-Boosted, which is
#               not muted and still gives none
#   silent      the Yeti X feeds Yeti-Boosted, and neither gives sound
judge() {
  local record="$1" yeti
  if [ "$(field "${record}" service)" != yes ]; then
    echo no-service
    return
  fi
  if [ "$(field "${record}" boosted)" != yes ]; then
    echo no-boosted
    return
  fi
  yeti="$(field "${record}" yeti)"
  if [ -z "${yeti}" ]; then
    echo no-yeti
    return
  fi
  if [ "$(field "${record}" feeders)" != "${yeti}" ]; then
    echo misfed
    return
  fi
  case "$(field "${record}" heard)" in
    sound*)
      echo working
      return
      ;;
  esac
  if [ "$(field "${record}" muted)" = yes ]; then
    echo muted
    return
  fi
  case "$(field "${record}" yeti_heard)" in
    sound*) echo not-passed ;;
    *) echo silent ;;
  esac
}

# Says in words what one of inspect's records shows. $1 is the record,
# $2 judge's word for it.
explain() {
  local record="$1" verdict="$2" feeders heard
  feeders="$(field "${record}" feeders)"
  heard="$(level_words "$(field "${record}" heard)")"
  case "${verdict}" in
    working)
      echo "The Yeti X feeds Yeti-Boosted, which picked up ${heard}."
      ;;
    no-service)
      echo "The audio services do not answer."
      ;;
    no-boosted)
      echo "Yeti-Boosted does not exist: the audio services did not create it."
      echo "Its definition is ~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf."
      ;;
    no-yeti)
      echo "The Yeti X gives the audio services no microphone."
      if [ -n "${feeders}" ]; then
        echo "Yeti-Boosted is carrying another microphone in its place: ${feeders}"
        echo "From that one it picked up ${heard}."
      fi
      ;;
    misfed)
      echo "The Yeti X's microphone is there, but it is not what feeds Yeti-Boosted."
      echo "The Yeti X's microphone: $(field "${record}" yeti)"
      echo "What feeds Yeti-Boosted: ${feeders:-nothing}"
      ;;
    muted)
      echo "The Yeti X feeds Yeti-Boosted, but Yeti-Boosted is muted in the sound settings."
      ;;
    not-passed)
      echo "The Yeti X gives sound, but Yeti-Boosted, which it feeds, picked up ${heard}."
      echo "Listening to the Yeti X itself gave $(level_words "$(field "${record}" yeti_heard)")."
      ;;
    silent)
      echo "The Yeti X feeds Yeti-Boosted, but Yeti-Boosted picked up ${heard}."
      echo "Listening to the Yeti X itself gave $(level_words "$(field "${record}" yeti_heard)")."
      ;;
  esac
}

# Reads kernel messages and prints what they say about USB: a first line
# naming the likely fault, then each kind of error with its count and
# times, then the count for each device. $1 is usb_devices' table, which
# gives the devices their names and says whether the Yeti X is listed.
#
# A controller counts as stopped from the kernel's "Host System Error" or
# "HC died" about it until a later "new USB bus registered", which the
# kernel logs when the controller starts. A blocked memory access counts
# when the device it names is a USB controller. A disconnect is listed
# and not counted as an error, since unplugging a device logs one too.
usb_fault_report() {
  USB_TABLE="$1" awk -v yeti_id="${YETI_USB_ID}" -v since="${LOG_SINCE_WORDS}" '
    function note(kind, when) {
      count[kind]++
      if (count[kind] == 1) first[kind] = when
      last[kind] = when
    }
    function span(kind) {
      if (count[kind] == 1) return "once, at " first[kind]
      if (first[kind] == last[kind]) return count[kind] " times, all at " first[kind]
      return count[kind] " times, from " first[kind] " to " last[kind]
    }
    function blame(place) {
      if (!(place in errors)) places[++place_count] = place
      errors[place]++
    }
    function started_again(address) {
      return (address in start_line) && start_line[address] > stop_line[address]
    }
    function place_words(place,    parts, hub, child, name) {
      if (index(place, "-port") == 0) {
        name = (place in device) && device[place] != "" ? device[place] : "unnamed device"
        return name " (port " place ")"
      }
      split(place, parts, "-port")
      hub = parts[1]
      child = hub ~ /^usb/ ? substr(hub, 4) "-" parts[2] : hub "." parts[2]
      name = (hub in device) && device[hub] != "" ? device[hub] : "the hub"
      if (child in device) return "port " parts[2] " of " name " (" hub "), where " device[child] " is listed"
      return "port " parts[2] " of " name " (" hub "), where no device is listed"
    }
    BEGIN {
      lines = split(ENVIRON["USB_TABLE"], line, "\n")
      for (i = 1; i <= lines; i++) {
        split(line[i], cell, "\t")
        if (cell[1] == "") continue
        listed++
        device[cell[1]] = cell[3]
        if (cell[2] == yeti_id) yeti_port = cell[1]
      }
    }
    {
      when = substr($1, 12, 8)
      if (match($0, /xhci_hcd [0-9a-f:.]+: /)) {
        address = substr($0, RSTART + 9, RLENGTH - 11)
        controller[address] = 1
        if ($0 ~ /: (WARNING: Host System Error|HC died)/) {
          if (!(address in stop_line)) stopped[++stopped_count] = address
          stop_line[address] = NR
          stop_time[address] = when
        } else if ($0 ~ /: new USB bus registered/) {
          start_line[address] = NR
          start_time[address] = when
        }
      }
      if ($0 ~ /DMAR: \[DMA (Read|Write)/ && match($0, /Request device \[[0-9a-f:.]+\]/)) {
        blocked_address[++blocked_count] = substr($0, RSTART + 16, RLENGTH - 17)
        blocked_time[blocked_count] = when
        next
      }
      kind = ""
      if ($0 ~ /HC probably busted|not part of (current )?TD/) kind = "transfers"
      else if ($0 ~ /reset [A-Za-z-]*[Ss]peed.* USB device number/) kind = "resets"
      else if ($0 ~ /cannot set freq|usb_set_interface failed|device descriptor read|device not accepting address|unable to enumerate USB device/) kind = "unanswered"
      else if ($0 ~ /-port[0-9]+: (Cannot enable|config error)/) kind = "ports"
      else if ($0 ~ /USB disconnect/) kind = "disconnects"
      if (kind == "") next
      note(kind, when)
      if (kind != "disconnects" && match($0, /kernel: usb [^ ]+: /)) blame(substr($0, RSTART + 12, RLENGTH - 14))
    }
    END {
      for (i = 1; i <= blocked_count; i++) if (blocked_address[i] in controller) note("blocked", blocked_time[i])
      for (i = 1; i <= stopped_count; i++) if (!started_again(stopped[i])) down++
      total = stopped_count + count["blocked"] + count["transfers"] + count["resets"] + count["unanswered"] + count["ports"]

      if (down > 0) print "Likely USB fault: a USB controller has stopped working."
      else if (listed > 0 && yeti_port == "") print "Likely USB fault: the system does not list the Yeti X as a USB device, so it is unplugged or has dropped off USB."
      else if (yeti_port != "" && errors[yeti_port] > 0) print "Likely USB fault: the Yeti X is giving USB errors."
      else if (total > 0) print "Likely USB fault: USB errors on a controller or on other devices."
      else print "The kernel logged no USB errors in " since ", so USB may not be the cause."
      if (listed == 0) print "The device manager gave no answer, so this cannot say whether the system lists the Yeti X as a USB device."
      if (total == 0 && count["disconnects"] == 0) exit

      print "In " since " the kernel logged:"
      for (i = 1; i <= stopped_count; i++) {
        address = stopped[i]
        text = "  - The USB controller at " address " stopped working at " stop_time[address]
        if (started_again(address)) print text " and started again at " start_time[address] "."
        else print text " and has not started again."
      }
      if (down > 0) {
        print "    Every device on a stopped controller is cut off until the controller is reset or the laptop restarts."
        print "    restore-usb-controller.sh, in the same folder as this script, resets the main controller without a"
        print "    restart; its --check option says whether it applies."
      }
      if (count["blocked"] > 0) print "  - The system blocked a memory access by a USB controller (a DMAR fault) " span("blocked") "."
      if (count["transfers"] > 0) print "  - A USB controller lost track of data transfers " span("transfers") "."
      if (count["resets"] > 0) print "  - USB devices were reset " span("resets") "."
      if (count["unanswered"] > 0) print "  - USB devices failed setup commands " span("unanswered") "."
      if (count["ports"] > 0) print "  - Hub ports failed to start a device " span("ports") "."
      if (count["disconnects"] > 0) print "  - USB devices disconnected " span("disconnects") ". Unplugging a device logs this too."
      if (place_count > 0) print "  Errors by device, in the order each first gave one:"
      for (i = 1; i <= place_count; i++) print "    " place_words(places[i]) ": " errors[places[i]]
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

# Reads the options, then runs. This is the only code that runs when the
# file is run; reading it in with "source" runs nothing.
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
  run "${log_only}"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
