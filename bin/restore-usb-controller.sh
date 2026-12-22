#!/usr/bin/env bash
#
# restore-usb-controller.sh
#
# Brings the laptop's main USB controller back, without a restart, after
# it has failed.
#
# WHEN TO USE IT
#
# The main USB controller serves the USB hub and everything on it, the
# trackpad, the cameras and Bluetooth. This script is for the two ways it
# fails for good:
#
# - The system gives up on it. The kernel log says "HC died", and every
#   device on it disconnects.
# - The controller stops itself. The kernel log says "Host System Error".
#   The system keeps every device listed, but none of them works, and
#   unplugging or plugging in a device changes nothing.
#
# The script leaves the controller alone in two other cases, where a
# restart is the way back:
#
# - USB is stuck, with devices resetting over and over while the kernel
#   keeps trying.
# - A device reset is stuck inside the kernel. The kernel log then shows
#   a task "blocked for more than" two minutes in a USB reset. The
#   controller reset would wait on that task and never finish.
#
# WHAT IT DOES
#
# 1. It reads this boot's kernel log. If the controller has not failed
#    in one of the two ways above, it lists the devices connected to it
#    and stops, changing nothing. On a working controller, a reset would
#    cut off every device on it for a moment.
# 2. It saves the controller's state to ~/logs/usb-evidence/, in a file
#    named for the time, because the reset erases it. The file holds the
#    controller's PCI status, driver and power state, and the devices
#    still connected.
# 3. It disconnects the controller from its driver, then connects it
#    again. That resets the controller and finds its devices, much as a
#    restart would. These are the two commands, and they need sudo:
#      echo 0000:00:14.0 | sudo tee /sys/bus/pci/drivers/xhci_hcd/unbind
#      echo 0000:00:14.0 | sudo tee /sys/bus/pci/drivers/xhci_hcd/bind
# 4. It waits for the devices to come back, then lists them. The system
#    finds them one after another over several seconds, so the script
#    reads the list once a second and takes it as complete when it has
#    stayed the same for 3 seconds. It waits up to 30 seconds. The
#    laptop's own camera and Bluetooth radio are on this controller, so
#    if no device has come back by then, USB is still down: the script
#    says so and ends with exit code 1.
# 5. It looks once more before it lists them, because the controller can
#    fail again within seconds of a reset. If the kernel log says it has,
#    or the devices that came back are gone again, the script says so and
#    ends with exit code 1.
#
# After a "Host System Error" the kernel still holds every device, so the
# reset has more to undo than after "HC died". The script says so and
# asks you to type YES before step 2. Save your work in other windows
# first. If the reset hangs for more than a minute, or USB stays down,
# restart the laptop.
#
# HOW TO RUN IT
#
# Run it on the laptop as yourself, not with sudo. It asks for your
# password once, at step 3:
#   bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh
#
# Options:
#   --check  Say whether the controller has failed and can be reset, and
#            list its devices. It changes nothing.
#   --help   Show this text.
#
# Exit codes:
#   0  The controller was reset or needed no reset, you did not type YES,
#      or --check or --help ran.
#   1  The kernel log says nothing about the controller, a device reset
#      is stuck in the kernel, the state could not be saved, the reset
#      failed, no device came back after it, or the controller failed
#      again after it.
#   2  An unknown option, or it was run with sudo.
#
# It is for the owner to run. Under this project's working rules, Claude
# never resets a USB controller.

set -u

controller="0000:00:14.0"
driver="/sys/bus/pci/drivers/xhci_hcd"
device="/sys/bus/pci/devices/${controller}"
evidence="${HOME}/logs/usb-evidence"

# The folder in which the system lists every USB device, by port.
usb_devices="/sys/bus/usb/devices"

# After a reset: the most seconds to wait for the devices to come back,
# and the seconds their list must stay the same to count as complete.
devices_wait_seconds=30
devices_quiet_seconds=3

# The kernel's lines that mark the controller starting, the system giving
# up on it, and the controller stopping itself.
state_pattern='^xhci_hcd 0000:00:14\.0: (xHCI Host Controller|HC died|WARNING: Host System Error)'

