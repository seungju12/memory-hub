#!/usr/bin/env bash
# Prints "true" when anything but documentation differs between <base> and HEAD, otherwise "false".
# When in doubt (no or unknown base, no difference at all) it says "true": an extra run is harmless, a missed one is not.
# Usage: scripts/needs-deploy.sh <base-commit>
set -euo pipefail

base="${1:-}"
if [ -z "$base" ] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then
	echo true
	exit
fi
# --no-renames: moving a source file into docs/ also counts as removing the source file.
files=$(git -c core.quotepath=off diff --name-only --no-renames "$base" HEAD)
if [ -z "$files" ] || grep -qvE '^(docs|clients)/|\.md$|^LICENSE$' <<<"$files"; then echo true; else echo false; fi
