# shellcheck shell=bash
#
# fix-audio-check.sh
#
# The part of bin/fix-audio.sh that checks the microphone that apps use.
# That is the Yeti X itself, or Yeti-Boosted with --yeti-boosted. It
# sums up what it finds in one word, the verdict, and in sentences. It
# looks at these things:
#   - which microphones the audio services list
#   - what the Yeti X gives when listened to
#   - whether the microphone checked is muted
#   - with --yeti-boosted, which microphone feeds Yeti-Boosted, and what
#     Yeti-Boosted gives when listened to
#
# bin/fix-audio.sh reads this file in when it runs. The file only
# declares functions, so running it by itself does nothing. Its functions
# use that script's constants and its function "bounded". So they work
# only when that script has read this file in.

# Listens to the microphone named $1 for LISTEN_SECONDS. It prints what
# it heard as one line. The line is "nodata" when no sound data arrived.
# It is "silent" when every sample was zero. Otherwise it is "sound
# <loudest> <average>": the loudest sample's level and the average power.
# Both are in decibels, where 0 is the loudest possible. The samples go
# straight into the sums, and none is kept.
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

# Prints the audio services' sources, the microphones among them, one a
# line. The lines are as "pactl list short sources" gives them. Fails
# when the audio services give no answer.
sources_now() {
  bounded "${QUERY_LIMIT_SECONDS}" pactl list short sources 2> /dev/null
}

# Finds the Yeti X's own microphone in sources_now's list $1. Prints its
# name, which starts with YETI_SOURCE_PREFIX, or nothing when the list
# has none.
yeti_among() {
  printf '%s\n' "$1" | awk -F '\t' -v prefix="${YETI_SOURCE_PREFIX}" 'index($2, prefix) == 1 { print $2; exit }'
}

# Succeeds when sources_now's list $1 has Yeti-Boosted.
boosted_among() {
  printf '%s\n' "$1" | awk -F '\t' -v name="${BOOSTED_SOURCE}" '$2 == name { found = 1 } END { exit found ? 0 : 1 }'
}

# Prints the name of each microphone that feeds Yeti-Boosted, one a
# line. It reads them from the connections that "pw-link -l" lists, and
# prints each name once.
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

# Prints one value from a record of "name=value" lines. It takes the
# record $1 and the name $2.
field() {
  printf '%s\n' "$1" | awk -v name="$2" 'index($0, name "=") == 1 { print substr($0, length(name) + 2); exit }'
}

# Prints the name of the microphone checked. That is Yeti-Boosted with
# --yeti-boosted, or else the Yeti X. It takes that name from
# inspect's record $1. It prints nothing when the Yeti X is not listed.
checked_source() {
  if checking_boosted; then
    printf '%s\n' "${BOOSTED_SOURCE}"
  else
    field "$1" yeti
  fi
}

# Looks at the microphone checked as it is now. Prints what it finds as
# a record, one "name=value" line for each of these names:
#   service     yes when the audio services answer, or else no
#   boosted     with --yeti-boosted: yes when Yeti-Boosted exists
#   yeti        the name of the Yeti X's own microphone, or nothing
#   heard       what listen heard on Yeti-Boosted, when it exists
#   yeti_heard  what listen heard on the Yeti X, when it is listed
#   feeders     with --yeti-boosted: what feeds Yeti-Boosted, separated
#               by commas, or nothing
#   muted       yes when the microphone checked is muted in the sound
#               settings. Nothing when that microphone is not listed.
#
# It listens before it reads the feeders. After a restart, that gives the
# audio services a few seconds to connect them.
inspect() {
  local sources yeti service=no boosted=no checked
  if sources="$(sources_now)"; then
    service=yes
  fi
  yeti="$(yeti_among "${sources}")"
  echo "service=${service}"
  if checking_boosted; then
    if boosted_among "${sources}"; then
      boosted=yes
    fi
    echo "boosted=${boosted}"
  fi
  echo "yeti=${yeti}"
  if [ "${boosted}" = yes ]; then
    echo "heard=$(listen "${BOOSTED_SOURCE}")"
  fi
  if [ -n "${yeti}" ]; then
    echo "yeti_heard=$(listen "${yeti}")"
  fi
  checked="${yeti}"
  if checking_boosted; then
    echo "feeders=$(feeders | paste -sd, -)"
    checked="${BOOSTED_SOURCE}"
  fi
  if [ -z "${checked}" ]; then
    echo "muted="
    return
  fi
  echo "muted=$(bounded "${QUERY_LIMIT_SECONDS}" pactl get-source-mute "${checked}" 2> /dev/null | awk '{ print $2 }')"
}

