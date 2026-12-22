# shellcheck shell=bash
#
# diagnose-fans-explain.sh
#
# This file is a part of bin/diagnose-fans.sh, which says why the
# laptop's fans run. This part words the report. The report first gives
# what the script measured. Then it gives the likely reasons for the
# fans, largest first. Each reason comes with what could help.
#
# The report is made from the facts that the other parts print. A fact
# is a line: a kind, then its values, separated by tabs.
#
# bin/diagnose-fans.sh reads this file in when it runs. The file only
# declares functions, so running it by itself does nothing. Its functions
# use that script's constants. So they work only when that script has
# read them in.

# Prints the values of the first fact of kind $2 among the facts $1. They
# stay separated by tabs. Fails when there is none.
fact() {
  local kind values
  while IFS=$'\t' read -r kind values; do
    if [ "${kind}" = "$2" ]; then
      printf '%s\n' "${values}"
      return 0
    fi
  done <<< "$1"
  return 1
}

# Prints the values of each fact of kind $2 among the facts $1. Each
# fact's values take a line.
facts_of() {
  local kind values
  while IFS=$'\t' read -r kind values; do
    if [ "${kind}" = "$2" ]; then
      printf '%s\n' "${values}"
    fi
  done <<< "$1"
}

# Prints the whole number $1 with commas between groups of three digits.
# So 48714 becomes 48,714. Prints anything else as it is.
grouped() {
  local number="$1" text=""
  case "${number}" in
    "" | *[!0-9]*)
      printf '%s' "${number}"
      return 0
      ;;
  esac
  while [ "${#number}" -gt 3 ]; do
    text=",${number: -3}${text}"
    number="${number:0:${#number}-3}"
  done
  printf '%s%s' "${number}" "${text}"
}

# Prints the number $1 and the word $2. The word gets an "s" unless the
# number is 1.
counted() {
  if [ "$1" = 1 ]; then
    printf '%s %s' "$1" "$2"
  else
    printf '%s %ss' "$1" "$2"
  fi
}

# Prints the text $3, wrapped at 78 columns. Its first line starts with
# the prefix $1, and each other line with $2.
say() {
  printf '%s\n' "$3" | awk -v first="$1" -v rest="$2" '
    {
      n = split($0, words, " ")
      line = first
      fresh = 1
      for (i = 1; i <= n; i++) {
        if (!fresh && length(line) + 1 + length(words[i]) > 78) {
          print line
          line = rest
          fresh = 1
        }
        line = line (fresh ? "" : " ") words[i]
        fresh = 0
      }
      print line
    }'
}

# Prints a plain name for a part, from the name its driver gives it. The
# name of a wireless device's battery holds the device's serial number.
# So such a part is called only "wireless device". A name it does not
# know comes out as it is.
plain_part() {
  case "$1" in
    spd5118 | jc42 | ee1004) echo "memory module" ;;
    "nvme "*) echo "disk ${1#nvme }" ;;
    nvme) echo "disk" ;;
    r8169* | r8152* | e1000e* | igb* | igc* | atlantic*) echo "network chip" ;;
    iwlwifi* | ath1[01]k* | mt79* | rtw*) echo "Wi-Fi chip" ;;
    acpitz) echo "board" ;;
    BAT*) echo "battery" ;;
    pch_*) echo "chipset" ;;
    amdgpu | nouveau | radeon) echo "graphics card" ;;
    hid_*) echo "wireless device" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# Prints the plain name of the part $1. When its sensor has a label, $2,
# it follows in brackets.
part_words() {
  local name
  name="$(plain_part "$1")"
  if [ "$2" = "-" ]; then
    printf '%s' "${name}"
  else
    printf '%s (%s)' "${name}" "$2"
  fi
}

# Prints a plain name for the graphics a screen hangs on, from its
# driver's name.
plain_driver() {
  case "$1" in
    i915 | xe) echo "Intel graphics" ;;
    nvidia | nouveau) echo "NVIDIA card" ;;
    amdgpu | radeon) echo "AMD graphics" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# Prints the report's section on the fans, over the watch of $2 seconds.
