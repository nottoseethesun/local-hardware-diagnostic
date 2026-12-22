#!/usr/bin/env bash
#
# restore-usb-controller.sh
#
# Brings the laptop's main USB controller back, without a restart, after
# it has failed. A restart would also bring it back, but would close
# every open window.
#
# WHEN TO USE IT
#
# The main USB controller serves the USB hub, and everything on it. On
# the Oryx Pro, it also serves the built-in camera and Bluetooth radio.
# This script is for the two ways it fails and stays down:
#
# - The system gives up on it. The kernel log says "HC died", and every
#   device on it disconnects.
# - The controller stops itself. The kernel log says "Host System Error".
#   The system keeps every device listed, but none of them works.
#   Unplugging or plugging in a device changes nothing.
#
# The script leaves the controller alone in two other cases:
#
# - USB is stuck, with devices resetting over and over while the kernel
#   keeps trying.
# - After a "Host System Error", a device reset is stuck inside the
#   kernel. The kernel log then shows a task "blocked for more than" two
#   minutes. The task is in a USB reset. The controller reset would wait
#   on that task and never finish.
#
# In both cases, restart the laptop instead.
#
# WHAT IT DOES
#
# 1. It reads this boot's kernel log, to see whether the controller has
#    failed. A reset of a working controller would cut off its devices
#    for a moment. So unless the log shows one of the two failures above,
#    the script changes nothing. On a working controller, it lists the
#    devices.
# 2. It saves the controller's state, which the reset erases. The state
#    goes in ~/logs/usb-evidence/, in a file named for the time. It holds
#    the controller's PCI status, driver and power state, and the devices
#    still connected. If the state cannot be saved, the script stops and
#    changes nothing.
# 3. It resets the controller, much as a restart would. It disconnects
#    the controller from its driver, then connects it again. The two
#    commands need sudo. ADDRESS stands for the controller's address:
#      echo ADDRESS | sudo tee /sys/bus/pci/drivers/xhci_hcd/unbind
#      echo ADDRESS | sudo tee /sys/bus/pci/drivers/xhci_hcd/bind
# 4. It waits for the devices to come back, then lists them. The system
#    finds them one after another over several seconds. So the script
#    reads their list once a second. It takes the list as complete when
#    it has stayed the same for 3 seconds. It waits up to 30 seconds. On
#    the Oryx Pro, the built-in camera and Bluetooth radio are on this
#    controller. So if no device has come back by then, USB is likely
#    still down. The script then says so and ends with exit code 1. If
#    the list is still changing at 30 seconds, it lists what is there.
# 5. The controller can fail again within seconds of a reset. So the
#    script looks once more before it lists the devices. If the kernel
#    log says the controller failed again, the script says so. It says so
#    too when the devices that came back are gone again. Either way, it
#    ends with exit code 1.
#
# After a "Host System Error", the script asks you to type YES before
# step 2. The kernel then still holds every device. So the reset has more
# to undo than after "HC died". Save your work in other windows first. If
# the reset hangs for over a minute, or USB stays down, restart the
# laptop.
#
# HOW TO RUN IT
#
# Run it on the laptop as yourself, not with sudo:
#   bash ~/code/local-hardware-diagnostic/bin/restore-usb-controller.sh
#
# It asks for your password itself, once, at step 3.
#
# The script acts on one controller, at one PCI address. On the Oryx Pro
# it was written for, that is 0000:00:14.0. On another computer, "lspci
# -D" lists each USB controller with its address. To use another, set
# usbController in the settings file. That file is
# ~/.config/local-hardware-diagnostic/settings.json, and the README tells
# its form. Without it, the line controller= near the top of this file
# gives the address.
#
# The script reads one part from the lib/ folder beside its bin/ folder:
# lib/settings.sh. So keep the two folders together.
#
# Options:
#   --check  Say whether the controller has failed and can be reset, and
#            list its devices. It changes nothing.
#   --help   Show this text.
#
# Exit codes:
#   0  The reset brought the devices back, or the controller had not
#      failed. Or you did not type YES, --check found it can be reset, or
#      --help ran.
#   1  Something went wrong:
#      - The kernel log says nothing about the controller.
#      - A device reset is stuck in the kernel.
#      - The state could not be saved.
#      - The reset failed.
#      - No device came back after the reset.
#      - The controller failed again after the reset.
#   2  An unknown option, or it was run with sudo. Or the settings file
#      has a problem.
#
# It is for the owner to run. Under this project's working rules, Claude
# never resets a USB controller.
#
# In short: it resets the controller only when the kernel log says it
# has failed. Run it with --check first, which changes nothing, and do as
# it says.

set -u

# The PCI address of the main USB controller, which this script resets.
# The settings file's usbController replaces it, when the file has one.
# The rest of the script takes the address from here alone.
controller="0000:00:14.0"
driver="/sys/bus/pci/drivers/xhci_hcd"
evidence="${HOME}/logs/usb-evidence"

# The folder in which the system lists every PCI device, by address.
pci_devices="/sys/bus/pci/devices"

# The folder in which the system lists every USB device, by port.
usb_devices="/sys/bus/usb/devices"

# The wait for the devices after a reset, in seconds. The first is the
# most it waits. The second is how long their list must stay the same to
# count as complete.
devices_wait_seconds=30
devices_quiet_seconds=3

# Prints this file's opening comment, which is its help. It starts at the
# third line, and stops where the comment ends. It prints each line
# without its leading "# ".
usage() {
  awk 'NR > 2 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"
}

# Prints how each kernel line about the controller starts: the driver's
# name, then the address. The functions that read the kernel log match
# it as plain text. So the dots in the address need no escaping.
controller_line() {
  printf 'xhci_hcd %s: ' "${controller}"
}

