#!/usr/bin/env bash
#
# collect-usb-ticket-files.sh
#
# Collects what a support team needs for a ticket about a laptop's USB
# failures. The files hold the logs, the laptop's details and the
# owner's account of the failures. The script writes them into one folder
# in your home folder. The folder's name starts with the laptop's maker,
# as the firmware gives it. An example is system76-usb-ticket-. The
# script packs the folder into one archive beside it. It changes nothing
# else, and needs no password.
#
# Run it on the laptop:
#   bash ~/code/local-hardware-diagnostic/bin/collect-usb-ticket-files.sh
#
# Then attach the .tar.xz file that it names to the support ticket.
#
# It reads two files that belong to the one computer and its owner. Both
# are in this project's private/ folder, which git ignores. The folder
# private.example/ holds an example of each:
#   collect-usb-ticket-files.conf  The setting LOGS_SINCE, the first day
#                                  of the logs to collect. Without it, the
#                                  logs start 30 days before the day the
#                                  script runs. A wrong line or day stops
#                                  the script before it reads or writes
#                                  anything.
#   ticket-account.txt             The owner's account of the failures,
#                                  which the script copies into README.txt.
#                                  When it is missing or empty, README.txt
#                                  says that none was given.
#
# The script runs without either file, and says so for each it does not
# find.

set -u

# The days of logs to collect when no setting names the first day.
DEFAULT_DAYS_OF_LOGS=30

# The folder of the firmware's identity table. It gives the maker, the
# model and the firmware, which the summary names.
DMI_FOLDER="/sys/class/dmi/id"

# Prints the path of the private/ folder. It holds the files of one
# computer and its owner. It is beside the bin/ folder that this script
# is in.
private_folder() {
  local script
  script="$(readlink -f -- "${BASH_SOURCE[0]}")" || return 1
  printf '%s/private\n' "$(dirname -- "$(dirname -- "${script}")")"
}

# Reads the setting LOGS_SINCE from the settings file $1. Prints "=" and
# its value. Prints nothing when the file does not exist, or does not
# give it. The "=" tells an empty value apart from no setting. When the
# file gives it more than once, the last one counts.
#
# The file may hold only comments, blank lines and that setting. Fails on
# any other line, and names the line on standard error.
logs_since_setting() {
  [ -e "$1" ] || return 0
  awk '
    /^[ \t]*#/ { next }
    /^[ \t\r]*$/ { next }
    /^LOGS_SINCE=/ {
      given = 1
      value = substr($0, 12)
      sub(/[ \t\r]+$/, "", value)
      next
    }
    {
      printf "%s, line %d, is not a setting this script knows: %s\n", FILENAME, NR, $0 > "/dev/stderr"
      bad = 1
    }
    END {
      if (bad) exit 1
      if (given) print "=" value
    }' "$1"
}

