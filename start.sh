#!/bin/bash
# Wholesaling Deal Workspace V1 — local launch (build + preview on a fixed port).
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d node_modules ]; then npm install; fi
npm run build
exec npm run preview -- --port 4173 --strictPort