# Prints this file's opening comment, which is its help: each line from
# the third up to the first that is not a comment, without the "# ".
usage() {
  awk 'NR > 2 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# Prints the kernel's last line about the controller in this boot: its
# start, "xHCI Host Controller", the system giving up on it, "HC died",
# or the controller stopping itself, "Host System Error". Prints nothing
# when the log for this boot holds none of them.
last_word() {
  journalctl -k -b -o cat --no-pager | grep -E "${state_pattern}" | tail -n 1
}

# Succeeds when this boot's kernel log reports a task stuck in a USB
# device reset since the controller last stopped itself. Such a task
# holds a lock that the controller reset needs, so the reset would wait
# on it and never finish. The second pattern holds the function names
# that the kernel's report of such a task shows.
reset_is_stuck() {
  journalctl -k -b -o cat --no-pager | awk '
    /^xhci_hcd 0000:00:14\.0: WARNING: Host System Error/ { found = 0 }
    /__usb_queue_reset_device|xhci_discover_or_reset_device|usb_reset_and_verify_device/ { found = 1 }
    END { exit found ? 0 : 1 }'
}

# Succeeds when this boot's kernel log reports, since the controller last
# started, a memory access by the controller that the laptop's memory
# protection blocked. The controller stops working at such a line, and
# the kernel's line that says it failed can come some seconds later.
blocked_since_start() {
  journalctl -k -b -o cat --no-pager | awk '
    /^xhci_hcd 0000:00:14\.0: xHCI Host Controller/ { found = 0 }
    /^DMAR: .*Request device \[0000:00:14\.0\]/ { found = 1 }
    END { exit found ? 0 : 1 }'
}

# Prints a USB device's name, or a note when the device gives none or
# does not answer within two seconds. Reading the name waits for the
# device's lock, which a stuck reset can hold for good.
device_name() {
  local name status
  name="$(timeout 2 cat "$1/product" 2>/dev/null)"
  status=$?
  case "${status}" in
    0) printf '%s' "${name}" ;;
    124) printf '(no answer within 2 seconds)' ;;
    *) printf '(no name given)' ;;
  esac
}

# Prints the port of each USB device the system has on the controller
# now, one a line. It reads no device, only the system's list of them, so
# a device that does not answer cannot hold it up.
device_ports() {
  local bus number dev port
  for bus in "${device}"/usb*; do
    [ -e "${bus}" ] || continue
    number="${bus##*/usb}"
    for dev in "${usb_devices}/${number}"-*; do
      port="${dev##*/}"
      case "${port}" in *:*) continue ;; esac
      [ -e "${dev}/idVendor" ] || continue
      printf '%s\n' "${port}"
    done
  done
}

# Lists the USB devices at the ports it is given, by port, ID
# (vendor:product) and name, or says there are none.
print_devices() {
  local dev port
  for port in "$@"; do
    dev="${usb_devices}/${port}"
    printf '  %-8s %s:%s  %s\n' "${port}" "$(timeout 2 cat "${dev}/idVendor" 2>/dev/null)" \
      "$(timeout 2 cat "${dev}/idProduct" 2>/dev/null)" "$(device_name "${dev}")"
  done
  [ "$#" -gt 0 ] || echo "  none"
}

# Lists the USB devices the system has on the controller now.
list_devices() {
  local ports
  mapfile -t ports < <(device_ports)
  print_devices "${ports[@]}"
}

# Waits for the devices to come back after a reset, and prints one word
# for how the wait ended:
#   back      the list of devices has stayed the same for
#             devices_quiet_seconds
#   changing  devices came back, and their list was still changing after
#             devices_wait_seconds
#   none      no device came back within devices_wait_seconds
#   lost      devices came back, and then every one of them was gone
# The system finds the devices one after another over several seconds,
# and has found none yet when the reset returns. So this reads the list
# once a second, from the moment of the reset. The laptop's own camera
# and Bluetooth radio are among the devices, so a list that empties
# means the controller has gone again, and the wait ends there.
wait_for_devices() {
  local waited=0 quiet=0 ports last=""
  while :; do
    ports="$(device_ports)"
    if [ -z "${ports}" ] && [ -n "${last}" ]; then
      echo lost
      return
    fi
    if [ -n "${ports}" ] && [ "${ports}" = "${last}" ]; then
      quiet=$((quiet + 1))
      if [ "${quiet}" -ge "${devices_quiet_seconds}" ]; then
        echo back
        return
      fi
    else
      quiet=0
    fi
    last="${ports}"
    if [ "${waited}" -ge "${devices_wait_seconds}" ]; then
      break
    fi
    sleep 1
    waited=$((waited + 1))
  done
  if [ -n "${ports}" ]; then
    echo changing
  else
    echo none
  fi
}

# Saves what the reset erases: the controller's PCI status, driver and
# power state, and the devices still connected to it.
save_state() {
  local file
  file="${evidence}/$(date +%Y-%m-%d-%H%M)-state-before-controller-reset.txt"
  mkdir -p "${evidence}" || return 1
  {
    echo "Read at $(date '+%F %T %Z'), before the controller was reset. Uptime and load: $(uptime)"
    echo
    echo "The kernel's last line about the controller: $(last_word)"
    echo
    echo "Main USB controller, PCI header (read without sudo):"
    timeout 5 lspci -vv -s 00:14.0 2>/dev/null | grep -E '^[0-9a-f]|Status:|Control:'
    echo "driver: $(basename "$(readlink "${device}/driver")"), power state: $(cat "${device}/power_state" 2>/dev/null)"
    echo
    echo "USB devices still connected to it:"
    list_devices
  } > "${file}" 2>&1 || return 1
  echo "Saved the controller's state to ${file}"
}

