# shellcheck shell=bash
#
# diagnose-fans-sample.sh
#
# The part of bin/diagnose-fans.sh that measures over the watch: the
# sensors, read once a second, and the counts of processor time, of the
# time heat slowed the processor, and of disk writes, read at the start
# of the watch and at its end.
#
# bin/diagnose-fans.sh reads this file in when it runs. The file only
# declares functions, so running it by itself does nothing. Its functions
# use that script's constants, its paths PROC_ROOT and SYS_ROOT, and its
# function first_line, so they work only when that script has read them
# in.

# Prints the sensors to read during the watch, a line each, as four
# fields separated by tabs: the kind, "temp", "fan" or "pwm" (a fan's
# setting, from 0 to 255), the part it belongs to, its label, and its
# file. A part is named for its driver, and a disk for its device, such
# as "nvme nvme0". A sensor with no label gets "-". Then a line of kind
# "speed" for the speed of each processor thread.
find_sensors() {
  local dir part device file base kind label
  for dir in "${SYS_ROOT}"/class/hwmon/hwmon*; do
    part="$(first_line "${dir}/name")" || continue
    if [ "${part}" = nvme ] && device="$(readlink -f "${dir}/device")"; then
      part="nvme ${device##*/}"
    fi
    for file in "${dir}"/temp*_input "${dir}"/fan*_input "${dir}"/pwm[0-9]; do
      [ -e "${file}" ] || continue
      base="${file##*/}"
      case "${base}" in
        temp*)
          kind=temp
          label="$(first_line "${dir}/${base%_input}_label")" || label="-"
          ;;
        fan*)
          kind=fan
          label="$(first_line "${dir}/${base%_input}_label")" || label="fan ${base//[!0-9]/}"
          ;;
        *)
          kind=pwm
          label="$(first_line "${dir}/fan${base#pwm}_label")" || label="fan ${base#pwm}"
          ;;
      esac
      printf '%s\t%s\t%s\t%s\n' "${kind}" "${part}" "${label:--}" "${file}"
    done
  done
  for file in "${SYS_ROOT}"/devices/system/cpu/cpu[0-9]*/cpufreq/scaling_cur_freq; do
    [ -e "${file}" ] || continue
    base="${file%/cpufreq/*}"
    printf 'speed\tprocessor\t%s\t%s\n' "${base##*/}" "${file}"
  done
}

# Prints one reading of the sensors that $1 lists, as find_sensors prints
# them: the line of each sensor with its value added as a fifth field. A
# sensor that gives no value now is left out.
read_sensors() {
  local kind part label file value
  while IFS=$'\t' read -r kind part label file; do
    [ -n "${file}" ] || continue
    value=""
    { IFS= read -r value || [ -n "${value}" ]; } 2> /dev/null < "${file}" || continue
    printf '%s\t%s\t%s\t%s\t%s\n' "${kind}" "${part}" "${label}" "${file}" "${value}"
  done <<< "$1"
}

# Prints, for each temperature sensor that $1 lists, the marks the system
# gives it, in thousandths of a °C: "limit", the sensor's file, its high
# mark and its critical mark, each "-" when there is none. Then "tcc" and
# the offset, in °C, below its critical mark at which the processor's own
# heat control starts slowing it, when the system shows one.
sensor_limits() {
  local kind part label file high crit device type offset
  while IFS=$'\t' read -r kind part label file; do
    [ "${kind}" = temp ] || continue
    high="$(first_line "${file%_input}_max")" || high="-"
    crit="$(first_line "${file%_input}_crit")" || crit="-"
    printf 'limit\t%s\t%s\t%s\n' "${file}" "${high}" "${crit}"
  done <<< "$1"
  for device in "${SYS_ROOT}"/class/thermal/cooling_device*; do
    type="$(first_line "${device}/type")" || continue
    [ "${type}" = "TCC Offset" ] || continue
    offset="$(first_line "${device}/cur_state")" || continue
    printf 'tcc\t%s\n' "${offset}"
    return 0
  done
}

