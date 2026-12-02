#!/bin/sh
# Stands in for the claude CLI: the demo e2e fails if anything ever runs it.
# The path is relative to the script because the CLI child env is an allowlist that drops custom variables.
: > "$(dirname "$0")/.canary"
echo "fake claude was spawned" >&2
exit 1