# Succeeds when $1 is a day the calendar has, written as YEAR-MONTH-DAY.
is_a_day() {
  [[ "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] && date -d "$1" +%F > /dev/null 2>&1
}

# One value from the firmware's identity table, or "unknown".
dmi() {
  local value=""
  if [ -r "${DMI_FOLDER}/$1" ]; then
    value="$(cat "${DMI_FOLDER}/$1" 2>/dev/null)"
  fi
  printf '%s' "${value:-unknown}"
}

# The maker's name, for the name of the folder. It is in lowercase, with
# a dash in place of each run of other characters. So "System76" stays
# "system76", and "Dell Inc." becomes "dell-inc".
maker_in_a_name() {
  local slug
  slug="$(dmi sys_vendor | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-')"
  slug="${slug#-}"
  printf '%s' "${slug%-}"
}

if ! private="$(private_folder)"; then
  echo "Could not find the folder this script is in." >&2
  exit 1
fi
settings="${private}/collect-usb-ticket-files.conf"
account="${private}/ticket-account.txt"

# The first day of the logs is the day LOGS_SINCE names. Without the
# setting, it is DEFAULT_DAYS_OF_LOGS days before today. The script stops
# when the file is wrong, or the setting is not a day.
given="$(logs_since_setting "${settings}")" || exit 1
if [ -n "${given}" ]; then
  first_day="${given#=}"
  if ! is_a_day "${first_day}"; then
    echo "${settings}: LOGS_SINCE must be a day written as YEAR-MONTH-DAY, such as 2026-01-15. The file gives: ${first_day:-nothing}" >&2
    exit 1
  fi
else
  first_day="$(date -d "$(date +%F) - ${DEFAULT_DAYS_OF_LOGS} days" +%F)"
fi
since="${first_day} 00:00:00"
since_words="$(date -d "${first_day}" '+%B %-d, %Y')"

# Whether the owner's account of the failures is there to copy. An empty
# file, or one that cannot be read, counts as none.
account_given=0
if [ -s "${account}" ] && [ -r "${account}" ]; then
  account_given=1
fi

stamp="$(date +%Y-%m-%d-%H%M)"
name="$(maker_in_a_name)-usb-ticket-${stamp}"
out="${HOME}/${name}"
archive="${HOME}/${name}.tar.xz"

# Kernel lines that mark the moment a USB controller failed.
failure_pattern='xhci_hcd [^ ]+: .*(Host System Error|HC probably busted|HC died|assume dead|host is dying|Host halt failed|reset failed)'

# Those, plus each USB controller error, device reset, disconnect and sleep.
detail_pattern="${failure_pattern}"'|xhci_hcd [^ ]+: .*(ERROR|WARNING|[Ee]rror|failed|timed out|not part of TD)|reset .*USB device number|USB disconnect|PM: suspend (entry|exit)'

if ! mkdir -p "${out}" || ! cd "${out}"; then
  echo "Could not create the folder ${out}" >&2
  exit 1
fi

echo "Collecting files into ${out}"
if [ -z "${given}" ]; then
  echo "No LOGS_SINCE setting was found in ${settings}, so the logs start ${DEFAULT_DAYS_OF_LOGS} days back, on ${since_words}."
fi
if [ "${account_given}" = 0 ]; then
  echo "No account of the failures could be read from ${account}, so README.txt says that none was given."
fi

# --- Model, firmware, operating system, kernel and sleep settings ---------

{
  echo "Collected: $(date '+%Y-%m-%d %H:%M %Z')"
  echo "Computer name: $(uname -n)"
  echo
  echo "MODEL AND FIRMWARE"
  echo "Maker:     $(dmi sys_vendor)"
  echo "Model:     $(dmi product_name) ($(dmi product_version))"
  echo "Board:     $(dmi board_name)"
  echo "Firmware:  $(dmi bios_vendor) $(dmi bios_version), dated $(dmi bios_date)"
  echo
  echo "OPERATING SYSTEM"
  cat /etc/os-release 2>&1
  echo
  echo "KERNEL"
  uname -a 2>&1
  echo "Kernel options: $(cat /proc/cmdline 2>&1)"
  echo
  echo "SLEEP (masked means turned off)"
  for unit in sleep.target suspend.target hibernate.target hybrid-sleep.target; do
    printf '  %-20s %s\n' "${unit}" "$(systemctl is-enabled "${unit}" 2>&1)"
  done
  if command -v system76-power >/dev/null 2>&1; then
    echo
    echo "GRAPHICS MODE"
    system76-power graphics 2>&1
  fi
  echo
  echo "RUNNING SINCE"
  uptime 2>&1
} > system.txt

# --- Restarts ------------------------------------------------------------

{
  echo "Each line is one start of the computer, with the times it began and"
  echo "ended. The last line is the current start."
  echo
  journalctl --list-boots --no-pager 2>&1 | tail -n 30
} > restarts.txt

# --- Kernel messages, across every restart -------------------------------

# Reads the kernel's messages from the first day on, across restarts. But
# "journalctl -k" would show only the current start. So this picks the
# kernel's messages by their source instead.
echo "Reading the kernel log since ${since_words}"
journalctl _TRANSPORT=kernel --since "${since}" -o short-iso --no-pager \
  > kernel-log.txt 2>&1

# --- Lid, power button, sleep and restart events -------------------------

{
  echo "Lid, power button, sleep and restart events since ${since_words}."
  echo
  journalctl -u systemd-logind --since "${since}" -o short-iso --no-pager 2>&1 \
    | grep -iE 'lid (opened|closed)|power key|suspend|sleep|reboot|powering down|power-off|shutting down'
} > power-and-sleep.txt

# --- Index of the failures -----------------------------------------------

{
  echo "WHERE TO LOOK"
  echo
  echo "1. The moments a USB controller failed:"
  echo
  grep -E "${failure_pattern}" kernel-log.txt || echo "   (none found)"
  echo
  echo "2. Every USB controller error, device reset, disconnect and sleep in"
  echo "   the same period, in time order:"
  echo
  grep -E "${detail_pattern}" kernel-log.txt || echo "   (none found)"
} > key-lines.txt

# --- Devices -------------------------------------------------------------

{
  if [ "${account_given}" = 1 ]; then
    echo "USB devices connected when these files were collected. README.txt"
    echo "lists what is usually connected."
  else
    echo "USB devices connected when these files were collected."
  fi
  echo
  echo "LIST"
  lsusb 2>&1
  echo
  echo "HOW THEY CONNECT (hubs and ports)"
  lsusb -t 2>&1
} > usb-devices.txt

{
  echo "The laptop's internal devices, with the driver each one uses."
  echo
  lspci -nnk 2>&1
} > pci-devices.txt

# --- Updates -------------------------------------------------------------

{
  echo "Kernel, firmware and driver updates, oldest first (the last 100)."
  echo
  zgrep -hE ' (install|upgrade) (linux-image|linux-firmware|system76|nvidia|firmware-manager)' \
    /var/log/dpkg.log* 2>/dev/null | sort | tail -n 100
} > package-history.txt

# --- README --------------------------------------------------------------

collected="$(date '+%B %-d, %Y at %-I:%M %p %Z')"
model="$(dmi sys_vendor) $(dmi product_name)"

# README.txt holds the opening lines, then the owner's account, then the
# list of files. The account goes in word for word. Without one, a short
# note says that none was given.
{
  cat <<EOF
USB FAILURES ON THIS ${model^^} ($(dmi product_version))

These files go with a support ticket. They were collected on
${collected}, from the computer named $(uname -n). The logs give
each time with its offset from UTC. The times in this file are the
laptop's local time.


EOF
  if [ "${account_given}" = 1 ]; then
    cat "${account}"
  else
    echo "THE ACCOUNT OF THE FAILURES"
    echo
    echo "None was given with these files."
  fi
  cat <<EOF


THE FILES

key-lines.txt         Start here: the log lines for each failure.
kernel-log.txt        All kernel messages since ${since_words}, across
                      restarts.
power-and-sleep.txt   Lid, power button, sleep and restart events.
restarts.txt          When each start of the computer began and ended.
system.txt            Model, firmware, operating system and kernel.
usb-devices.txt       The USB devices and hubs connected now.
pci-devices.txt       The laptop's internal devices and their drivers.
package-history.txt   Recent kernel, firmware and driver updates.
EOF
} > README.txt

# --- Check and pack ------------------------------------------------------

if ! grep -q ' kernel: ' kernel-log.txt; then
  echo
  echo "Warning: no kernel messages came back, so the most important file"
  echo "is empty. Tell Claude what this window shows before you send them."
fi

cd "${HOME}" || exit 1

if tar -cJf "${archive}" "${name}"; then
  echo
  echo "Done. Attach this file to your support ticket:"
  echo "  ${archive}  ($(du -h "${archive}" | cut -f1))"
  echo
  echo "The same files are in ${out}, if you want to read them first."
else
  echo "Could not create the archive. The files are in ${out}." >&2
  exit 1
fi
