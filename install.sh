#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$SCRIPT_DIR/codex-subagent"
DST="${HOME}/.gemini/config/plugins/codex-subagent"
mkdir -p "$(dirname "$DST")"
rm -rf "$DST"
cp -R "$SRC" "$DST"
chmod +x "$DST/server/codex_subagent_mcp.mjs" "$DST/scripts/doctor.mjs" "$DST/scripts/privacy-check.mjs"
echo "[OK] Installed codex-subagent v1.0.9 to $DST"
echo "Running environment doctor..."
node "$DST/scripts/doctor.mjs"
