#!/bin/bash
# Serve the workspace on 4173, forever.
#
# The data lives in the browser's IndexedDB for `http://localhost:4173`, and IndexedDB is
# scoped to the PORT as well as the host. So this script's contract is narrow and absolute:
# bind 4173 or fail loudly. Falling back to another port would not "still work" — it would
# open an empty workspace beside the real one, which is how a morning gets lost.
#
# Installed as a LaunchAgent so it comes back at login without anyone remembering to run it.
set -euo pipefail
cd "$(dirname "$0")"

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

# Serve the last good build. Rebuilding here would put whatever is mid-edit in the source tree
# in front of the operator at login, which is the opposite of what this is for.
if [ ! -d dist ]; then
  echo "$(date -Is) no dist/ — building once" >&2
  npm run build
fi

echo "$(date -Is) serving $(pwd)/dist on http://localhost:4173" >&2
exec npx vite preview --port 4173 --strictPort