# Prints the controller's own folder among the PCI devices.
controller_folder() {
  printf '%s\n' "${pci_devices}/${controller}"
}

# Reads in lib/settings.sh, from the lib/ folder beside the bin/ folder
# that holds this file. Then it takes the controller's address from the
# settings file, when the file gives one. Fails when the part cannot be
# read: then $? is 3. Fails too when the settings file has a problem,
# which it prints on standard error.
apply_settings() {
  local script lib lines
  script="$(readlink -f -- "${BASH_SOURCE[0]}")" || return 3
  lib="${script%/*/*}/lib"
  # shellcheck source=../lib/settings.sh
  source "${lib}/settings.sh" || return 3
  lines="$(settings_lines "${lib}")" || return 1
  controller="$(setting "${lines}" usbController "${controller}")"
}

# Prints the kernel's last line about the controller's state in this
# boot. Prints nothing when the log for this boot has no such line. The
# line says one of three things:
#   xHCI Host Controller  the controller started
#   HC died               the system gave up on it
#   Host System Error     the controller stopped itself
last_word() {
  journalctl -k -b -o cat --no-pager | awk -v start="$(controller_line)" '
    index($0, start) == 1 && substr($0, length(start) + 1) ~ /^(xHCI Host Controller|HC died|WARNING: Host System Error)/ { last = $0 }
    END { if (last != "") print last }'
}

# Succeeds when this boot's kernel log shows a task stuck in a USB device
# reset. Such a task holds a lock that the controller reset needs. So the
# controller reset would wait on it and never finish. It counts only what
# the kernel logged since the controller last stopped itself. The second
# pattern holds function names from the kernel's report of such a task.
reset_is_stuck() {
  journalctl -k -b -o cat --no-pager | awk -v start="$(controller_line)" '
    index($0, start "WARNING: Host System Error") == 1 { found = 0 }
    /__usb_queue_reset_device|xhci_discover_or_reset_device|usb_reset_and_verify_device/ { found = 1 }
    END { exit found ? 0 : 1 }'
}

# Succeeds when the laptop's memory protection has blocked a memory
# access by the controller. It counts only what the kernel logged since
# the controller last started. The controller stops working when that
# happens. But the kernel's line that says it failed can come some
# seconds later.
blocked_since_start() {
  journalctl -k -b -o cat --no-pager | awk -v start="$(controller_line)" -v request="Request device [${controller}]" '
    index($0, start "xHCI Host Controller") == 1 { found = 0 }
    /^DMAR: / && index($0, request) > 0 { found = 1 }
    END { exit found ? 0 : 1 }'
}

# Prints a USB device's name, read from its folder $1. Reading the name
# waits for the device's lock. A stuck reset can hold that lock for good.
# So it waits at most two seconds. It prints a note instead when the
# device gives no name or does not answer.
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

# Prints, one a line, the port of each USB device on the controller now.
# It reads only the system's list of devices, not the devices themselves.
# So a device that does not answer cannot hold it up.
device_ports() {
  local bus number dev port
  for bus in "$(controller_folder)"/usb*; do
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

# Lists the USB devices at the ports it is given, or says there are
# none. Each line gives a device's port, its ID (vendor:product) and its
# name.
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

# Waits for the devices to come back after a reset. The system finds them
# one after another over several seconds. It has found none yet when the
# reset returns. So this reads their list once a second, from the moment
# of the reset. It prints one word for how the wait ended:
#   back      the list has stayed the same for devices_quiet_seconds
#   changing  devices came back, and their list was still changing after
#             devices_wait_seconds
#   none      no device came back within devices_wait_seconds
#   lost      devices came back, and then every one of them was gone
#
# On the Oryx Pro, the built-in camera and Bluetooth radio are among the
# devices. So a list that empties means the controller has likely gone
# again. The wait ends there.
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

# Saves the controller's state, which the reset erases, to a file named
# for the time. It holds the controller's PCI status, driver and power
# state. It also lists the devices still connected to it. Fails when the
# folder or the file cannot be made.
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
    timeout 5 lspci -vv -s "${controller}" 2>/dev/null | grep -E '^[0-9a-f]|Status:|Control:'
    echo "driver: $(basename "$(readlink "$(controller_folder)/driver")"), power state: $(cat "$(controller_folder)/power_state" 2>/dev/null)"
    echo
    echo "USB devices still connected to it:"
    list_devices
  } > "${file}" 2>&1 || return 1
  echo "Saved the controller's state to ${file}"
}

# Resets the controller, then waits for its devices to come back and
# lists them. The reset disconnects the controller from its driver, then
# connects it again. At the first step sudo asks for the password, and
# the second reuses it. Fails when either step fails, or when no device
# comes back. Also fails when the controller fails again after the reset.
#
# The controller can fail again within seconds of a reset, while this is
# still waiting. So it looks once more after all the waiting. It reads
# the kernel's last line about the controller, then the list of devices.
# Last, it looks for a blocked memory access since the controller
# started. What it prints at the end comes from these readings alone.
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
# The kernel then still holds every device. So the reset has more to undo
# than after "HC died". A hang would then mean a forced restart. Succeeds
# only when the answer is exactly YES.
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
  apply_settings
  case $? in
    0) ;;
    3)
      echo "restore-usb-controller.sh could not read lib/settings.sh, in the lib/ folder beside its bin/ folder. Nothing changed." >&2
      return 1
      ;;
    *)
      echo "Fix the settings file, then run this again. Nothing changed." >&2
      return 2
      ;;
  esac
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

# Runs main only when the file itself is run. A test reads the file in
# with source, changes its paths, then calls main.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
  exit $?
fi
