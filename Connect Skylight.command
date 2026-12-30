#!/bin/zsh -f
set -eu
umask 077
cd -- "${0:A:h}"
code="$PWD/Connector"
if [[ ! -f "$code/setup.mjs" && -f "$PWD/setup.mjs" ]]; then code="$PWD"; fi
if [[ ! -f "$code/setup.mjs" || ! -d "$code/node_modules" ]]; then
  print 'Unzip the entire folder and keep Connector beside this file.'
  exit 1
fi
# Use an installed runtime. No software downloads or remote scripts.
for runtime in /Applications/{ChatGPT,Codex}.app/Contents/Resources/node "$HOME"/Applications/{ChatGPT,Codex}.app/Contents/Resources/node /opt/homebrew/bin/node /usr/local/bin/node; do
  if [[ -x "$runtime" ]] && /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin "$runtime" -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)' 2>/dev/null; then
    exec /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LANG="${LANG:-en_US.UTF-8}" CODEX_HOME="${CODEX_HOME:-$HOME/.codex}" "$runtime" "$code/setup.mjs"
  fi
done
print 'This setup needs Node.js 22 or later. Install the LTS release from https://nodejs.org and open this file again.'
exit 1