# It gives their speeds, and the temperatures the laptop sets them from.
details_fans() {
  local label low mean high percent line temps="" found=0
  echo "FANS, over ${2} seconds (lowest / average / highest)"
  while IFS=$'\t' read -r label low mean high percent; do
    [ -n "${label}" ] || continue
    found=1
    line="${label}: $(grouped "${low}") / $(grouped "${mean}") / $(grouped "${high}") RPM"
    [ "${percent}" = "-" ] || line+=", at ${percent}% of full speed on average"
    say "  " "    " "${line}"
  done <<< "$(facts_of "$1" fan)"
  [ "${found}" = 1 ] || echo "  The system shows no fan speeds."
  while IFS=$'\t' read -r label low mean high; do
    [ -n "${label}" ] || continue
    temps+="${temps:+, }${label} ${low} / ${mean} / ${high}°C"
  done <<< "$(facts_of "$1" fan_temp)"
  [ -z "${temps}" ] || say "  " "    " "The laptop sets their speed from these temperatures: ${temps}."
}

# Prints the report's section on the processor, over the watch of $2
# seconds. It gives how busy, fast and hot it was, and how long heat
# slowed it. Then it gives the processor's settings.
details_processor() {
  local threads busy percent centi apps system hardware waiting mean most top low average high
  local point limit offset slowed share hours days
  echo "PROCESSOR"
  threads="$(fact "$1" threads)" || threads="-"
  if IFS=$'\t' read -r busy percent centi < <(fact "$1" busy) &&
    IFS=$'\t' read -r apps system hardware waiting < <(fact "$1" busy_kinds); then
    say "  " "    " "Busy: ${busy} of its ${threads} threads on average (${percent}%): apps ${apps}%, the system's own work ${system}%, hardware events ${hardware}%. Waiting for a disk: ${waiting}%."
  fi
  if IFS=$'\t' read -r mean most < <(fact "$1" speed); then
    top="$(fact "$1" top_speed)" || top="-"
    say "  " "    " "Speed: $(grouped "${mean}") MHz on average, at most $(grouped "${most}") MHz. Its top speed is $(grouped "${top}") MHz."
  fi
  if IFS=$'\t' read -r low average high < <(fact "$1" package_temp); then
    if ! IFS=$'\t' read -r point limit offset < <(fact "$1" throttle_point); then
      say "  " "    " "Temperature: ${low} / ${average} / ${high}°C."
    elif [ "${offset}" = "-" ]; then
      say "  " "    " "Temperature: ${low} / ${average} / ${high}°C. Heat slows it from ${point}°C, its critical mark."
    else
      say "  " "    " "Temperature: ${low} / ${average} / ${high}°C. Heat slows it from ${point}°C: its critical mark of ${limit}°C less an offset of ${offset}."
    fi
  fi
  slowed="$(fact "$1" throttle_window)" || slowed="-"
  IFS=$'\t' read -r share hours days < <(fact "$1" throttle_total) || share="-"
  if [ "${slowed}" = "-" ] || [ "${share}" = "-" ]; then
    echo "  The system does not show how long heat slowed it."
  else
    say "  " "    " "Slowed by heat: ${slowed}% of these ${2} seconds, and ${share}% of the time since the laptop started ${days} days ago (${hours} hours)."
  fi
  say "  " "    " "Power profile: $(fact "$1" profile). Turbo: $(fact "$1" turbo). Top speed allowed: $(fact "$1" max_perf)%. Its own energy setting: $(fact "$1" epp)."
}

# Prints the report's section on the apps and services that kept the
# processor busiest.
details_apps() {
  local threads centi name programs found=0
  echo "BUSIEST APPS AND SERVICES, in threads kept busy on average"
  while IFS=$'\t' read -r threads centi name programs; do
    [ -n "${name}" ] || continue
    found=1
    if [ "${programs}" = "-" ]; then
      say "  ${threads}  " "        " "${name}"
    else
      say "  ${threads}  " "        " "${name}: ${programs}"
    fi
  done <<< "$(facts_of "$1" app)"
  [ "${found}" = 1 ] || echo "  None used a share that shows."
}

