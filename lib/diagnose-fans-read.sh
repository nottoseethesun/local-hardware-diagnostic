# shellcheck shell=bash
#
# diagnose-fans-read.sh
#
# The part of bin/diagnose-fans.sh that reads, once, what decides how
# much heat the laptop makes and how well it loses it: the power profile
# and the processor's settings, the graphics mode and the NVIDIA card,
# the screens, the lid and the charger, and the programs writing to the
# system log.
#
# bin/diagnose-fans.sh reads this file in when it runs. The file only
# declares functions, so running it by itself does nothing. Its functions
# use that script's constants, its paths PROC_ROOT and SYS_ROOT, and its
# functions bounded, note_if_stopped and first_line, so they work only
# when that script has read them in.

# Prints, as facts, the settings that decide how fast the processor may
# run, each "-" or "unknown" when the system does not show it:
#   profile    the power profile, such as Balanced
#   turbo      "on" when the processor may speed up past its base speed
#              in bursts, or "off"
#   max_perf   the top speed allowed, as a percent of the top speed
#   epp        the processor's own setting for speed against power
#   top_speed  the processor's top speed, in MHz
# It asks System76's power tool only for the profile, with no setting,
# and falls back on the firmware's profile when that tool is missing.
power_facts() {
  local cpu="${SYS_ROOT}/devices/system/cpu" text status profile="" value turbo=unknown top
  if command -v system76-power > /dev/null; then
    text="$(bounded "${QUERY_LIMIT_SECONDS}" system76-power profile 2> /dev/null)"
    status=$?
    note_if_stopped "${status}" "${QUERY_LIMIT_SECONDS}" system76-power profile
    profile="$(printf '%s\n' "${text}" | awk -F ': *' '$1 == "Power Profile" { print $2; exit }')"
  fi
  if [ -z "${profile}" ]; then
    profile="$(first_line "${SYS_ROOT}/firmware/acpi/platform_profile")" || profile=unknown
  fi
  printf 'profile\t%s\n' "${profile}"
  if value="$(first_line "${cpu}/intel_pstate/no_turbo")"; then
    case "${value}" in 0) turbo=on ;; 1) turbo=off ;; esac
  elif value="$(first_line "${cpu}/cpufreq/boost")"; then
    case "${value}" in 1) turbo=on ;; 0) turbo=off ;; esac
  fi
  printf 'turbo\t%s\n' "${turbo}"
  value="$(first_line "${cpu}/intel_pstate/max_perf_pct")" || value="-"
  printf 'max_perf\t%s\n' "${value}"
  value="$(first_line "${cpu}/cpu0/cpufreq/energy_performance_preference")" || value="-"
  printf 'epp\t%s\n' "${value:--}"
  top="$(cat "${cpu}"/cpu[0-9]*/cpufreq/cpuinfo_max_freq 2> /dev/null |
    awk '$1 ~ /^[0-9]+$/ && $1 + 0 > most { most = $1 + 0 } END { if (most) printf "%.0f", most / 1000 }')"
  printf 'top_speed\t%s\n' "${top:--}"
}

