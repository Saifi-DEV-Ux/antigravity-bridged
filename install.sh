#!/usr/bin/env sh
# Antigravity Bridged installer (macOS / Linux / Git Bash)
# Usage: ./install.sh            ./install.sh --uninstall
set -e
command -v node >/dev/null 2>&1 || { echo "Node.js 18+ is required: https://nodejs.org"; exit 1; }
node "$(dirname "$0")/scripts/install.js" "$@"