# Prints, as facts, the lowest, average and highest of each sensor over
# the readings $1, rounded, with the marks $2 that sensor_limits printed:
#   fan           label, lowest, average and highest speed in RPM, and
#                 the average setting as a percent of full speed, or "-"
#   fan_temp      a temperature on the part that has the fans, in °C:
#                 label, lowest, average, highest
#   package_temp  the processor's temperature: lowest, average, highest
#   throttle_point  the processor's temperature at which its heat
#                 control slows it, its critical mark and the offset
#                 between them, in °C, each "-" when unknown
#   part_temp     any other temperature: part, label, highest, and its
#                 high and critical marks, in °C, each "-" when unknown
#                 or above 150°C, which some disks give for a mark they
#                 do not set. Hottest first, and by part and label when
#                 two are as hot, since the system's own order of its
#                 sensors can change when the laptop restarts.
#   speed         the processor's average and highest speed over all its
#                 threads, in MHz
summarize_readings() {
  printf '%s\n%s\n' "$2" "$1" | awk '
    BEGIN { FS = "\t" }
    function celsius(milli) { return milli == "-" ? "-" : sprintf("%.0f", milli / 1000) }
    function mark(milli) { return (milli == "-" || milli <= 0 || milli > 150000) ? "-" : celsius(milli) }
    function cooler(a, b) {
      if (top[a] != top[b]) return top[a] < top[b]
      return (part[a] SUBSEP label[a]) > (part[b] SUBSEP label[b])
    }
    $1 == "limit" { high[$2] = $3; crit[$2] = $4; next }
    $1 == "tcc" { tcc = $2; next }
    NF == 5 && $5 ~ /^-?[0-9]+$/ {
      key = $4
      value = $5 + 0
      if (!(key in count)) {
        keys[++n] = key
        kind[key] = $1
        part[key] = $2
        label[key] = $3
        low[key] = value
        top[key] = value
      }
      count[key]++
      sum[key] += value
      if (value < low[key]) low[key] = value
      if (value > top[key]) top[key] = value
    }
    END {
      for (i = 1; i <= n; i++) {
        k = keys[i]
        if (kind[k] == "fan") fanpart[part[k]] = 1
        if (kind[k] == "pwm") setting[part[k] SUBSEP label[k]] = sum[k] / count[k]
      }
      for (i = 1; i <= n; i++) {
        k = keys[i]
        mean = sum[k] / count[k]
        if (kind[k] == "fan") {
          s = part[k] SUBSEP label[k]
          percent = (s in setting) ? sprintf("%.0f", setting[s] / 255 * 100) : "-"
          printf "fan\t%s\t%.0f\t%.0f\t%.0f\t%s\n", label[k], low[k], mean, top[k], percent
        } else if (kind[k] == "temp" && (part[k] in fanpart)) {
          printf "fan_temp\t%s\t%s\t%s\t%s\n", label[k], celsius(low[k]), celsius(mean), celsius(top[k])
        } else if (kind[k] == "temp" && part[k] == "coretemp") {
          if (label[k] !~ /^Package id /) continue
          if (!packages || low[k] < plow) plow = low[k]
          if (!packages || top[k] > ptop) ptop = top[k]
          psum += mean
          packages++
          if ((k in crit) && crit[k] != "-") pcrit = crit[k]
        } else if (kind[k] == "temp") {
          parts[++m] = k
        } else if (kind[k] == "speed") {
          ssum += sum[k]
          scount += count[k]
          if (top[k] > smax) smax = top[k]
        }
      }
      if (packages) {
        printf "package_temp\t%s\t%s\t%s\n", celsius(plow), celsius(psum / packages), celsius(ptop)
      }
      if (pcrit != "" && tcc ~ /^[0-9]+$/) {
        printf "throttle_point\t%d\t%s\t%d\n", celsius(pcrit) - tcc, celsius(pcrit), tcc
      } else if (pcrit != "") {
        printf "throttle_point\t%s\t%s\t-\n", celsius(pcrit), celsius(pcrit)
      }
      if (scount) printf "speed\t%.0f\t%.0f\n", ssum / scount / 1000, smax / 1000
      for (i = 2; i <= m; i++) {
        k = parts[i]
        for (j = i - 1; j >= 1 && cooler(parts[j], k); j--) parts[j + 1] = parts[j]
        parts[j + 1] = k
      }
      for (i = 1; i <= m; i++) {
        k = parts[i]
        printf "part_temp\t%s\t%s\t%s\t%s\t%s\n", part[k], label[k], celsius(top[k]), \
          (k in high) ? mark(high[k]) : "-", (k in crit) ? mark(crit[k]) : "-"
      }
    }'
}

