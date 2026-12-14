#!/usr/bin/env bash
# append-record.sh — appends one "## <heading>" section (body from stdin) to a Markdown record file, creating the file
# and its directory when missing. Heading and body go through mask-secrets.sh (same directory) first.
#   printf 'line\n' | append-record.sh <file> "<heading>"     (a heading starting with "#" is used as is)
#   append-record.sh --self-check
# Append-only, so no .bak. Exit 0 ok · 2 bad call. Last line: "append-record: <file> +<n> lines".
set -euo pipefail
HERE=$(cd -P "$(dirname "$0")" && pwd)

usage() { awk 'NR > 1 && !/^#/ { exit } NR > 1' "$0" >&2; exit 2; }

append() { # <file> <heading>, body on stdin
  local file=$1 heading=$2 body n
  case $heading in '#'*) ;; *) heading="## $heading" ;; esac
  body=$(cat)
  mkdir -p "$(dirname "$file")"
  n=$( { if [ -s "$file" ]; then echo; fi
         printf '%s\n' "$heading"
         if [ -n "$body" ]; then printf '%s\n' "$body"; fi
       } | "$HERE/mask-secrets.sh" | tee -a "$file" | wc -l | tr -d ' ')
  echo "append-record: $file +$n lines"
}

self_check() {
  local f want
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
  f="$TMP/sub/dir/2026-01-02.md"
  printf 'a: 1\npassword=hunter2\n' | append "$f" "10:00 test abc — first" >/dev/null
  printf '' | append "$f" "### raw heading" >/dev/null
  want=$'## 10:00 test abc — first\na: 1\npassword=***\n\n### raw heading'
  [ "$(cat "$f")" = "$want" ] || { echo "self-check: FAIL"; printf '%s\n---\n%s\n' "$(cat "$f")" "$want"; exit 1; }
  echo "self-check: ok (creates dir + file, appends with a blank line, keeps a # heading, masks the body)"
}

case "${1:-}" in
  --self-check) self_check; exit 0 ;;
  -h|--help) usage ;;
esac
[ $# -eq 2 ] && [ -n "$1" ] && [ -n "$2" ] || usage
append "$1" "$2"
