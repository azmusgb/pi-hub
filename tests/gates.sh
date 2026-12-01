#!/usr/bin/env bash
# Every pi-hub gate in one command, in parallel, with the real exit code of each recorded.
#
#   bash tests/gates.sh          run from a worktree root; reuse and skip what the tree and the diff allow
#   bash tests/gates.sh --all    run every gate, ignore reuse and skips (QA, at the final tip before a PR)
#
# Writes out/gates/<name>.log, <name>.exit (the $? of that one command) and out/gates/summary.json, prints one table,
# and exits nonzero if any gate failed. Needs tests/browser/node_modules (npm install there) and the repo's python.
#   HUB_PYTHON         python with the repo's requirements (default ~/dev/pi-hub/.venv/bin/python)
#   GATES_JOBS         browser scripts at once (default 4)
#   GATES_PORT_BASE    first preview port; each browser gate has its own (default 8951)
#   GATES_ONLY         comma-separated gate names to run (the rest show as not selected), e.g. GATES_ONLY=home-finish
#   PREVIEW_UPSTREAM   the hub the previews read from (preview.py's default when unset)
# Every server it starts is stopped by the PID it recorded; nothing is killed by name. The decisions are in tests/helpers/gates_plan.mjs.
set -u

GATES_OUT=${GATES_OUT:-out/gates}