# Prints, as facts, the graphics mode and the NVIDIA card's state:
#   graphics_mode  as System76's power tool gives it, such as "nvidia" or
#                  "hybrid", or "unknown"
#   gpu            "none" when there is no NVIDIA card; "asleep"; or
#                  "awake" and what nvidia_facts adds, or "awake" and
#                  "no-tool" when nvidia-smi is not installed
# A card that is asleep is left asleep: nvidia-smi is not run, since
# asking the card anything wakes it.
graphics_facts() {
  local text status mode=unknown dev vendor class state
  if command -v system76-power > /dev/null; then
    text="$(bounded "${QUERY_LIMIT_SECONDS}" system76-power graphics 2> /dev/null)"
    status=$?
    note_if_stopped "${status}" "${QUERY_LIMIT_SECONDS}" system76-power graphics
    if [ "${status}" = 0 ] && [ -n "${text}" ]; then
      mode="${text%%$'\n'*}"
    fi
  fi
  printf 'graphics_mode\t%s\n' "${mode}"
  for dev in "${SYS_ROOT}"/bus/pci/devices/*; do
    vendor="$(first_line "${dev}/vendor")" || continue
    class="$(first_line "${dev}/class")" || continue
    [ "${vendor}" = "${NVIDIA_VENDOR}" ] && [ "${class#"${DISPLAY_CLASS}"}" != "${class}" ] || continue
    state="$(first_line "${dev}/power/runtime_status")" || state=unknown
    if [ "${state}" = suspended ]; then
      printf 'gpu\tasleep\n'
    elif command -v nvidia-smi > /dev/null; then
      nvidia_facts
    else
      printf 'gpu\tawake\tno-tool\n'
    fi
    return 0
  done
  printf 'gpu\tnone\n'
}

# Prints, as facts, what nvidia-smi, the NVIDIA card's tool, says of the
# card:
#   gpu       "awake", its name, its performance state (P0 is the
#             fastest), its power draw in watts, as it is and as a whole
#             number, how busy it is in percent, its clock and top clock
#             in MHz, and its temperature in °C, each "-" when unknown;
#             or "awake" alone when the tool gives no answer
#   gpu_user  a program using the card: its average share of the card
#             over GPU_SAMPLES seconds, in percent, its name, and
#             "computing" or "graphics". Busiest first, and only those
#             with a share of 1% or more. Some programs, such as browsers
#             built on Chromium, write their arguments into their name,
#             and nvidia-smi gives that name as it is, so the name is cut
#             at its first " -", and a folder before it is left out.
nvidia_facts() {
  local query status users
  query="$(bounded "${NVIDIA_LIMIT_SECONDS}" nvidia-smi \
    --query-gpu=name,pstate,power.draw,utilization.gpu,clocks.gr,clocks.max.gr,temperature.gpu \
    --format=csv,noheader,nounits 2> /dev/null)"
  status=$?
  note_if_stopped "${status}" "${NVIDIA_LIMIT_SECONDS}" nvidia-smi --query-gpu
  if [ "${status}" != 0 ] || [ -z "${query}" ]; then
    printf 'gpu\tawake\n'
    return 0
  fi
  printf '%s\n' "${query}" | awk -F ', *' '
    function known(value) { return (value == "" || value ~ /^\[/) ? "-" : value }
    NR == 1 {
      watts = known($3)
      printf "gpu\tawake\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", known($1), known($2), \
        (watts == "-" ? "-" : sprintf("%.1f", watts)), (watts == "-" ? 0 : int(watts + 0.5)), \
        known($4), known($5), known($6), known($7)
    }'
  users="$(bounded "${NVIDIA_LIMIT_SECONDS}" nvidia-smi pmon --select u --count "${GPU_SAMPLES}" 2> /dev/null)"
  note_if_stopped "$?" "${NVIDIA_LIMIT_SECONDS}" nvidia-smi pmon
  printf '%s\n' "${users}" | awk -v samples="${GPU_SAMPLES}" '
    /^# *gpu/ {
      for (i = 2; i <= NF; i++) {
        if ($i == "type") type = i - 1
        if ($i == "sm") sm = i - 1
        if ($i == "command") command = i - 1
      }
      next
    }
    /^#/ || !command || NF < command { next }
    {
      name = $command
      for (i = command + 1; i <= NF; i++) name = name " " $i
      sub(/ -.*/, "", name)
      sub(/^.*\//, "", name)
      if (name == "") next
      if (!(name in share)) order[++n] = name
      share[name] += (sm && $sm ~ /^[0-9]+$/) ? $sm : 0
      if (type && $type ~ /C/) computing[name] = 1
    }
    END {
      for (i = 1; i <= n; i++) {
        average = share[order[i]] / samples
        if (average >= 1) {
          printf "gpu_user\t%.0f\t%s\t%s\n", average, order[i], (order[i] in computing) ? "computing" : "graphics"
        }
      }
    }' | sort -t $'\t' -k2,2nr -s
}