# Disconnects the controller from its driver, then connects it again.
# sudo asks for the password at the first step, and the second reuses it.
# Then waits for the devices to come back and lists them. Fails when
# either step fails, when no device comes back, or when the controller
# fails again after the reset.
#
# The controller can fail again within seconds of a reset, while this is
# still waiting. So the kernel log and the list of devices are read once
# more after all the waiting, the list last, and what this prints at the
# end comes from that reading alone.
reset_controller() {
  local outcome word ports
  echo "Resetting the main USB controller. sudo will ask for your password."
  if ! echo "${controller}" | sudo tee "${driver}/unbind" > /dev/null; then
    echo "Could not disconnect the controller from its driver. Nothing changed." >&2
    return 1
  fi
  if ! echo "${controller}" | sudo tee "${driver}/bind" > /dev/null; then
    echo "The controller did not come back. A restart will reset it." >&2
    return 1
  fi
  echo "Waiting up to ${devices_wait_seconds} seconds for the USB devices to come back."
  outcome="$(wait_for_devices)"
  case "${outcome}" in
    back | changing) udevadm settle --timeout=15 ;;
  esac
  word="$(last_word)"
  echo "The kernel's last line about the controller: ${word}"
  mapfile -t ports < <(device_ports)
  case "${word}" in
    *"HC died"* | *"Host System Error"*) outcome=lost ;;
  esac
  if [ "${outcome}" != none ] && [ "${#ports[@]}" -eq 0 ]; then
    outcome=lost
  fi
  if [ "${outcome}" = lost ]; then
    echo "The controller failed again after the reset, so USB is down. Run this again to reset it once more, or restart the laptop." >&2
    return 1
  fi
  if blocked_since_start; then
    echo "The controller failed again after the reset: the kernel log shows a memory access by it that was blocked. Its devices have stopped or soon will. Run this with --check in a minute. If it then says the controller can be restored, run this again. If not, restart the laptop." >&2
    return 1
  fi
  if [ "${outcome}" = none ]; then
    echo "No USB device came back within ${devices_wait_seconds} seconds, so USB is still down. Restart the laptop." >&2
    return 1
  fi
  if [ "${outcome}" = back ]; then
    echo "USB devices connected to it now:"
  else
    echo "USB devices connected to it after ${devices_wait_seconds} seconds, with their list still changing:"
  fi
  print_devices "${ports[@]}"
  echo "A device missing from this list may be slower to come back. Run this with --check to list them again."
}

# Asks for a typed YES before the reset that follows a Host System Error.
# The kernel then still holds every device, so the reset has more to undo
# than after "HC died", and a hang would mean a forced restart.
confirm_reset() {
  local answer=""
  echo "After a Host System Error the kernel still holds every device, so this reset has more to undo than after \"HC died\"."
  echo "Save your work in other windows first. If the reset hangs for more than a minute, or USB stays down, restart the laptop."
  read -r -p "Type YES to reset the controller, or anything else to stop: " answer
  [ "${answer}" = YES ]
}

main() {
  local word stopped=0
  case "${1:-}" in
    "" | --check) ;;
    -h | --help)
      usage
      return 0
      ;;
    *)
      echo "Unknown option: $1. Run it with --help to see its options." >&2
      return 2
      ;;
  esac
  if [ "$(id -u)" = 0 ]; then
    echo "Run this as yourself, not with sudo. It asks for sudo itself." >&2
    return 2
  fi
  word="$(last_word)"
  case "${word}" in
    *"HC died"*)
      echo "The system gave up on the main USB controller. The kernel's last line about it: ${word}"
      ;;
    *"Host System Error"*)
      stopped=1
      echo "The main USB controller stopped itself. The kernel's last line about it: ${word}"
      echo "The system still lists its devices, but none of them works until the controller is reset."
      if reset_is_stuck; then
        echo "A USB device reset is stuck in the kernel. The controller reset would wait on it and never finish, so restart the laptop instead. Nothing changed." >&2
        return 1
      fi
      ;;
    *"xHCI Host Controller"*)
      echo "The main USB controller has not failed, so this leaves it alone. Devices connected to it:"
      list_devices
      return 0
      ;;
    *)
      echo "The kernel log for this boot says nothing about the main USB controller, so this can't tell whether it failed. Nothing changed." >&2
      return 1
      ;;
  esac
  if [ "${1:-}" = --check ]; then
    echo "Devices the system still has on it:"
    list_devices
    echo "Run it without --check to restore the controller."
    return 0
  fi
  if [ "${stopped}" = 1 ] && ! confirm_reset; then
    echo "Nothing changed."
    return 0
  fi
  if ! save_state; then
    echo "Could not save the controller's state. Nothing changed." >&2
    return 1
  fi
  reset_controller
}

# Runs only when the file is run, not when a test reads it in with source.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
