#!/usr/bin/env bash
# Every pi-hub gate in one command, in parallel, with the real exit code of each recorded.
#
#   bash tests/gates.sh          run from a worktree root; reuse and skip what the tree and the diff allow
#   bash tests/gates.sh --all    run every gate, ignore reuse and skips (QA, at the final tip before a PR)
#   bash tests/gates.sh --release [commit] [--push]
#                                validate one commit the way the Pi's release does, from a clean export, in an environment with
#                                the Pi's package versions, and sign the result (docs/superpowers/specs/2026-12-01-release-validation-evidence.md).
#                                --push sends it to the Pi's refs/evidence/<commit>; the Pi decides whether to trust it. The signer, policy and
#                                package versions come from the trust directory, the tests run sandboxed without it.
#   bash tests/gates.sh --release-setup [rev]
#                                copy the reviewed signer, policy and package versions from a commit (default origin/main) into the trust directory
#
# Writes out/gates/<name>.log, <name>.exit (the $? of that one command) and out/gates/summary.json, prints one table,
# and exits nonzero if any gate failed. Needs tests/browser/node_modules (npm install there) and the repo's python.
#   HUB_PYTHON         python with the repo's requirements (default ~/dev/pi-hub/.venv/bin/python)
#   GATES_JOBS         browser scripts at once (default 4)
#   GATES_PORT_BASE    first preview port; each browser gate has its own (default 8951)
#   GATES_ONLY         comma-separated gate names to run (the rest show as not selected), e.g. GATES_ONLY=home-finish
#   PREVIEW_UPSTREAM   the hub the previews read from (preview.py's default when unset)
#   --release reads: PI_HUB_VALIDATION_HOME (the trust directory, default ~/.config/pi-hub/validation), PI_HUB_EVIDENCE_KEY (default
#   $PI_HUB_VALIDATION_HOME/runner_ed25519), PI_HUB_RUNNER_ID (default mac-$USER;
#   it must be the principal the Pi lists for that key), PI_HUB_VALIDATION_PYTHON (a python that already has the Pi's versions;
#   by default one is built once with uv from the trust directory's pi-runtime.txt under ~/.cache/pi-hub-validation)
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