# Prints the report's section on the graphics. It gives the graphics
# mode, the NVIDIA card's state and the programs using it. Then it lists
# the screens.
details_graphics() {
  local state name pstate watts whole use clock top heat share user kind users="" screens=""
  local connector driver where on words
  echo "GRAPHICS"
  echo "  Graphics mode: $(fact "$1" graphics_mode)"
  IFS=$'\t' read -r state name pstate watts whole use clock top heat < <(fact "$1" gpu)
  case "${state}:${name:-}" in
    none:*) echo "  No NVIDIA graphics card was found." ;;
    asleep:*) say "  " "    " "The NVIDIA card is asleep, so it adds no heat. It was not asked anything, since asking would wake it." ;;
    awake:no-tool) say "  " "    " "The NVIDIA card is awake. nvidia-smi, NVIDIA's tool, is not installed, so its power draw and use cannot be read." ;;
    awake:) say "  " "    " "The NVIDIA card is awake, but nvidia-smi, NVIDIA's tool, gave no answer." ;;
    *) say "  " "    " "${name}: awake, performance state ${pstate}, ${watts} W, ${use}% busy, clock $(grouped "${clock}") of $(grouped "${top}") MHz, ${heat}°C." ;;
  esac
  while IFS=$'\t' read -r share user kind; do
    [ -n "${user}" ] || continue
    users+="${users:+, }${user} ${share}%"
    [ "${kind}" != computing ] || users+=" (computing)"
  done <<< "$(facts_of "$1" gpu_user)"
  [ -z "${users}" ] || say "  " "    " "Busiest on it: ${users}."
  while IFS=$'\t' read -r connector driver where on; do
    [ -n "${connector}" ] || continue
    words="$(plain_driver "${driver}")"
    [ "${on}" = "-" ] || words+=", ${on}"
    if [ "${where}" = built-in ]; then
      screens+="${screens:+, }built-in ${connector} (${words})"
    else
      screens+="${screens:+, }${connector} (${words})"
    fi
  done <<< "$(facts_of "$1" screen)"
  say "  " "    " "Screens: ${screens:-none connected}."
}

# Prints the report's section on the charger, the battery and the lid.
details_power() {
  local line="" ac charge status lid
  echo "POWER AND LID"
  ac="$(facts_of "$1" ac)"
  case "${ac}" in
    *on*) line="Plugged in." ;;
    *off*) line="On battery." ;;
  esac
  if IFS=$'\t' read -r charge status < <(fact "$1" battery); then
    line+="${line:+ }Battery: ${charge}%, ${status}."
  fi
  if lid="$(fact "$1" lid)"; then
    line+="${line:+ }Lid: ${lid}."
  fi
  say "  " "    " "${line:-The system shows no charger, battery or lid.}"
}

# Prints the last sections of what the script measured:
#   - the parts other than the processor that were warm
#   - the disks that read or wrote
#   - the programs that wrote most to the system log
#   - any command stopped at its time limit
details_rest() {
  local part label high mark crit line found=0 disk wrote read total count name writers=""
  echo "OTHER WARM PARTS, ${WARM_C}°C or more at their highest"
  while IFS=$'\t' read -r part label high mark crit; do
    [[ "${high}" =~ ^[0-9]+$ ]] && [ "${high}" -ge "${WARM_C}" ] || continue
    found=1
    line="$(part_words "${part}" "${label}"): ${high}°C"
    if [ "${mark}" != "-" ] && [ "${crit}" != "-" ]; then
      line+=" (its high mark ${mark}°C, critical ${crit}°C)"
    elif [ "${crit}" != "-" ]; then
      line+=" (critical ${crit}°C)"
    fi
    say "  " "    " "${line}"
  done <<< "$(facts_of "$1" part_temp)"
  [ "${found}" = 1 ] || echo "  None."
  echo
  echo "DISKS, those that read or wrote 0.1 MB a second or more"
  found=0
  while IFS=$'\t' read -r disk wrote read; do
    [ -n "${disk}" ] || continue
    [ "${wrote}" != 0.0 ] || [ "${read}" != 0.0 ] || continue
    found=1
    echo "  ${disk}: wrote ${wrote} MB/s, read ${read} MB/s"
  done <<< "$(facts_of "$1" disk)"
  [ "${found}" = 1 ] || echo "  None."
  echo
  echo "SYSTEM LOG, ${LOG_SINCE_WORDS}"
  total="$(fact "$1" log_total)" || total="-"
  while IFS=$'\t' read -r count name; do
    [ -n "${name}" ] || continue
    writers+="${writers:+, }${name} $(grouped "${count}")"
  done <<< "$(facts_of "$1" log_writer)"
  if [ "${total}" = "-" ]; then
    echo "  It could not be read."
  else
    say "  " "    " "$(counted "$(grouped "${total}")" line).${writers:+ The most from: ${writers}.}"
  fi
  if [ -n "$(facts_of "$1" note)" ]; then
    echo
    echo "NOTES"
    while IFS= read -r line; do
      [ -z "${line}" ] || say "  " "    " "${line}"
    done <<< "$(facts_of "$1" note)"
  fi
}