# Prints, as facts, each screen that is connected: "screen", its
# connector, such as HDMI-A-1, the driver of the graphics it hangs on,
# "built-in" or "external", and "on", "off" or "-" when the driver does
# not say. NVIDIA's own driver reports every screen as off, even one in
# use, so for its screens this gives "-".
screen_facts() {
  local output status name card driver where enabled state
  for output in "${SYS_ROOT}"/class/drm/card[0-9]*-*; do
    status="$(first_line "${output}/status")" || continue
    [ "${status}" = connected ] || continue
    name="${output##*/}"
    card="${name%%-*}"
    driver="$(readlink -f "${SYS_ROOT}/class/drm/${card}/device/driver")"
    driver="${driver##*/}"
    case "${name#*-}" in
      eDP-* | LVDS-* | DSI-*) where=built-in ;;
      *) where=external ;;
    esac
    state="-"
    if [ "${driver}" != nvidia ] && enabled="$(first_line "${output}/enabled")"; then
      case "${enabled}" in
        enabled) state=on ;;
        disabled) state=off ;;
      esac
    fi
    printf 'screen\t%s\t%s\t%s\t%s\n' "${name#*-}" "${driver:-unknown}" "${where}" "${state}"
  done
}

# Prints, as facts, whether the lid is open, and the charger and the
# battery:
#   lid      "open" or "closed"
#   ac       "on" when a charger is plugged in, or "off"
#   battery  its charge in percent, and its state, such as Charging
# The batteries of a wireless mouse or keyboard are left out.
power_supply_facts() {
  local lid state supply type online scope capacity status
  for lid in "${PROC_ROOT}"/acpi/button/lid/*/state; do
    state="$(first_line "${lid}")" || continue
    printf 'lid\t%s\n' "${state##* }"
    break
  done
  for supply in "${SYS_ROOT}"/class/power_supply/*; do
    type="$(first_line "${supply}/type")" || continue
    case "${type}" in
      Mains)
        online="$(first_line "${supply}/online")" || continue
        if [ "${online}" = 1 ]; then
          printf 'ac\ton\n'
        else
          printf 'ac\toff\n'
        fi
        ;;
      Battery)
        scope="$(first_line "${supply}/scope")" || scope=""
        [ "${scope}" != Device ] || continue
        capacity="$(first_line "${supply}/capacity")" || capacity="-"
        status="$(first_line "${supply}/status")" || status="-"
        printf 'battery\t%s\t%s\n' "${capacity:--}" "${status:--}"
        ;;
    esac
  done
}

# Prints, as facts, how many lines the system log took in LOG_SINCE, and
# which programs wrote the most:
#   log_total   the number of lines, or "-" when the log could not be read
#   log_writer  the number of lines a program wrote, and the program's
#               name, for the three that wrote the most, most first
# It counts the lines and keeps none of them: their text can name files
# and people.
log_facts() {
  local counted status
  counted="$(bounded "${JOURNAL_LIMIT_SECONDS}" journalctl --since="${LOG_SINCE}" --no-pager --quiet -o short-unix 2> /dev/null |
    awk '
      /^[0-9]+\.[0-9]+ / {
        name = $3
        sub(/\[[0-9]+\]:$/, "", name)
        sub(/:$/, "", name)
        if (!(name in lines)) order[++n] = name
        lines[name]++
        total++
      }
      END {
        printf "log_total\t%d\n", total
        for (r = 1; r <= 3; r++) {
          best = ""
          for (i = 1; i <= n; i++) {
            name = order[i]
            if (!(name in shown) && (best == "" || lines[name] > lines[best])) best = name
          }
          if (best == "") break
          shown[best] = 1
          printf "log_writer\t%d\t%s\n", lines[best], best
        }
      }'
    exit "${PIPESTATUS[0]}")"
  status=$?
  if [ "${status}" != 0 ]; then
    note_if_stopped "${status}" "${JOURNAL_LIMIT_SECONDS}" journalctl --since="${LOG_SINCE}"
    printf 'log_total\t-\n'
    return 0
  fi
  printf '%s\n' "${counted}"
}
