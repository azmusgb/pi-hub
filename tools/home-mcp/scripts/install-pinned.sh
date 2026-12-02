#!/usr/bin/env bash
# Install the `home` MCP server from a merged commit, outside any checkout, so the deploy preflight never runs whatever
# branch a working copy has checked out:
#   - `git archive <sha>` of tools/home-mcp (and docs/contracts, docs/missions, which the mission CLI reads) into
#     $ROOT/releases/<sha>.tmp, a venv there with `uv sync --frozen`, and the package's own test suite run there;
#   - on success the release is renamed to releases/<sha>, gets a RELEASE file, and $ROOT/current is switched to it
#     atomically; the release it replaced is kept as $ROOT/previous. On any failure current is left as it was.
# Only a commit contained in origin/main installs unless --allow-unmerged is given. Installing the current commit
# again is a no-op. The newest 3 releases are kept, plus current and previous. It never edits ~/.claude.json or runs
# `claude mcp`: it prints the command that points the `home` server at $ROOT/current.
#
# Usage: scripts/install-pinned.sh [COMMIT] [--fetch] [--allow-unmerged] [--repo PATH]   (COMMIT default origin/main)
#        scripts/install-pinned.sh --rollback | --status
# Env:   HOME_MCP_INSTALL_ROOT (default ~/.local/share/home-mcp), UV (default uv on PATH),
#        HOME_MCP_INSTALL_TEST_ARGS (pytest arguments instead of the whole suite; honoured only with a
#        HOME_MCP_INSTALL_ROOT set, which the script's own tests use)
set -euo pipefail

mode=install
commit=""
fetch=0
allow_unmerged=0
repo=""
while [ $# -gt 0 ]; do
  case "$1" in
    --fetch) fetch=1 ;;
    --allow-unmerged) allow_unmerged=1 ;;
    --rollback) mode=rollback ;;
    --status) mode=status ;;
    --repo) [ $# -ge 2 ] || { echo "--repo needs a path" >&2; exit 2; }; repo="$2"; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    -*) echo "unknown argument: $1" >&2; exit 2 ;;
    *) [ -z "$commit" ] || { echo "one commit at a time: $commit, $1" >&2; exit 2; }; commit="$1" ;;
  esac
  shift
done

root="${HOME_MCP_INSTALL_ROOT:-$HOME/.local/share/home-mcp}"
test_args="${HOME_MCP_INSTALL_TEST_ARGS:-}"
if [ -n "$test_args" ] && [ -z "${HOME_MCP_INSTALL_ROOT:-}" ]; then
  echo "refusing: HOME_MCP_INSTALL_TEST_ARGS is for the script's own tests; it needs HOME_MCP_INSTALL_ROOT set" >&2
  exit 2
fi
releases="$root/releases"
lock="$root/.lock"

die() { echo "install-pinned: $*" >&2; exit 1; }

# target NAME: the release the link $root/NAME points at (relative, releases/<sha>), or nothing.
target() { if [ -L "$root/$1" ]; then readlink "$root/$1"; fi; }

# switch NAME TARGET: point $root/NAME at TARGET with one rename(2), so a reader sees the old link or the new one.
switch() {
  local tmp="$root/.$1.new.$$"
  rm -f "$tmp"
  ln -s "$2" "$tmp"
  if mv --version >/dev/null 2>&1; then mv -f -T "$tmp" "$root/$1"; else mv -f -h "$tmp" "$root/$1"; fi
}

# unmerged REL: true when REL's RELEASE says it was installed with --allow-unmerged.
unmerged() { grep -qx 'merged=no' "$root/$1/RELEASE" 2>/dev/null; }

unmerged_banner() {
  {
    echo "################################################################################"
    echo "WARNING: $1 is NOT in origin/main."
    echo "The deploy preflight will run unreviewed code until a merged commit is installed."
    echo "################################################################################"
  } >&2
}

describe() {
  local t
  t="$(target "$1")"
  if [ -z "$t" ]; then echo "$1: (none)"; return; fi
  if unmerged "$t"; then echo "$1 -> $t [UNMERGED]"; else echo "$1 -> $t"; fi
  if [ -f "$root/$t/RELEASE" ]; then sed 's/^/  /' "$root/$t/RELEASE"; else echo "  (no RELEASE: missing or unfinished)"; fi
}

if [ "$mode" = status ]; then
  echo "root: $root"
  describe current
  describe previous
  echo "releases:"
  # shellcheck disable=SC2012  # release names are hex shas
  if [ -d "$releases" ]; then ls -1t "$releases" | sed 's/^/  /'; fi
  exit 0
fi