# Prints the counts that the report compares between the start and the
# end of the watch, a line each, as fields separated by tabs:
#   uptime    the seconds since the laptop started
#   cpu       the processor time of all threads, in ticks, by kind: apps,
#             apps at lowered priority, the system, idle, waiting for a
#             disk, hardware events, deferred hardware work, and time
#             taken by a host
#   threads   the number of processor threads
#   throttle  the most milliseconds, over all threads, for which heat has
#             slowed the processor since the laptop started
#   disk      a disk's name, and the sectors read from it and written to
#             it since the laptop started
#   group     the microseconds of processor time a control group, the
#             system's unit for an app or a service, has used, and its
#             path
#   proc      a process: its ID, when it started, the processor ticks
#             it has used, 1 for a thread of the kernel or else 0, and
#             its program's name
counters() {
  local uptime
  uptime="$(first_line "${PROC_ROOT}/uptime")"
  printf 'uptime\t%s\n' "${uptime%% *}"
  awk '
    $1 == "cpu" { printf "cpu\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", $2, $3, $4, $5, $6, $7, $8, ($9 == "" ? 0 : $9) }
    $1 ~ /^cpu[0-9]+$/ { threads++ }
    END { printf "threads\t%d\n", threads }' "${PROC_ROOT}/stat"
  cat "${SYS_ROOT}"/devices/system/cpu/cpu[0-9]*/thermal_throttle/package_throttle_total_time_ms 2> /dev/null |
    awk '$1 ~ /^[0-9]+$/ { if (!found || $1 + 0 > most) most = $1 + 0; found = 1 } END { if (found) printf "throttle\t%d\n", most }'
  awk '$3 ~ /^(nvme[0-9]+n[0-9]+|sd[a-z]+|vd[a-z]+|hd[a-z]+|mmcblk[0-9]+)$/ { printf "disk\t%s\t%s\t%s\n", $3, $6, $10 }' \
    "${PROC_ROOT}/diskstats" 2> /dev/null
  find "${SYS_ROOT}/fs/cgroup" -name cpu.stat -exec grep -s -H '^usage_usec ' {} + 2> /dev/null |
    ROOT="${SYS_ROOT}/fs/cgroup" awk '
      {
        at = index($0, "/cpu.stat:usage_usec ")
        if (at == 0) next
        path = substr($0, length(ENVIRON["ROOT"]) + 1, at - length(ENVIRON["ROOT"]) - 1)
        if (path == "") path = "/"
        printf "group\t%s\t%s\n", substr($0, at + 21), path
      }'
  cat "${PROC_ROOT}"/[0-9]*/stat 2> /dev/null | awk '
    {
      opening = index($0, " (")
      rest = $0
      ending = 0
      while ((at = index(rest, ")")) > 0) {
        ending += at
        rest = substr(rest, at + 1)
      }
      if (opening == 0 || ending <= opening) next
      comm = substr($0, opening + 2, ending - opening - 2)
      gsub(/\t/, " ", comm)
      if (split(substr($0, ending + 2), field, " ") < 20) next
      kernel = int(field[7] / 2097152) % 2
      printf "proc\t%s\t%s\t%d\t%d\t%s\n", substr($0, 1, opening - 1), field[20], field[12] + field[13], kernel, comm
    }'
}

