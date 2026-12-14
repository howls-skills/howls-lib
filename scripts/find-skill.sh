#!/usr/bin/env bash
# find-skill.sh — locate an installed skill's SKILL.md by name, across the standard skill roots.
#   find-skill.sh <name> [--root DIR] [--provider any|claude|codex|agy|muse] [--all]
#   find-skill.sh --self-check
# Prints the first hit (every hit with --all), one path per line. Exit 0 found · 1 not found · 2 bad args.
# Search order (first hit wins; inside a plugin cache the highest version wins):
#   project  <root>/.agents/skills, <root>/.claude/skills  (root: --root, else the git toplevel, else cwd)
#   claude   ${CLAUDE_CONFIG_DIR:-~/.claude}/skills, installed plugins (installed_plugins.json), plugins/cache
#   codex    ~/.agents/skills, ${CODEX_HOME:-~/.codex}/skills
#   agy      ~/.gemini/config/skills.json entries
# --provider narrows to the project roots + that provider's roots (muse = ~/.agents/skills), as pm-orca init.sh does.
set -euo pipefail

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; }

# dirs <root> <provider> → one candidate dir per line, in search order
dirs() {
  local root=$1 prov=$2 cfg=${CLAUDE_CONFIG_DIR:-$HOME/.claude}
  echo "$root/.agents/skills"
  echo "$root/.claude/skills"
  case "$prov" in any|claude)
    echo "$cfg/skills"
    if [ -f "$cfg/plugins/installed_plugins.json" ]; then
      grep -o '"installPath"[[:space:]]*:[[:space:]]*"[^"]*"' "$cfg/plugins/installed_plugins.json" |
        sed 's/.*"\([^"]*\)"$/\1\/skills/' || true
    fi
    echo "cache:$cfg/plugins/cache" ;;
  esac
  case "$prov" in any|codex|muse) echo "$HOME/.agents/skills" ;; esac
  case "$prov" in any|codex) echo "${CODEX_HOME:-$HOME/.codex}/skills" ;; esac
  case "$prov" in any|agy)
    if [ -f "$HOME/.gemini/config/skills.json" ]; then
      grep -o '"path"[[:space:]]*:[[:space:]]*"[^"]*"' "$HOME/.gemini/config/skills.json" |
        sed 's/.*"\([^"]*\)"$/\1/' | sed "s|^~|$HOME|" || true
    fi ;;
  esac
}

# find_in <dir> <name> → SKILL.md path or nothing
find_in() {
  local d=$1 name=$2
  case "$d" in
    cache:*)
      d=${d#cache:}
      [ -d "$d" ] || return 0
      { grep -rlx --include=SKILL.md "name: $name" "$d" 2>/dev/null || true; } | sort -V | tail -1 ;;
    *)
      if [ -f "$d/$name/SKILL.md" ]; then echo "$d/$name/SKILL.md"
      elif [ "${d##*/}" = "$name" ] && [ -f "$d/SKILL.md" ]; then echo "$d/SKILL.md"   # agy entry = skill dir
      fi ;;
  esac
}

search() {
  local name=$1 root=$2 prov=$3 all=$4 d hit seen="" found=1
  while IFS= read -r d; do
    [ -n "$d" ] || continue
    hit=$(find_in "$d" "$name")
    [ -n "$hit" ] || continue
    case "$seen" in *"|$hit|"*) continue ;; esac   # a root listed twice (same dir via two settings)
    seen="$seen|$hit|"
    echo "$hit"; found=0
    [ "$all" = 1 ] || return 0
  done < <(dirs "$root" "$prov")
  return $found
}

self_check() {
  local rc; t=$(mktemp -d); trap 'rm -rf "$t"' EXIT   # t stays global for the EXIT trap
  mkdir -p "$t/repo/.claude/skills/a" "$t/home/.agents/skills/a" "$t/home/.agents/skills/b" \
    "$t/home/.codex/skills/c" "$t/cfg/plugins/cache/m/p/1.2.0/skills/d" "$t/cfg/plugins/cache/m/p/1.10.0/skills/d"
  for f in repo/.claude/skills/a home/.agents/skills/a home/.agents/skills/b home/.codex/skills/c \
    cfg/plugins/cache/m/p/1.2.0/skills/d cfg/plugins/cache/m/p/1.10.0/skills/d; do
    printf -- '---\nname: %s\n---\n' "${f##*/}" >"$t/$f/SKILL.md"
  done
  run() { env HOME="$t/home" CLAUDE_CONFIG_DIR="$t/cfg" CODEX_HOME="$t/home/.codex" bash "$0" "$@" --root "$t/repo"; }
  [ "$(run a)" = "$t/repo/.claude/skills/a/SKILL.md" ] || { echo "fail: project root first"; exit 1; }
  [ "$(run a --all | wc -l | tr -d ' ')" = 2 ] || { echo "fail: --all"; exit 1; }
  [ "$(run b)" = "$t/home/.agents/skills/b/SKILL.md" ] || { echo "fail: ~/.agents"; exit 1; }
  [ "$(run c --provider codex)" = "$t/home/.codex/skills/c/SKILL.md" ] || { echo "fail: codex"; exit 1; }
  rc=0; run c --provider muse >/dev/null 2>&1 || rc=$?
  [ "$rc" = 1 ] || { echo "fail: muse must not see the codex dir (rc $rc)"; exit 1; }
  [ "$(run d)" = "$t/cfg/plugins/cache/m/p/1.10.0/skills/d/SKILL.md" ] || { echo "fail: cache sort -V"; exit 1; }
  rc=0; bash "$0" >/dev/null 2>&1 || rc=$?
  [ "$rc" = 2 ] || { echo "fail: no args must exit 2 (rc $rc)"; exit 1; }
  echo "self-check: ok (project first, --all, ~/.agents, --provider, plugin cache highest version, exit 1/2)"
}

name="" root="" prov=any all=0
while [ $# -gt 0 ]; do
  case "$1" in
    --self-check) self_check; exit 0 ;;
    -h|--help) usage; exit 0 ;;
    --root) root=${2:?--root needs a dir}; shift ;;
    --provider) prov=${2:?--provider needs a value}; shift ;;
    --all) all=1 ;;
    -*) echo "find-skill: unknown option $1" >&2; exit 2 ;;
    *) [ -z "$name" ] || { echo "find-skill: one name only" >&2; exit 2; }; name=$1 ;;
  esac
  shift
done
[ -n "$name" ] || { usage >&2; exit 2; }
case "$prov" in any|claude|codex|agy|muse) ;; *) echo "find-skill: bad --provider $prov" >&2; exit 2 ;; esac
[ -n "$root" ] || root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
search "$name" "$root" "$prov" "$all" || { echo "find-skill: $name not found (provider $prov, root $root)" >&2; exit 1; }
