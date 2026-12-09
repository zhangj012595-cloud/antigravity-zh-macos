#!/bin/bash
set -u
cd -- "$(dirname -- "$0")" || exit 1

for candidate in "$(command -v node || true)" \
  "/opt/homebrew/bin/node" "/usr/local/bin/node" \
  "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node"; do
  if [[ -n "$candidate" && -x "$candidate" ]] &&
    "$candidate" -e 'process.exit(+process.versions.node.split(".")[0] >= 22 && typeof WebSocket === "function" ? 0 : 1)' >/dev/null 2>&1; then
    "$candidate" ./launcher.mjs "$@"
    status=$?
    if [[ $status -ne 0 && -t 0 ]]; then
      read -r -p "按回车关闭…" _
    fi
    exit "$status"
  fi
done

printf '%s\n' '需要 Node.js 22 或更高版本。安装后再双击此文件。' >&2
if [[ -t 0 ]]; then read -r -p "按回车关闭…" _; fi
exit 1
