# shellcheck shell=bash
#
# settings.sh
#
# The part of the scripts that reads the settings file. That file holds
# what differs from one computer or owner to another. Examples are the
# main USB controller's address, and the first day of a ticket's logs.
# The file is optional. Without it, each script uses its own defaults,
# such as the Oryx Pro's USB controller.
#
# The file is JSON, at ~/.config/local-hardware-diagnostic/settings.json.
# Node.js reads it, through lib/read-settings.js. That program checks it
# against settings/schema.json with Ajv. So a script needs Node.js and
# the project's npm packages only when the file exists.
#
# Four scripts read this file in: collect-usb-ticket-files.sh,
# create-yeti-boosted.sh, fix-audio.sh and restore-usb-controller.sh. It
# only declares functions, so running it by itself does nothing.

# Prints the settings file's path, below the home folder.
settings_file() {
  printf '%s\n' "${HOME}/.config/local-hardware-diagnostic/settings.json"
}

# Prints the settings in the settings file, one "name=value" line each.
# A name in a group has a dot, such as microphone.usbId. It prints
# nothing when there is no settings file. It takes the lib/ folder, where
# read-settings.js is, as $1. Fails when the file cannot be read, or
# breaks the schema's rules. Then it prints the problems on standard
# error, one a line.
settings_lines() {
  local file
  file="$(settings_file)"
  [ -e "${file}" ] || return 0
  if ! command -v node > /dev/null; then
    echo "The settings file ${file} needs Node.js to be read, and the command node was not found." >&2
    return 1
  fi
  node "$1/read-settings.js" "${file}"
}

# Prints the value of the setting named $2 in settings_lines' output $1.
# Without such a setting in the output, it prints $3, the value to use
# instead.
setting() {
  printf '%s\n' "$1" | NAME="$2" FALLBACK="$3" awk '
    index($0, ENVIRON["NAME"] "=") == 1 { value = substr($0, length(ENVIRON["NAME"]) + 2); found = 1 }
    END { print found ? value : ENVIRON["FALLBACK"] }'
}
