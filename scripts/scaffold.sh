#!/usr/bin/env bash
# scaffold.sh — chép một template của skill sang đích, điền khoá; không bao giờ ghi đè.
#   scaffold.sh copy <template> <dest> [KEY=VALUE ...] [--apply]
#       KEY là chuỗi thay nguyên văn (vd '<slug>=login-otp' 'NN=03'); không --apply: in bản điền ra stdout
#   scaffold.sh next-num <dir> <pattern>   số kế tiếp, 2 chữ số, cho tên có một '*' (vd 'bug-*.md' → 06)
#   scaffold.sh --self-check
# Thoát 0 xong · 1 đích đã có · 2 sai tham số / thiếu template.
set -euo pipefail

die() { echo "scaffold: $*" >&2; exit 2; }
usage() { sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; }

fill() { # <template> + biến môi trường SC_N, SC_K_i, SC_V_i → stdout
  awk 'function rep(s, k, v,   o, i) { o = ""; while (k != "" && (i = index(s, k)) > 0) { o = o substr(s, 1, i - 1) v; s = substr(s, i + length(k)) } return o s }
    { for (j = 1; j <= ENVIRON["SC_N"]; j++) $0 = rep($0, ENVIRON["SC_K_" j], ENVIRON["SC_V_" j]); print }' "$1"
}

cmd_copy() {
  local tpl=$1 dest=$2 apply=0 n=0 kv out left; shift 2
  [ -f "$tpl" ] || die "template not found: $tpl"
  for kv in "$@"; do
    if [ "$kv" = --apply ]; then apply=1; continue; fi
    case "$kv" in *=*) ;; *) die "expected KEY=VALUE, got: $kv" ;; esac
    n=$((n + 1)); export "SC_K_$n=${kv%%=*}" "SC_V_$n=${kv#*=}"
  done
  export SC_N=$n
  [ ! -e "$dest" ] || { echo "scaffold: $dest exists — not overwritten"; return 1; }
  out=$(fill "$tpl")
  left=$(printf '%s\n' "$out" | grep -oE '<[^<>]+>' | grep -c . || true)
  if [ "$apply" -eq 1 ]; then
    mkdir -p "$(dirname "$dest")"; printf '%s\n' "$out" > "$dest"
    echo "scaffold: wrote $dest ($left placeholders left to fill)"
  else
    printf '%s\n' "$out"; echo "scaffold: preview of $dest ($left placeholders left) — add --apply to write"
  fi
}

cmd_next_num() {
  local dir=$1 pat=$2 re max=0 f n
  case "$pat" in *'*'*) ;; *) die "pattern needs one '*': $pat" ;; esac
  re="^$(printf '%s' "$pat" | sed -e 's/[].[^$\\+?(){}|]/\\&/g' -e 's/\*/([0-9]+)/')$"
  if [ -d "$dir" ]; then
    for f in "$dir"/$pat; do
      [ -e "$f" ] || continue
      n=$(basename "$f" | sed -nE "s/$re/\1/p")
      [ -n "$n" ] && [ "$((10#$n))" -gt "$max" ] && max=$((10#$n))
    done
  fi
  printf '%02d\n' $((max + 1))
}

self_check() {
  SC_DIR=$(mktemp -d); trap 'rm -rf "$SC_DIR"' EXIT; cd "$SC_DIR"
  eq() { [ "$1" = "$2" ] || { printf 'scaffold self-check FAIL (%s):\n got [%s]\nwant [%s]\n' "$3" "$1" "$2" >&2; exit 1; }; }
  printf -- '---\nslug: <slug>\n---\n# Fix batch fix-NN for <slug> & a\\b\n<keep>\n' > t.md
  eq "$(cmd_copy t.md out/x.md '<slug>=a&b\1' 'NN=03' | head -n 4 | tail -n 1)" '# Fix batch fix-03 for a&b\1 & a\b' fill-literal
  eq "$(cmd_copy t.md out/x.md '<slug>=s' | tail -n 1)" 'scaffold: preview of out/x.md (1 placeholders left) — add --apply to write' preview
  [ ! -e out/x.md ] || { echo 'scaffold self-check FAIL: preview wrote a file' >&2; exit 1; }
  eq "$(cmd_copy t.md out/x.md '<slug>=s' --apply)" 'scaffold: wrote out/x.md (1 placeholders left to fill)' apply
  eq "$(sed -n 2p out/x.md)" 'slug: s' written
  eq "$(cmd_copy t.md out/x.md '<slug>=z' --apply || true)" 'scaffold: out/x.md exists — not overwritten' no-clobber
  eq "$(sed -n 2p out/x.md)" 'slug: s' untouched
  eq "$(cmd_next_num nope 'bug-*.md')" 01 empty
  mkdir b; touch b/bug-01.md b/bug-09.md b/bug-10.md b/fix-40.md b/bug-xx.md
  eq "$(cmd_next_num b 'bug-*.md')" 11 next
  echo "scaffold self-check: ok (literal fill, preview, --apply, no-clobber, next-num)"
}

[ $# -gt 0 ] || { usage >&2; exit 2; }
case "$1" in
  --self-check) self_check ;;
  -h|--help) usage ;;
  copy) [ $# -ge 3 ] || die "usage: copy <template> <dest> [KEY=VALUE ...] [--apply]"; shift; cmd_copy "$@" ;;
  next-num) [ $# -eq 3 ] || die "usage: next-num <dir> <pattern>"; cmd_next_num "$2" "$3" ;;
  *) usage >&2; exit 2 ;;
esac