# Run one command as candidate code: a scrubbed environment (no ssh-agent, no credentials, a throwaway HOME and TMPDIR) inside a
# sandbox. Files: the sandbox may write only under the work directory (and /dev/null and friends); under /Users it may read only the
# work directory and the toolchain roots in CANDIDATE_READ (colon-separated: the venv, the interpreter, node), so the trust directory
# (the signing key), ~/.ssh and every other home file are out of reach by any path or config override. Network: localhost only; unix
# sockets only inside the work directory (no ssh-agent, no launchd). The command runs in its own session and process group, and anything still running
# in it afterwards is killed and fails the run (return 98). Refuses to run without the sandbox.
# This is a denylist over the OS defaults (system files stay readable so tests can run): it keeps secrets and the network away from
# the commit's tests, it does not make a hostile commit harmless; its test files can still forge their own logs and JUnit report.
candidate_run() {  # work trust junit command
  local work=$1 trust=$2 junit=$3 cmd=$4 prof r pid rc left
  command -v sandbox-exec >/dev/null || { echo "sandbox-exec is needed to keep the signing key away from the tests being run" >&2; return 97; }
  mkdir -p "$work/home" "$work/tmp"
  work=$(cd "$work" && pwd -P) || return 97
  prof="(version 1)(allow default)"
  prof="$prof(deny file-write*)(allow file-write* (subpath \"$work\") (literal \"/dev/null\") (literal \"/dev/dtracehelper\") (literal \"/dev/tty\") (regex #\"^/dev/fd/\"))"
  # mktemp with TMPDIR unset (the release runner's own tests do that) uses the per-user temp directory: only tmp.* names in it.
  local utmp; utmp=$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null) && utmp=$(cd "$utmp" 2>/dev/null && pwd -P) \
    && prof="$prof(allow file-write* (regex #\"^${utmp//./\\.}/tmp\\.\"))"
  prof="$prof(deny file-read* (subpath \"/Users\") (subpath \"/private/var/root\") (subpath \"$trust\") (subpath \"$HOME\"))(allow file-read* (subpath \"$work\")"
  local IFS=: meta=""
  for r in ${CANDIDATE_READ:-}; do
    [ -n "$r" ] || continue
    prof="$prof (subpath \"$r\")"
    # Reaching an allowed root means stat-ing the directories above it: that shows they exist, not what they hold.
    while [ "$r" != "/" ]; do r=$(dirname "$r"); meta="$meta (literal \"$r\")"; done
  done
  unset IFS
  meta="$meta (literal \"$(dirname "$work")\") (literal \"$HOME\")"
  prof="$prof)(allow file-read-metadata$meta)(deny file-read* file-write* (subpath \"$trust\") (subpath \"$HOME/.ssh\"))"
  # Operations are named one by one: a (deny network*) followed by allows did not block outbound connections on this macOS.
  prof="$prof(deny network-outbound)(allow network-outbound (remote ip \"localhost:*\") (remote unix-socket (subpath \"$work\")))"
  prof="$prof(deny network-bind)(allow network-bind (local ip \"localhost:*\") (local unix-socket (subpath \"$work\")))(allow network-inbound (local ip \"localhost:*\") (local unix-socket (subpath \"$work\")))"
  # The Pi's release runs the tests at its login umask 0002 and in en-GB: c322013 passed here at 0022 and failed there.
  # perl only gives the command a session of its own (macOS has no setsid command); $! is that session's id.
  env -i PATH="${CANDIDATE_PATH:-/usr/bin:/bin:/usr/sbin:/sbin}" HOME="$work/home" TMPDIR="$work/tmp" LANG=en_GB.UTF-8 PI_HUB_JUNIT="$junit" ${PI_HUB_TEST_BASH:+PI_HUB_TEST_BASH="$PI_HUB_TEST_BASH"} \
    perl -e 'use POSIX; setsid(); exec @ARGV' sandbox-exec -p "$prof" bash -c "umask 0002; $cmd" &
  pid=$!
  wait "$pid"; rc=$?
  left=$(pgrep -g "$pid" 2>/dev/null | tr '\n' ' ')
  if [ -n "${left// /}" ]; then
    echo "candidate_run: processes were still running after the command ended: killed; the run fails" >&2
    ps -o pid=,etime=,command= -p "${left// /,}" 2>/dev/null | cut -c1-200 | sed 's/^/candidate_run:   /' >&2
    pkill -9 -g "$pid" 2>/dev/null
    return 98
  fi
  return "$rc"
}

# --release-setup [rev]: put the reviewed signer, policy and package versions from a commit (default origin/main) into the trust
# directory. Run it by hand after a reviewed change to them; --release never reads these three from the commit it validates.
release_setup() {
  local rev=${1:-origin/main} trust=${PI_HUB_VALIDATION_HOME:-$HOME/.config/pi-hub/validation} f mode
  git rev-parse --verify -q "$rev^{commit}" >/dev/null || { echo "no such commit: $rev" >&2; return 2; }
  mkdir -p "$trust" && chmod 700 "$trust" || return 2
  for f in deploy/pi-hub-evidence deploy/validation/policy.json deploy/validation/pi-runtime.txt tests/gates.sh tests/helpers/gates_plan.mjs; do
    mode=644; case "$f" in deploy/pi-hub-evidence|tests/gates.sh) mode=755 ;; esac
    git cat-file -p "$rev:$f" > "$trust/$(basename "$f").new" || { echo "$f is not in $rev" >&2; rm -f "$trust/"*.new; return 2; }
    chmod "$mode" "$trust/$(basename "$f").new"
  done
  for f in pi-hub-evidence policy.json pi-runtime.txt gates.sh gates_plan.mjs; do mv -f "$trust/$f.new" "$trust/$f"; echo "$(shasum -a 256 "$trust/$f" | cut -c1-16)  $f (from $(git rev-parse --short "$rev"))"; done
}