# Prints the report's sections on what the script measured, from the
# facts $1.
print_details() {
  local window
  window="$(fact "$1" window)" || window="-"
  details_fans "$1" "${window}"
  echo
  details_processor "$1" "${window}"
  echo
  details_apps "$1"
  echo
  details_graphics "$1"
  echo
  details_power "$1"
  echo
  details_rest "$1"
}

# Prints one reason for the fans, as a line for print_reasons to sort.
# Its fields are the score $1, the reason $2 and what could help $3. The
# higher the score, the earlier the reason comes.
reason() {
  printf '%s\t%s\t%s\n' "$1" "$2" "$3"
}

# The reason when the processor ran hot. It counts when the processor
# came within 2°C of where heat slows it. It counts too when heat slowed
# it during the watch.
reason_heat() {
  local low average high point limit offset slowed mean most top profile text help
  IFS=$'\t' read -r low average high < <(fact "$1" package_temp) || return 0
  IFS=$'\t' read -r point limit offset < <(fact "$1" throttle_point) || point="-"
  slowed="$(fact "$1" throttle_window)" || slowed="-"
  if ! { [ "${point}" != "-" ] && [ "${high}" -ge $((point - 2)) ]; } &&
    ! { [ "${slowed}" != "-" ] && [ "${slowed}" -gt 0 ]; }; then
    return 0
  fi
  text="The processor ran hot: up to ${high}°C"
  [ "${point}" = "-" ] || text+=", where heat slows it from ${point}°C"
  text+="."
  [ "${slowed}" = "-" ] || text+=" Heat slowed it for ${slowed}% of these $(fact "$1" window) seconds."
  IFS=$'\t' read -r mean most < <(fact "$1" speed) || most=0
  top="$(fact "$1" top_speed)" || top="-"
  profile="$(fact "$1" profile)" || profile=unknown
  if [ "$(fact "$1" turbo)" = on ] && [[ "${top}" =~ ^[0-9]+$ ]] && [ "${most}" -ge $((top * 8 / 10)) ]; then
    text+=" It sped up to $(grouped "${most}") MHz at times, near its top speed of $(grouped "${top}") MHz: turbo is on in the ${profile} power profile, and those bursts make the most heat."
  fi
  case "${profile,,}" in
    battery | low-power | power-saver | quiet | cool)
      help="The power profile already holds the processor back. Close what keeps it busy, and keep the vents clear."
      ;;
    *) help="$(slower_profile_help "$(fact "$1" profile_tool)" "${profile,,}")" ;;
  esac
  reason $((40 + ${slowed/-/0})) "${text}" "${help}"
}

# What could help when the power profile lets the processor run fast. $1
# is the tool that gave the profile, and $2 the profile, in lowercase.
# The test it suggests uses that same tool. Without one, it points to the
# system's power settings.
slower_profile_help() {
  local back="afterwards"
  case "$1" in
    system76-power)
      [[ "$2" =~ ^(balanced|performance)$ ]] && back="with: system76-power profile $2"
      printf '%s' "As a test, switch to the Battery power profile for ten minutes, from the top bar's menu or with: system76-power profile battery. It caps the processor at half speed with no turbo, so it runs cooler and slower. Then run this again, and switch back ${back}."
      ;;
    powerprofilesctl)
      [[ "$2" =~ ^(balanced|performance)$ ]] && back="with: powerprofilesctl set $2"
      printf '%s' "As a test, switch to the Power Saver mode for ten minutes, from the top bar's menu or with: powerprofilesctl set power-saver. It tells the processor to save power before speed, so it runs cooler and slower. Then run this again, and switch back ${back}."
      ;;
    *)
      printf '%s' "As a test, choose a power-saving mode for ten minutes, in the system's power settings. Then run this again, and switch back afterwards."
      ;;
  esac
}