# Decides what the record $1 from inspect means. It prints that as one
# word, the verdict. It tries the words below in order, and prints the
# first that fits. The words marked (b) apply only with --yeti-boosted.
#   no-service  the audio services do not answer
#   no-boosted  (b) Yeti-Boosted does not exist
#   no-yeti     the Yeti X gives the audio services no microphone
#   misfed      (b) the Yeti X's microphone exists, but Yeti-Boosted is
#               not fed by it alone
#   working     the microphone checked picks up sound
#   muted       the microphone checked is muted, and gives no sound
#   not-passed  (b) the Yeti X gives sound and feeds Yeti-Boosted, which
#               gives none
#   silent      the microphone checked gives no sound. With
#               --yeti-boosted, the Yeti X gives none either.
judge() {
  local record="$1" yeti heard=yeti_heard
  if [ "$(field "${record}" service)" != yes ]; then
    echo no-service
    return
  fi
  if checking_boosted && [ "$(field "${record}" boosted)" != yes ]; then
    echo no-boosted
    return
  fi
  yeti="$(field "${record}" yeti)"
  if [ -z "${yeti}" ]; then
    echo no-yeti
    return
  fi
  if checking_boosted; then
    if [ "$(field "${record}" feeders)" != "${yeti}" ]; then
      echo misfed
      return
    fi
    heard=heard
  fi
  case "$(field "${record}" "${heard}")" in
    sound*)
      echo working
      return
      ;;
  esac
  if [ "$(field "${record}" muted)" = yes ]; then
    echo muted
    return
  fi
  if checking_boosted; then
    case "$(field "${record}" yeti_heard)" in
      sound*)
        echo not-passed
        return
        ;;
    esac
  fi
  echo silent
}

# Says in words what one of inspect's records shows. It takes the record
# $1 and judge's verdict $2 for it.
explain() {
  local record="$1" verdict="$2" feeders heard
  if ! checking_boosted; then
    case "${verdict}" in
      working | silent) echo "The ${YETI_NAME} picked up $(level_words "$(field "${record}" yeti_heard)")." ;;
      no-service) echo "The audio services do not answer." ;;
      no-yeti) echo "The ${YETI_NAME} gives the audio services no microphone." ;;
      muted) echo "The ${YETI_NAME} is muted in the sound settings." ;;
    esac
    return
  fi
  feeders="$(field "${record}" feeders)"
  heard="$(level_words "$(field "${record}" heard)")"
  case "${verdict}" in
    working)
      echo "The ${YETI_NAME} feeds Yeti-Boosted, which picked up ${heard}."
      ;;
    no-service)
      echo "The audio services do not answer."
      ;;
    no-boosted)
      echo "Yeti-Boosted does not exist: the audio services did not create it."
      echo "Its definition is ~/.config/pipewire/pipewire.conf.d/yeti-boosted.conf."
      ;;
    no-yeti)
      echo "The ${YETI_NAME} gives the audio services no microphone."
      if [ -n "${feeders}" ]; then
        echo "Yeti-Boosted is carrying another microphone in its place: ${feeders}"
        echo "From that one it picked up ${heard}."
      fi
      ;;
    misfed)
      echo "The ${YETI_NAME}'s microphone is there, but it is not what feeds Yeti-Boosted."
      echo "The ${YETI_NAME}'s microphone: $(field "${record}" yeti)"
      echo "What feeds Yeti-Boosted: ${feeders:-nothing}"
      ;;
    muted)
      echo "The ${YETI_NAME} feeds Yeti-Boosted, but Yeti-Boosted is muted in the sound settings."
      ;;
    not-passed)
      echo "The ${YETI_NAME} gives sound, but Yeti-Boosted, which it feeds, picked up ${heard}."
      echo "Listening to the ${YETI_NAME} itself gave $(level_words "$(field "${record}" yeti_heard)")."
      ;;
    silent)
      echo "The ${YETI_NAME} feeds Yeti-Boosted, but Yeti-Boosted picked up ${heard}."
      echo "Listening to the ${YETI_NAME} itself gave $(level_words "$(field "${record}" yeti_heard)")."
      ;;
  esac
}