# One commit, validated in an empty directory from `git archive` (so the source is clean by construction and the tree is the
# commit's), then signed by the tool in the trust directory. Nothing here touches the working tree or the Pi unless --push.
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
  local trust=${PI_HUB_VALIDATION_HOME:-$HOME/.config/pi-hub/validation}
  local key=${PI_HUB_EVIDENCE_KEY:-$trust/runner_ed25519} runner=${PI_HUB_RUNNER_ID:-mac-$(id -un)}
  local tool="$trust/pi-hub-evidence" policy="$trust/policy.json" constraints="$trust/pi-runtime.txt"
  [ -f "$key" ] || { echo "no signing key at $key: make one with ssh-keygen -t ed25519 -N '' and have the Pi trust its public half (never commit or share the private half)" >&2; return 2; }
  [ -f "$tool" ] && [ -f "$policy" ] && [ -f "$constraints" ] || { echo "the trust directory $trust lacks the signer, policy or constraints: run 'bash tests/gates.sh --release-setup' from reviewed main" >&2; return 2; }
  command -v node >/dev/null && command -v ssh-keygen >/dev/null || { echo "node and ssh-keygen are needed" >&2; return 2; }
  # The release script runs under the Pi's bash 5 (`set -euo pipefail`, where a bare `local x` is unset); macOS's 3.2 would hide a defect there.
  local b cand_bash=""
  for b in ${PI_HUB_VALIDATION_BASH:-/opt/homebrew/bin/bash /usr/local/bin/bash "$(command -v bash)"}; do
    [ -n "$b" ] && [ -x "$b" ] && [ "$("$b" -c 'echo "${BASH_VERSINFO[0]}"' 2>/dev/null)" -ge 5 ] 2>/dev/null && { cand_bash=$b; break; }
  done
  [ -n "$cand_bash" ] || { echo "bash 5 or newer is needed to run the release script's tests as the Pi does (brew install bash; set PI_HUB_VALIDATION_BASH if it is elsewhere)" >&2; return 2; }
  export PI_HUB_TEST_BASH="$cand_bash"

  local work; work=$(mktemp -d "${TMPDIR:-/tmp}/pi-hub-release.XXXXXX") || return 2
  trap "rm -rf '$work'" EXIT
  # Everything the commit's tests may write lives in $work/cand; the logs, the gates record and the evidence stay outside it.
  local cand="$work/cand"; mkdir "$cand" "$cand/src" && git archive "$commit" | tar -x -C "$cand/src" || { echo "could not export $commit" >&2; return 2; }
  local src="$cand/src" py=${PI_HUB_VALIDATION_PYTHON:-}
  if [ -z "$py" ]; then
    local sum; sum=$(shasum -a 256 "$constraints" | cut -c1-12)
    local venv="$HOME/.cache/pi-hub-validation/venv-$sum"
    if [ ! -x "$venv/bin/python" ]; then
      command -v uv >/dev/null || { echo "uv is needed to build the validation environment (or set PI_HUB_VALIDATION_PYTHON)" >&2; return 2; }
      mkdir -p "$HOME/.cache/pi-hub-validation"
      uv venv -q --python 3.13 "$venv" && uv pip install -q --python "$venv/bin/python" -r "$constraints" \
        || { rm -rf "$venv"; echo "could not build the validation environment" >&2; return 2; }
    fi
    py="$venv/bin/python"
  fi
  export CANDIDATE_PATH="$(dirname "$(command -v node)"):/usr/bin:/bin:/usr/sbin:/sbin"
  # The only places under /Users the tests may read besides their own directory: the validation venv, the interpreter it was
  # made from, and node. Resolved to real paths because the sandbox matches those.
  local pyroot noderoot
  pyroot=$("$py" -c 'import os, sys; print(os.path.realpath(sys.prefix)); print(os.path.realpath(sys.base_prefix))') || return 2
  noderoot=$(cd "$(dirname "$(command -v node)")/.." && pwd -P) || return 2
  # The venv's python is a symlink that may go through another symlink (uv's cpython-3.13 -> cpython-3.13.x): that name is read too.
  local pylink; pylink=$(readlink "$py" 2>/dev/null) && pylink=$(dirname "$(dirname "$pylink")") || pylink=""
  export CANDIDATE_READ="$(printf '%s' "$pyroot" | tr '\n' ':'):$noderoot${pylink:+:$pylink}"

  local started finished suites i n suite tmpl cmd secs rc t0 kind
  started=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
  suites=$(node "$trust/gates_plan.mjs" release) || return 2
  n=$(printf '%s' "$suites" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).length)')
  for i in $(seq 0 $((n - 1))); do
    suite=$(printf '%s' "$suites" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8'))[$i].suite)")
    tmpl=$(printf '%s' "$suites" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8'))[$i].cmd)")
    cmd=${tmpl//\{PY\}/\'$py\'}
    kind=${suite%%:*}
    echo "release: $suite ..."
    t0=$(date +%s)
    (cd "$src" && candidate_run "$cand" "$trust" "$cand/$kind.xml" "$cmd" > "$work/$kind.log" 2>&1); rc=$?
    secs=$(( $(date +%s) - t0 ))
    echo "release: $suite exit $rc in ${secs}s: $(grep -E '^ℹ pass|passed|failed' "$work/$kind.log" | tail -1)"
    # A failing suite names its failing tests, so a flake is identified, not just counted.
    if [ "$rc" != 0 ]; then
      grep -E '^(FAILED|ERROR) |^✖ |^not ok ' "$work/$kind.log" | head -15 | sed 's/^/release:   /'
      # A suite that fails without naming a test (it never started, or was killed) shows the end of its log instead.
      grep -qE '^(FAILED|ERROR) |^✖ |^not ok ' "$work/$kind.log" || tail -8 "$work/$kind.log" | sed 's/^/release:   | /'
    fi
    eval "${kind}_rc=$rc ${kind}_secs=$secs"
    printf -v "${kind}_tmpl" '%s' "$tmpl"
  done
  finished=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
  python3 "$tool" gates --node-log "$work/node.log" --node-exit "${node_rc:-1}" --node-secs "${node_secs:-0}" --node-junit "$cand/node.xml" --node-cmd "${node_tmpl:-}" \
    --pytest-log "$work/pytest.log" --pytest-exit "${pytest_rc:-1}" --pytest-secs "${pytest_secs:-0}" --pytest-junit "$cand/pytest.xml" --pytest-cmd "${pytest_tmpl:-}" \
    > "$work/gates.json" || return 2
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
  case "${1:-}" in
    --release)
      shift
      # The launcher that signs is the reviewed copy in the trust directory, never the one in the tree being validated: a commit
      # (or a stale checkout) cannot change how its own evidence is produced.
      local trust=${PI_HUB_VALIDATION_HOME:-$HOME/.config/pi-hub/validation}
      if [ "$(cd "$(dirname "$0")" && pwd -P)/$(basename "$0")" != "$(cd "$trust" 2>/dev/null && pwd -P)/gates.sh" ]; then
        [ -f "$trust/gates.sh" ] && [ -f "$trust/gates_plan.mjs" ] || { echo "the trust directory $trust lacks the reviewed launcher: run 'bash tests/gates.sh --release-setup' from reviewed main" >&2; return 2; }
        exec bash "$trust/gates.sh" --release "$@"
      fi
      release_evidence "$@"; return $? ;;
    --release-setup) shift; release_setup "$@"; return $? ;;
  esac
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