# Prints the control group of each process, a line each: "member", the
# process's ID and the group's path.
members() {
  grep -s -H '^0::' "${PROC_ROOT}"/[0-9]*/cgroup | awk '
    {
      at = index($0, "/cgroup:0::")
      if (at == 0) next
      pid = substr($0, 1, at - 1)
      sub(/.*\//, "", pid)
      printf "member\t%s\t%s\n", pid, substr($0, at + 11)
    }'
}

# Prints, as facts, what changed between the counts $1, read at the start
# of the watch, and the counts $2, read at its end with the control group
# of each process:
#   window           the seconds between the two
#   threads          the number of processor threads
#   busy             the threads kept busy on average, the percent of all
#                    threads' time that was busy, and the threads busy
#                    in hundredths, as a whole number
#   busy_kinds       the percent of all threads' time spent on apps, on
#                    the system's own work, on hardware events, and
#                    waiting for a disk, which is not busy
#   throttle_window  the percent of the watch for which heat slowed the
#                    processor, or "-"
#   throttle_total   the percent of the time since the laptop started for
#                    which it did, those hours, and the days since the
#                    laptop started, or "-" for each
#   disk             a disk's name, and the MB a second written and read
#   disks_written    the MB a second written to all disks, as it is and
#                    as a whole number
#   app              an app or a service: the threads it kept busy on
#                    average, those in hundredths as a whole number, its
#                    name, and its busiest programs with their threads,
#                    or "-". The apps come busiest first, at most
#                    APP_ROWS of them, and the programs at most
#                    PROGRAMS_PER_APP to each. An app's threads come from
#                    the count of its control group, and a program's from
#                    its own count, read a moment apart, so a program is
#                    given no more threads than its app.
compare_counters() {
  local hz
  hz="$(getconf CLK_TCK 2> /dev/null)" || hz=100
  awk -v hz="${hz:-100}" -v rows="${APP_ROWS}" -v programs="${PROGRAMS_PER_APP}" '
    BEGIN { FS = "\t" }
    function app_name(path,    n, parts, leaf) {
      if (path == "/" || path == "") return "other"
      n = split(path, parts, "/")
      leaf = parts[n]
      gsub(/\\x2d/, "-", leaf)
      if (leaf ~ /^vte-spawn-/) return "terminal tab"
      if (leaf ~ /^session-[0-9]+\.scope$/) return "login session"
      if (leaf == "init.scope") return "systemd"
      if (leaf ~ /^(docker|libpod)-[0-9a-f]+\.scope$/) return "container"
      sub(/\.(scope|service|slice|socket|mount|swap)$/, "", leaf)
      if (sub(/^app-/, "", leaf)) sub(/^(flatpak|gnome|kde|snap)-/, "", leaf)
      sub(/^dbus-:[0-9.]+-/, "", leaf)
      sub(/@.*$/, "", leaf)
      sub(/-[0-9]+$/, "", leaf)
      return leaf
    }
    FNR == NR {
      if ($1 == "uptime") start = $2
      else if ($1 == "cpu") for (i = 2; i <= 9; i++) first[i] = $i
      else if ($1 == "throttle") slowed = $2
      else if ($1 == "disk") { readfirst[$2] = $3; wrotefirst[$2] = $4 }
      else if ($1 == "group") usedfirst[$3] = $2
      else if ($1 == "proc") ticksfirst[$2 ":" $3] = $4
      next
    }
    $1 == "uptime" { end = $2 }
    $1 == "cpu" { for (i = 2; i <= 9; i++) last[i] = $i }
    $1 == "threads" { threads = $2 }
    $1 == "throttle" { slowedlast = $2 }
    $1 == "disk" { disks[++ndisks] = $2; readlast[$2] = $3; wrotelast[$2] = $4 }
    $1 == "group" { used[$3] = $2 }
    $1 == "proc" { key = $2 ":" $3; pid[key] = $2; ticks[key] = $4; kernel[key] = $5; comm[key] = $6 }
    $1 == "member" { group[$2] = $3 }
    END {
      window = end - start
      if (window <= 0) exit 1
      printf "window\t%.1f\n", window
      printf "threads\t%d\n", threads
      total = 0
      for (i = 2; i <= 9; i++) { change[i] = last[i] - first[i]; total += change[i] }
      if (total > 0) {
        busy = (total - change[5] - change[6]) / total
        printf "busy\t%.2f\t%.1f\t%d\n", busy * threads, busy * 100, int(busy * threads * 100 + 0.5)
        printf "busy_kinds\t%.1f\t%.1f\t%.1f\t%.1f\n", (change[2] + change[3]) / total * 100, change[4] / total * 100, \
          (change[7] + change[8]) / total * 100, change[6] / total * 100
      }
      if (slowed != "" && slowedlast != "") {
        share = (slowedlast - slowed) / (window * 1000) * 100
        if (share > 100) share = 100
        if (share < 0) share = 0
        printf "throttle_window\t%d\n", int(share + 0.5)
        printf "throttle_total\t%d\t%.1f\t%.1f\n", int(slowedlast / (end * 1000) * 100 + 0.5), slowedlast / 3600000, end / 86400
      } else {
        print "throttle_window\t-"
        print "throttle_total\t-\t-\t-"
      }
      written = 0
      for (i = 1; i <= ndisks; i++) {
        d = disks[i]
        if (!(d in wrotefirst)) continue
        rate = (wrotelast[d] - wrotefirst[d]) * 512 / 1000000 / window
        written += rate
        printf "disk\t%s\t%.1f\t%.1f\n", d, rate, (readlast[d] - readfirst[d]) * 512 / 1000000 / window
      }
      printf "disks_written\t%.1f\t%d\n", written, int(written + 0.5)
      for (p in used) {
        parent = p
        sub(/\/[^\/]*$/, "", parent)
        if (parent == "") parent = "/"
        if (p != "/") haschild[parent] = 1
      }
      for (p in used) {
        if (p == "/" || (p in haschild)) continue
        spent = used[p] - ((p in usedfirst) ? usedfirst[p] : 0)
        if (spent > 0) app[app_name(p)] += spent / 1000000 / window
      }
      for (key in ticks) {
        spent = ticks[key] - ((key in ticksfirst) ? ticksfirst[key] : 0)
        if (spent <= 0) continue
        share = spent / hz / window
        if (kernel[key] == 1) {
          name = "kernel threads"
          app[name] += share
        } else {
          name = (pid[key] in group) ? app_name(group[pid[key]]) : "other"
        }
        program[name SUBSEP comm[key]] += share
      }
      for (r = 1; r <= rows; r++) {
        best = ""
        for (name in app) {
          if (name in shown) continue
          if (best == "" || app[name] > app[best] || (app[name] == app[best] && name < best)) best = name
        }
        if (best == "" || app[best] < 0.005) break
        shown[best] = 1
        list = ""
        for (q = 1; q <= programs; q++) {
          pick = ""
          for (k in program) {
            split(k, parts, SUBSEP)
            if (parts[1] != best || (k in named)) continue
            if (pick == "" || program[k] > program[pick] || (program[k] == program[pick] && k < pick)) pick = k
          }
          if (pick == "" || program[pick] < 0.005) break
          named[pick] = 1
          split(pick, parts, SUBSEP)
          list = list (list == "" ? "" : ", ") parts[2] " " sprintf("%.2f", (program[pick] > app[best]) ? app[best] : program[pick])
        }
        printf "app\t%.2f\t%d\t%s\t%s\n", app[best], int(app[best] * 100 + 0.5), best, (list == "" ? "-" : list)
      }
    }' <(printf '%s\n' "$1") <(printf '%s\n' "$2")
}