# The reason when the NVIDIA card was awake and working. It counts when
# the card drew 10 W or more. It counts too when a program computed on
# it. It needs an answer from the card's tool.
reason_graphics() {
  local state name pstate watts whole use clock top heat share user kind users="" computing=""
  local connector driver where on outside=0 ports="" mode text help score
  IFS=$'\t' read -r state name pstate watts whole use clock top heat < <(fact "$1" gpu) || return 0
  [ "${state}" = awake ] && [[ "${whole:-}" =~ ^[0-9]+$ ]] || return 0
  while IFS=$'\t' read -r share user kind; do
    [ -n "${user}" ] || continue
    users+="${users:+, }${user} ${share}%"
    [ "${kind}" != computing ] || computing+="${computing:+, }${user}"
  done <<< "$(facts_of "$1" gpu_user)"
  [ "${whole}" -ge 10 ] || [ -n "${computing}" ] || return 0
  while IFS=$'\t' read -r connector driver where on; do
    [ "${where}" != external ] || outside=$((outside + 1))
    [ "${driver}" != nvidia ] || ports+="${ports:+, }${connector}"
  done <<< "$(facts_of "$1" screen)"
  text="The NVIDIA graphics card drew ${watts} W and was ${use}% busy, at performance state ${pstate}"
  [ "${pstate}" != P0 ] || text+=", its fastest"
  text+="."
  mode="$(fact "$1" graphics_mode)" || mode=unknown
  if [ "${mode}" = nvidia ]; then
    text+=" The graphics mode is NVIDIA, so this card draws the whole desktop"
    [ "${outside}" = 0 ] || text+=", here on $(counted "${outside}" "outside screen")"
    text+="."
    help="In hybrid graphics mode the Intel graphics draws the desktop and the NVIDIA card can rest"
    [ -z "${ports}" ] || help+=", though a screen on one of the card's own ports, here ${ports}, keeps it awake"
    help+=". Switch with: system76-power graphics hybrid, then restart, and run this again to compare."
  else
    help="Close the programs using it when you do not need them"
    [ -z "${ports}" ] || help+=", or, as a test, unplug the screen on its port ${ports}"
    help+="."
  fi
  [ -z "${users}" ] || text+=" Busiest on it: ${users}."
  score=$((whole * 3 / 2))
  if [ -n "${computing}" ]; then
    text+=" Computing on it: ${computing}."
    help="Stop ${computing} when you do not need it. ${help}"
    score=$((score + 50))
  fi
  reason "${score}" "${text}" "${help}"
}

# The reason when the processor was busy. It counts when one thread or
# more was kept busy on average. It counts too when one app kept half a
# thread or more busy.
reason_load() {
  local busy percent centi threads share whole name programs apps="" count=0 first=0
  IFS=$'\t' read -r busy percent centi < <(fact "$1" busy) || return 0
  threads="$(fact "$1" threads)"
  while IFS=$'\t' read -r share whole name programs; do
    [ -n "${name}" ] || continue
    [ "${count}" -lt 3 ] || break
    [ "${count}" -gt 0 ] || first="${whole}"
    apps+="${apps:+, }${name} ${share}"
    count=$((count + 1))
  done <<< "$(facts_of "$1" app)"
  [ "${centi}" -ge 100 ] || [ "${first}" -ge 50 ] || return 0
  reason $((centi * 12 / 100)) \
    "The processor was busy with ${busy} of its ${threads} threads on average.${apps:+ The busiest: ${apps}.}" \
    "An app you are not using should use almost none. One that uses much more may be busy with a page, or stuck; closing that page, or the app, and opening it again often helps."
}

# The reason when heat often slowed the processor since the laptop
# started. It counts when that was 5% or more of the time.
reason_history() {
  local share hours days
  IFS=$'\t' read -r share hours days < <(fact "$1" throttle_total) || return 0
  [[ "${share}" =~ ^[0-9]+$ ]] && [ "${share}" -ge 5 ] || return 0
  reason $((10 + share / 2)) \
    "Since the laptop started ${days} days ago, heat slowed the processor for ${share}% of the time, ${hours} hours in all." \
    "This counts heavy work too. If it stays high on days of light work, dust in the fans and vents, or old heat paste, may be holding the cooling back; cleaning them, or asking the maker's support team, would help."
}