# Everything below changes $root: one run at a time. mkdir is atomic; macOS has no flock(1).
owned_lock=0
staging=""
built=""
cleanup() {
  [ -z "$staging" ] || rm -rf "$staging"
  [ -z "$built" ] || rm -rf "$built"
  rm -f "$root/.current.new.$$" "$root/.previous.new.$$" "$root/.probe.$$"
  [ "$owned_lock" = 0 ] || rm -rf "$lock"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

take_lock() {
  mkdir -p "$releases"
  if mkdir "$lock" 2>/dev/null; then
    owned_lock=1
    echo $$ > "$lock/pid"
    return
  fi
  local pid
  pid="$(cat "$lock/pid" 2>/dev/null || true)"
  if [ -z "$pid" ]; then
    echo "install-pinned: lock left by an interrupted run (no pid recorded); remove $lock if no install is running" >&2
  elif ! kill -0 "$pid" 2>/dev/null; then
    echo "install-pinned: $lock was left by pid $pid, which is not running; remove it (rm -r '$lock') and run again" >&2
  else
    echo "install-pinned: another install-pinned (pid ${pid:-unknown}) holds $lock; run again when it finishes" >&2
  fi
  exit 3
}

if [ "$mode" = rollback ]; then
  take_lock
  cur="$(target current)"
  prev="$(target previous)"
  [ -n "$prev" ] || die "no previous release to roll back to"
  [ -f "$root/$prev/RELEASE" ] || die "previous ($prev) has no RELEASE; not switching to it"
  switch current "$prev"
  [ -z "$cur" ] || switch previous "$cur"
  note=""
  if unmerged "$prev"; then unmerged_banner "$prev"; note=" -- NOT in origin/main"; fi
  echo "rolled back: current -> $prev${cur:+ (previous -> $cur)}$note"
  echo "Restart the home server to load it (a new Claude Code session, or /mcp reconnect)."
  exit 0
fi

# ---- install ----
if [ -z "$repo" ]; then repo="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"; fi
git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || die "$repo is not a git repository"
uv="${UV:-$(command -v uv || true)}"
[ -n "$uv" ] && [ -x "$uv" ] || die "uv not found (set UV); the package's venv is built with uv sync --frozen"

if [ "$fetch" = 1 ]; then git -C "$repo" fetch -q origin || die "git fetch origin failed"; fi
main="refs/remotes/origin/main"
git -C "$repo" rev-parse --verify -q "$main^{commit}" >/dev/null || die "$repo has no origin/main; run with --fetch"
sha="$(git -C "$repo" rev-parse --verify -q "${commit:-$main}^{commit}")" || die "not a commit: ${commit:-origin/main}"
merged=yes
if ! git -C "$repo" merge-base --is-ancestor "$sha" "$main"; then
  if [ "$allow_unmerged" = 0 ]; then
    die "refusing $sha: it is not in origin/main, so it has not been merged; pass --allow-unmerged to install it anyway"
  fi
  merged=no
  unmerged_banner "$sha"
fi
git -C "$repo" cat-file -e "$sha:tools/home-mcp/pyproject.toml" 2>/dev/null || die "$sha has no tools/home-mcp"

take_lock
rel="releases/$sha"
final="$root/$rel"
if [ "$(target current)" = "$rel" ] && [ -f "$final/RELEASE" ]; then
  echo "already current: $sha; nothing to do"
  exit 0
fi

# Under the lock, a .tmp or a release without RELEASE is what a killed run left behind, unless current or previous
# points at it: a running server may be using it.
live=" $(target current) $(target previous) "
for d in "$releases"/*; do
  [ -d "$d" ] || continue
  case "$d" in *.tmp) rm -rf "$d"; continue ;; esac
  case "$live" in *" releases/$(basename "$d") "*) continue ;; esac
  [ -f "$d/RELEASE" ] || rm -rf "$d"
done
if [ -d "$final" ] && [ ! -f "$final/RELEASE" ]; then
  die "$rel has no RELEASE but current or previous points at it; not rebuilding it in place (install another commit, or --rollback)"
fi

if [ -f "$final/RELEASE" ]; then
  echo "reusing release $sha (validated when it was installed)"
else
  staging="$final.tmp"
  mkdir -p "$staging"
  paths=(tools/home-mcp)
  for p in docs/contracts docs/missions; do
    if git -C "$repo" cat-file -e "$sha:$p" 2>/dev/null; then paths+=("$p"); fi
  done
  git -C "$repo" archive "$sha" "${paths[@]}" | tar -x -C "$staging" || die "git archive $sha failed"
  pkg="$staging/tools/home-mcp"
  echo "building $sha in $staging"
  # --relocatable: entry points find their python relative to themselves, so the venv survives the rename below.
  (cd "$pkg" && "$uv" venv -q --relocatable "$staging/.venv" \
    && UV_PROJECT_ENVIRONMENT="$staging/.venv" "$uv" sync -q --frozen) || die "uv sync failed for $sha"

  if [ -n "$test_args" ]; then read -r -a pytest_args <<< "$test_args"; else pytest_args=(); fi
  echo "testing $sha"
  # HOME_MCP_PINNED_INSTALLING keeps the suite's own installer tests from installing again inside this run.
  if ! (cd "$pkg" && HOME_MCP_PINNED_INSTALLING=1 PYTHONDONTWRITEBYTECODE=1 \
        "$staging/.venv/bin/python" -m pytest -q -p no:cacheprovider ${pytest_args[@]+"${pytest_args[@]}"}) \
        > "$staging/test.log" 2>&1; then
    tail -n 30 "$staging/test.log" >&2
    die "tests failed for $sha; current is unchanged ($(target current || true))"
  fi
  # grep finds nothing when every test skipped; under pipefail that must reach the message, not end the script.
  summary="$({ grep -E '[0-9]+ passed' "$staging/test.log" || true; } | tail -n 1 | sed -E 's/^=+ //; s/ =+$//')"
  if [ -z "$summary" ]; then
    tail -n 5 "$staging/test.log" >&2
    die "no passing tests reported for $sha; current is unchanged ($(target current || true))"
  fi

  mv "$staging" "$final"
  staging=""
  built="$final"
  # The editable install records its source by absolute path; record the final one.
  (cd "$final/tools/home-mcp" && UV_PROJECT_ENVIRONMENT="$final/.venv" "$uv" sync -q --frozen --reinstall-package home-mcp) \
    || die "uv sync at the final path failed for $sha"
  if grep -rlF --exclude-dir=__pycache__ "$sha.tmp" "$final/.venv" >/dev/null 2>&1; then
    die "the venv still names the staging path: $(grep -rlF --exclude-dir=__pycache__ "$sha.tmp" "$final/.venv" | head -n 3)"
  fi
fi

# Load the server through a link, as the `home` server will through current, and check it runs this release's code.
ln -s "$rel" "$root/.probe.$$"
loaded="$("$root/.probe.$$/.venv/bin/python" -I -c 'import home_mcp.server, os; print(os.path.realpath(home_mcp.__file__))')" \
  || die "home_mcp.server does not import from $sha"
rm -f "$root/.probe.$$"
case "$loaded" in "$(cd "$final" && pwd -P)"/*) ;; *) die "home_mcp loaded from $loaded, not from $final" ;; esac

if [ ! -f "$final/RELEASE" ]; then
  url="$(git -C "$repo" remote get-url origin 2>/dev/null | sed -E 's#://[^/@]*@#://#' || true)"
  {
    echo "sha=$sha"
    echo "source=${url:-$repo}"
    echo "merged=$merged"
    echo "installed_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "tests=$summary"
    echo "python=$("$final/.venv/bin/python" -I -c 'import platform; print(platform.python_version())') ($(sed -n 's/^home = //p' "$final/.venv/pyvenv.cfg"))"
    echo "uv=$("$uv" --version)"
  } > "$final/RELEASE.tmp"
  mv "$final/RELEASE.tmp" "$final/RELEASE"
fi

old="$(target current)"
if [ -n "$old" ] && [ "$old" != "$rel" ]; then switch previous "$old"; fi
switch current "$rel"
built=""
if [ "$merged" = no ]; then
  unmerged_banner "$sha"
  echo "installed: current -> $rel${old:+ (previous -> $old)} -- NOT in origin/main"
else
  echo "installed: current -> $rel${old:+ (previous -> $old)}"
fi

# Keep the newest 3 releases, and current and previous whatever their age.
keep=" $(target current) $(target previous) "
n=0
# shellcheck disable=SC2012  # release names are hex shas, and ls -t is the portable sort by age
ls -1t "$releases"/*/RELEASE 2>/dev/null | while IFS= read -r f; do
  d="$(dirname "$f")"
  r="releases/$(basename "$d")"
  n=$((n + 1))
  case "$keep" in *" $r "*) continue ;; esac
  [ "$n" -le 3 ] || { rm -rf "$d"; echo "removed old release $r"; }
done

echo
echo "To point the home server at the installed release (once; later installs and rollbacks switch current in place),"
echo "run this yourself; this script never edits ~/.claude.json:"
echo
echo "  claude mcp remove -s user home && claude mcp add -s user home -- '$root/current/.venv/bin/python' -m home_mcp"
echo
echo "A running home server keeps its old code until Claude Code restarts it (a new session, or /mcp reconnect)."
