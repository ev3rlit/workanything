#!/bin/sh
# Verification only. Never included in the production desktop helpers.
wa_fixture_dir="${TMPDIR:-/tmp}/wa-material-deadline-$PPID"
printf '%s\n' "$$" > "$wa_fixture_dir/started"
sleep 20 &
printf '%s\n' "$!" > "$wa_fixture_dir/child"
wait
