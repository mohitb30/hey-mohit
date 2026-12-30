#!/bin/zsh -l
# Double-click to start. Keep the window open until it says you can close it.
cd "${0:A:h}" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin"
if ! command -v node >/dev/null; then for d in "$HOME"/.nvm/versions/node/*/bin(NOn); do export PATH="$d:$PATH"; break; done; fi
if ! command -v node >/dev/null; then echo "Mohit needs Node.js 20 or newer. Install it from https://nodejs.org, then try again."; read -k 1; exit 1; fi
node bin/jugaad.mjs start || read -k 1
