#!/bin/bash
# Practice workspace — the same app with made-up leads, on its own port (owner request 2026-10-03).
#
#   http://localhost:4175  — a separate origin, so its database is empty and separate from :4173.
#   Built with blank Supabase / Maps variables: no cloud sync, no outbound requests.
#   VITE_WDW_PRACTICE=1: the Call button never rings anything; "Load practice leads" fills it.
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d node_modules ]; then npm install; fi
VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY= VITE_GOOGLE_MAPS_API_KEY= VITE_WDW_PRACTICE=1 \
  npx vite build --outDir dist-practice --emptyOutDir
exec npx vite preview --outDir dist-practice --port 4175 --strictPort
