# shellcheck shell=bash
#
# fix-audio-usb.sh
#
# The part of bin/fix-audio.sh that knows about USB. It lists the USB
# devices the system has, and it reads the kernel's messages for what
# they say about USB: which controller stopped, which errors came, and
# from which device.
#
# bin/fix-audio.sh reads this file in when it runs. The file only
# declares functions, so running it by itself does nothing. Its functions
# use that script's constants and its function "bounded", so they work
# only when that script has read them in.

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
