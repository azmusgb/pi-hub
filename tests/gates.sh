#!/usr/bin/env bash
# Every pi-hub gate in one command, in parallel, with the real exit code of each recorded.
#
#   bash tests/gates.sh          run from a worktree root; reuse and skip what the tree and the diff allow
#   bash tests/gates.sh --all    run every gate, ignore reuse and skips (QA, at the final tip before a PR)
#   bash tests/gates.sh --release [commit] [--push]
#                                validate one commit the way the Pi's release does, from a clean export, in an environment with
#                                the Pi's package versions, and sign the result (docs/superpowers/specs/2026-12-01-release-validation-evidence.md).
#                                --push sends it to the Pi's refs/evidence/<commit>; the Pi decides whether to trust it.
#
# Writes out/gates/<name>.log, <name>.exit (the $? of that one command) and out/gates/summary.json, prints one table,
# and exits nonzero if any gate failed. Needs tests/browser/node_modules (npm install there) and the repo's python.
#   HUB_PYTHON         python with the repo's requirements (default ~/dev/pi-hub/.venv/bin/python)
#   GATES_JOBS         browser scripts at once (default 4)
#   GATES_PORT_BASE    first preview port; each browser gate has its own (default 8951)
#   GATES_ONLY         comma-separated gate names to run (the rest show as not selected), e.g. GATES_ONLY=home-finish
#   PREVIEW_UPSTREAM   the hub the previews read from (preview.py's default when unset)
#   --release reads: PI_HUB_EVIDENCE_KEY (default ~/.config/pi-hub/validation/runner_ed25519), PI_HUB_RUNNER_ID (default mac-$USER;
#   it must be the principal the Pi lists for that key), PI_HUB_VALIDATION_PYTHON (a python that already has the Pi's versions;
#   by default one is built once with uv from deploy/validation/pi-runtime.txt under ~/.cache/pi-hub-validation)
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

# One commit, validated in an empty directory from `git archive` (so the source is clean by construction and the tree is the
# commit's), then signed. Nothing here touches the working tree or the Pi unless --push.
release_evidence() {
  local commit="HEAD" push=0 a
  for a in "$@"; do
    case "$a" in
      --push) push=1 ;;
      -*) echo "usage: bash tests/gates.sh --release [commit] [--push]" >&2; return 2 ;;
      *) commit=$a ;;
    esac
  done
  local root; root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "run this inside the pi-hub worktree" >&2; return 2; }
  cd "$root" || return 2
  commit=$(git rev-parse --verify "$commit^{commit}") || { echo "no such commit" >&2; return 2; }
  local key=${PI_HUB_EVIDENCE_KEY:-$HOME/.config/pi-hub/validation/runner_ed25519} runner=${PI_HUB_RUNNER_ID:-mac-$(id -un)}
  [ -f "$key" ] || { echo "no signing key at $key: make one with ssh-keygen -t ed25519 -N '' and have the Pi trust its public half (never commit or share the private half)" >&2; return 2; }
  command -v node >/dev/null && command -v ssh-keygen >/dev/null || { echo "node and ssh-keygen are needed" >&2; return 2; }

  local work; work=$(mktemp -d "${TMPDIR:-/tmp}/pi-hub-release.XXXXXX") || return 2
  trap "rm -rf '$work'" EXIT
  mkdir "$work/src" && git archive "$commit" | tar -x -C "$work/src" || { echo "could not export $commit" >&2; return 2; }
  local src="$work/src" py=${PI_HUB_VALIDATION_PYTHON:-}
  if [ -z "$py" ]; then
    local sum; sum=$(shasum -a 256 "$src/deploy/validation/pi-runtime.txt" | cut -c1-12)
    local venv="$HOME/.cache/pi-hub-validation/venv-$sum"
    if [ ! -x "$venv/bin/python" ]; then
      command -v uv >/dev/null || { echo "uv is needed to build the validation environment (or set PI_HUB_VALIDATION_PYTHON)" >&2; return 2; }
      mkdir -p "$HOME/.cache/pi-hub-validation"
      uv venv -q --python 3.13 "$venv" && uv pip install -q --python "$venv/bin/python" -r "$src/deploy/validation/pi-runtime.txt" \
        || { rm -rf "$venv"; echo "could not build the validation environment" >&2; return 2; }
    fi
    py="$venv/bin/python"
  fi

  local policy="$src/deploy/validation/policy.json" tool="$src/deploy/pi-hub-evidence" started finished
  started=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
  local suites i n suite cmd secs rc t0
  suites=$(node tests/helpers/gates_plan.mjs release) || return 2
  n=$(printf '%s' "$suites" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).length)')
  declare -a NODE_RES PY_RES
  for i in $(seq 0 $((n - 1))); do
    suite=$(printf '%s' "$suites" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8'))[$i].suite)")
    cmd=$(printf '%s' "$suites" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8'))[$i].cmd)")
    cmd=${cmd//\{PY\}/\'$py\'}
    echo "release: $suite ..."
    t0=$(date +%s)
    (cd "$src" && bash -c "$cmd" > "$work/${suite%%:*}.log" 2>&1); rc=$?
    secs=$(( $(date +%s) - t0 ))
    echo "release: $suite exit $rc in ${secs}s: $(tail -1 "$work/${suite%%:*}.log")"
    eval "${suite%%:*}_rc=$rc ${suite%%:*}_secs=$secs"
  done
  finished=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
  python3 "$tool" gates --node-log "$work/node.log" --node-exit "${node_rc:-1}" --node-secs "${node_secs:-0}" \
    --pytest-log "$work/pytest.log" --pytest-exit "${pytest_rc:-1}" --pytest-secs "${pytest_secs:-0}" > "$work/gates.json" || return 2
  "$py" "$tool" collect --policy "$policy" > "$work/env.json" || return 2
  local out="$root/out/evidence/$commit"
  rm -rf "$out"; mkdir -p "$out"
  python3 "$tool" make --gitdir "$(git rev-parse --git-common-dir)" --commit "$commit" --policy "$policy" --gates "$work/gates.json" \
    --env "$work/env.json" --runner "$runner" --key "$key" --out "$out" --started "$started" --finished "$finished" --clean >/dev/null || return 2
  echo "release: evidence for $commit signed by $runner: $out/evidence.json"
  if [ "$push" = 1 ]; then
    # The evidence rides in its own commit (evidence.json + .sig), never in the tree it describes.
    local blob sig tree ec
    blob=$(git hash-object -w "$out/evidence.json"); sig=$(git hash-object -w "$out/evidence.json.sig")
    tree=$(printf '100644 blob %s\tevidence.json\n100644 blob %s\tevidence.json.sig\n' "$blob" "$sig" | git mktree)
    ec=$(GIT_AUTHOR_NAME=validation GIT_AUTHOR_EMAIL=validation@localhost GIT_COMMITTER_NAME=validation GIT_COMMITTER_EMAIL=validation@localhost \
         git commit-tree "$tree" -m "evidence for $commit")
    git push -q pi "$ec:refs/evidence/$commit" 2>&1 | grep -v -i "post-quantum\|store now\|openssh.com/pq\|server may need" || true
    echo "release: pushed refs/evidence/$commit"
  fi
  [ "${node_rc:-1}" = 0 ] && [ "${pytest_rc:-1}" = 0 ]
}

main() {
  case "${1:-}" in --release) shift; release_evidence "$@"; return $? ;; esac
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

# Sourceable for run_gate and stop_recorded; run directly it does the work.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; exit $?; fi