# The other reasons, each with a fixed score, highest first:
#   - other parts that reached HOT_C
#   - a charging battery
#   - a closed lid
#   - disks that wrote BUSY_DISK_MB MB a second or more
#   - a program that wrote LOG_FLOOD_LINES lines or more to the system log
reason_rest() {
  local part label high mark crit parts="" charge status count name rate whole
  while IFS=$'\t' read -r part label high mark crit; do
    [[ "${high}" =~ ^[0-9]+$ ]] && [ "${high}" -ge "${HOT_C}" ] || continue
    parts+="${parts:+, }$(part_words "${part}" "${label}") ${high}°C"
  done <<< "$(facts_of "$1" part_temp)"
  if [ -n "${parts}" ]; then
    reason 8 "Other parts are hot as well: ${parts}. The heat of the processor and the graphics card warms the whole inside." \
      "Keep the vents clear, with the laptop on a hard surface or raised at the back."
  fi
  if IFS=$'\t' read -r charge status < <(fact "$1" battery) && [ "${status}" = Charging ]; then
    reason 7 "The battery is charging, at ${charge}%." "Charging makes heat of its own. This passes once the battery is full."
  fi
  if [ "$(fact "$1" lid)" = closed ]; then
    reason 6 "The lid is closed." "Laptops lose some heat through the keyboard, which a closed lid covers. Try it with the lid open."
  fi
  if IFS=$'\t' read -r rate whole < <(fact "$1" disks_written) && [ "${whole}" -ge "${BUSY_DISK_MB}" ]; then
    reason 5 "The disks wrote ${rate} MB a second." \
      "A backup, a download or an app syncing files would explain it. Writing that much keeps the disks and the processor working."
  fi
  if IFS=$'\t' read -r count name < <(fact "$1" log_writer) && [ "${count}" -ge "${LOG_FLOOD_LINES}" ]; then
    reason 3 "${name} wrote $(grouped "${count}") lines to the system log in ${LOG_SINCE_WORDS}: it repeats something, likely an error, over and over." \
      "That costs some processor time, and fills the log, which then reaches back fewer days. It is worth a look on its own."
  fi
}

# Prints how fast the fans ran, as the opening of the reasons. It also
# gives the temperatures the laptop sets their speed from.
opening() {
  local label low mean high percent fans="" sum=0 count=0 temps=""
  while IFS=$'\t' read -r label low mean high percent; do
    [ -n "${label}" ] || continue
    fans+="${fans:+, }${label} $(grouped "${mean}") RPM"
    if [ "${percent}" != "-" ]; then
      sum=$((sum + percent))
      count=$((count + 1))
    fi
  done <<< "$(facts_of "$1" fan)"
  while IFS=$'\t' read -r label low mean high; do
    [ -n "${label}" ] || continue
    temps+="${temps:+, }${label} ${mean}°C"
  done <<< "$(facts_of "$1" fan_temp)"
  temps="${temps:+ The laptop sets their speed from these temperatures, on average: ${temps}.}"
  if [ -z "${fans}" ]; then
    say "" "" "The system shows no fan speeds, so this cannot say how fast the fans ran. What follows is what made heat in the laptop."
  elif [ "${count}" -gt 0 ]; then
    say "" "" "The fans ran at $((sum / count))% of full speed on average: ${fans}.${temps}"
  else
    say "" "" "The fans ran at, on average: ${fans}.${temps}"
  fi
}

# Prints the likely reasons for the fans, from the facts $1. They come
# largest first, each with what could help. When no reason applies, it
# says that nothing stands out.
print_reasons() {
  local list score text help number=0
  echo "WHY THE FANS ARE RUNNING"
  echo
  opening "$1"
  list="$(
    reason_heat "$1"
    reason_graphics "$1"
    reason_load "$1"
    reason_history "$1"
    reason_rest "$1"
  )"
  if [ -z "${list}" ]; then
    echo
    say "" "" "Nothing measured here stands out as a cause: the processor stayed below the temperature at which heat slows it, the NVIDIA card was asleep or drew little, and no app kept the processor busy. If the fans are loud all the same, run this again while they are."
    return 0
  fi
  while IFS=$'\t' read -r score text help; do
    number=$((number + 1))
    echo
    say "${number}. " "   " "${text}"
    say "   " "   " "What could help: ${help}"
  done < <(printf '%s\n' "${list}" | sort -t $'\t' -k1,1nr -s)
}