# Stop what this run started, by recorded PID only (one PID per line in out/gates/*.pids).
stop_recorded() {
  local dir=${1:-$GATES_OUT} f p
  for f in "$dir"/*.pids; do
    [ -f "$f" ] || continue
    while read -r p; do
      if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then kill "$p" 2>/dev/null; fi
    done < "$f"
    : > "$f"
  done
  return 0
}

# Run one command, log it, and record its own exit code and seconds.
run_gate() {  # name command
  local name=$1 cmd=$2 start pid rc
  printf '%s\n' "$cmd" > "$GATES_OUT/$name.cmd"
  start=$(date +%s)
  bash -c "$cmd" > "$GATES_OUT/$name.log" 2>&1 &
  pid=$!
  echo "$pid" >> "$GATES_OUT/$name.pids"
  wait "$pid"; rc=$?
  echo "$rc" > "$GATES_OUT/$name.exit"
  echo $(( $(date +%s) - start )) > "$GATES_OUT/$name.secs"
}

# A browser gate: its own preview.py on its own port, stopped by PID when the script is done.
run_browser_gate() {  # name port preview_args command
  local name=$1 port=$2 pargs=$3 cmd=$4 spid i up=0
  # shellcheck disable=SC2086
  "$HUB_PYTHON" tests/browser/preview.py --port "$port" --upstream "$UPSTREAM" $pargs > "$GATES_OUT/$name.server.log" 2>&1 &
  spid=$!
  echo "$spid" >> "$GATES_OUT/$name.pids"
  for i in $(seq 1 50); do
    if ! kill -0 "$spid" 2>/dev/null; then break; fi
    if curl -s -o /dev/null "http://127.0.0.1:$port/"; then up=1; break; fi
    sleep 0.2
  done
  if [ "$up" = 1 ]; then
    run_gate "$name" "$cmd"
  else
    printf '%s\n' "$cmd" > "$GATES_OUT/$name.cmd"
    { echo "preview did not start on port $port (is it in use?):"; cat "$GATES_OUT/$name.server.log"; } > "$GATES_OUT/$name.log"
    echo 97 > "$GATES_OUT/$name.exit"; echo 0 > "$GATES_OUT/$name.secs"
  fi
  kill "$spid" 2>/dev/null
  wait "$spid" 2>/dev/null
  : > "$GATES_OUT/$name.pids"
  return 0
}

main() {
  local all="" a
  for a in "$@"; do
    case "$a" in
      --all) all="--all" ;;
      *) echo "usage: bash tests/gates.sh [--all]" >&2; return 2 ;;
    esac
  done
  HUB_PYTHON=${HUB_PYTHON:-$HOME/dev/pi-hub/.venv/bin/python}
  local jobs=${GATES_JOBS:-4} base=${GATES_PORT_BASE:-8951}
  case "$jobs$base" in *[!0-9]*|"") echo "GATES_JOBS and GATES_PORT_BASE must be numbers" >&2; return 2 ;; esac
  [ "$jobs" -ge 1 ] || { echo "GATES_JOBS must be 1 or more" >&2; return 2; }

  local root; root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "run this inside the pi-hub worktree" >&2; return 2; }
  cd "$root" || return 2
  [ -d tests/browser/node_modules ] || { echo "tests/browser/node_modules is missing: run 'npm install' in tests/browser (Playwright 1.63) first" >&2; return 2; }
  [ -x "$HUB_PYTHON" ] || { echo "no python at $HUB_PYTHON: set HUB_PYTHON to the repo's venv python (default ~/dev/pi-hub/.venv/bin/python)" >&2; return 2; }
  command -v node >/dev/null || { echo "node is not on PATH" >&2; return 2; }
  command -v curl >/dev/null || { echo "curl is not on PATH" >&2; return 2; }

  UPSTREAM=${PREVIEW_UPSTREAM:-$(sed -n 's/^UPSTREAM = "\(.*\)"$/\1/p' tests/browser/preview.py)}
  [ -n "$UPSTREAM" ] || { echo "could not read the preview's upstream from tests/browser/preview.py" >&2; return 2; }

  mkdir -p "$GATES_OUT"
  stop_recorded "$GATES_OUT"   # a stale PID file from an earlier run is never trusted
  trap 'stop_recorded "$GATES_OUT"; exit 130' INT TERM
  trap 'stop_recorded "$GATES_OUT"' EXIT

  local tree head dirty
  tree=$(git rev-parse 'HEAD^{tree}') || return 2
  head=$(git rev-parse HEAD) || return 2
  dirty=0; [ -n "$(git status --porcelain)" ] && dirty=1
  { git diff --name-only origin/main; git ls-files --others --exclude-standard; } > "$GATES_OUT/files.txt" 2>/dev/null

  local planargs=(--py "$HUB_PYTHON" --tree "$tree" --dirty "$dirty" --files "$GATES_OUT/files.txt" --port-base "$base" --dir "$GATES_OUT")
  [ -n "$all" ] && planargs+=("$all")
  node tests/helpers/gates_plan.mjs plan "${planargs[@]}" > "$GATES_OUT/plan.tsv" || { echo "could not plan the gates" >&2; return 2; }

  local name action kind port pargs cmd reason f
  while IFS=$'\t' read -r name action kind port pargs cmd reason; do
    for f in exit secs log cmd pids server.log; do rm -f "$GATES_OUT/$name.$f"; done
  done < "$GATES_OUT/plan.tsv"

  local bpids=() p alive n
  echo "tree $tree ($([ "$dirty" = 1 ] && echo dirty || echo clean)), upstream $UPSTREAM"
  while IFS=$'\t' read -r name action kind port pargs cmd reason; do
    if [ "$action" != run ]; then echo "  $action $name: $reason"; continue; fi
    [ "$pargs" = "-" ] && pargs=""
    if [ "$kind" = static ]; then
      run_gate "$name" "$cmd" &
    else
      while :; do   # at most $jobs browser scripts at once
        alive=()
        for p in ${bpids[@]+"${bpids[@]}"}; do kill -0 "$p" 2>/dev/null && alive+=("$p"); done
        bpids=(${alive[@]+"${alive[@]}"})
        n=${#bpids[@]}
        [ "$n" -lt "$jobs" ] && break
        sleep 0.5
      done
      run_browser_gate "$name" "$port" "$pargs" "$cmd" &
      bpids+=($!)
    fi
  done < "$GATES_OUT/plan.tsv"
  wait

  # The report reads the plan again from the old summary, so it must run before summary.json is replaced (it does that itself).
  node tests/helpers/gates_plan.mjs report "${planargs[@]}" --head "$head" --upstream "$UPSTREAM"
  local rc=$?
  echo "summary: $GATES_OUT/summary.json (logs: $GATES_OUT/<gate>.log)"
  return "$rc"
}

# Sourced by tests/test_gates_sh.mjs for run_gate and stop_recorded; run directly it does the work.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; exit $?; fi
