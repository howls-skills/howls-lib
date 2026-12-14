#!/usr/bin/env bash
# git-stale.sh — độ cũ của tài liệu con trỏ (.howl/dev/project.md, .howl/dev/flows/*.html|*.md) so với git.
# verified_sha: .html đọc <meta name="howl:verified_sha" content="…">, .md đọc frontmatter.
# Luật gốc: dev-codemap references/project-map.md "Staleness rule" và "Merge and verification". Chỉ đọc.
#   git-stale.sh stale <map> [--max 30]   FRESH | STALE: thiếu file · verified_sha lạ · quá <max> commit · đường dẫn chết
#   git-stale.sh changed <sha|doc>        file đổi <sha>..HEAD ("M p", "D p", "R cũ -> mới"); cho <doc> thì lấy
#                                         verified_sha của nó và chỉ giữ file mà doc nhắc tới
#   git-stale.sh verify-paths <file>      mọi đường dẫn trong backtick (.html: cả <code>…</code>) phải tồn tại
#                                         (gốc repo); ":N" phải ≤ số dòng
#   git-stale.sh churn [--since 6.months] [-n 10]   file đổi nhiều nhất: "path — n commits"
#   git-stale.sh --self-check
# Chạy trong repo đích. Thoát 0 sạch · 1 có phát hiện (cũ, đổi, chết) · 2 sai tham số / không phải repo.
set -euo pipefail

die() { echo "git-stale: $*" >&2; exit 2; }
usage() { sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; }
abspath() { (cd "$(dirname "$1")" && printf '%s/%s\n' "$(pwd -P)" "$(basename "$1")"); }
sha_of() {
  case $1 in
    *.html | *.htm) sed -n 's/.*<meta name="howl:verified_sha" content="\([^"]*\)".*/\1/p' "$1" | head -n 1 ;;
    *) sed -n '1,/^---$/{s/^verified_sha:[[:space:]]*//p;}' "$1" | head -n 1 | tr -d "\"' " ;;
  esac
}
known() { [ -n "$1" ] && git cat-file -e "$1^{commit}" 2>/dev/null; }

# token trong backtick (.html: cả <code>…</code> một dòng, bỏ escape &amp; &lt; &gt;) → "path<TAB>line" (line rỗng nếu
# không có); bỏ lệnh (có khoảng trắng), glob, URL, placeholder, @scope, route "/…". ponytail: tên có dấu chấm như "a.b.load" vẫn bị coi là file — người đọc tự loại.
tokens() {
  { grep -oE '`[^`]+`' "$1" | tr -d '`'
    case $1 in *.html | *.htm) grep -oE '<code>[^<]+</code>' "$1" | sed -E 's#</?code>##g; s/&lt;/</g; s/&gt;/>/g; s/&amp;/\&/g' ;; esac
  } | grep -vE '[[:space:]*<>$]|://|^[@/-]' \
    | grep -E '/|\.[A-Za-z]{1,5}(:[0-9,-]+)?$' \
    | sed -E 's/^([^:]+)(:([0-9]+)[0-9,-]*)?$/\1	\3/' | sort -u || true
}

verify_paths() { # <file> → in UNRESOLVED/BADLINE; thoát 1 khi có
  local f bad=0 p n lines
  f=$(abspath "$1"); cd "$(git rev-parse --show-toplevel)"
  while IFS='	' read -r p n; do
    [ -n "$p" ] || continue
    if [ ! -e "$p" ]; then echo "UNRESOLVED $p"; bad=$((bad + 1)); continue; fi
    if [ -n "$n" ] && [ -f "$p" ]; then
      lines=$(wc -l < "$p" | tr -d ' ')
      [ "$n" -le "$((lines + 1))" ] || { echo "BADLINE $p:$n (file has $lines lines)"; bad=$((bad + 1)); }
    fi
  done <<EOF
$(tokens "$f")
EOF
  [ "$bad" -eq 0 ]
}

cmd_stale() {
  local map=$1 max=$2 sha n reasons="" out=""
  [ -f "$map" ] || { echo "STALE: missing $map"; return 1; }
  sha=$(sha_of "$map")
  known "$sha" || { echo "STALE: verified_sha '$sha' unknown to git — full learn"; return 1; }
  n=$(git rev-list --count "$sha..HEAD")
  [ "$n" -le "$max" ] || reasons="$n commits behind (> $max)"
  if ! out=$(verify_paths "$map"); then
    [ -z "$reasons" ] || reasons="$reasons · "
    reasons="$reasons$(printf '%s\n' "$out" | grep -c .) dead paths"
  fi
  if [ -n "$reasons" ]; then echo "STALE: $reasons"; [ -z "$out" ] || printf '%s\n' "$out"; return 1; fi
  echo "FRESH: $n commits behind · all paths resolve"
}

cmd_changed() {
  local arg=$1 sha doc="" list keep="" line p q mentioned
  if [ -f "$arg" ]; then doc=$(abspath "$arg"); sha=$(sha_of "$arg"); else sha=$arg; fi
  known "$sha" || { echo "STALE: verified_sha '$sha' unknown to git — re-trace"; return 1; }
  list=$(git diff --name-status -M "$sha..HEAD" 2>/dev/null | awk -F'\t' '{ s = substr($1, 1, 1); if (s == "R") print "R " $2 " -> " $3; else print s " " $2 }')
  if [ -n "$doc" ] && [ -n "$list" ]; then
    mentioned=$(tokens "$doc" | cut -f1)
    while IFS= read -r line; do
      p=${line#? }; p=${p%% -> *}; q=${line##* -> }
      if printf '%s\n' "$mentioned" | grep -qxF -e "$p" -e "$q"; then keep="$keep$line
"; fi
    done <<EOF
$list
EOF
    list=$(printf '%s' "$keep")
  fi
  [ -n "$list" ] || { echo "changed: none since $(git rev-parse --short "$sha")"; return 0; }
  printf '%s\n' "$list"; echo "changed: $(printf '%s\n' "$list" | grep -c .) since $(git rev-parse --short "$sha")"; return 1
}

cmd_churn() {
  git log --since="$1" --name-only --pretty=format: | grep -v '^$' | sort | uniq -c | sort -rn \
    | awk -v n="$2" 'NR <= n { print $2 " — " $1 " commits" }'
}

self_check() {
  local sha short; SC_DIR=$(mktemp -d); trap 'rm -rf "$SC_DIR"' EXIT
  cd "$SC_DIR"; git init -q; git config user.email x@x; git config user.name x; echo .howl/ >> .git/info/exclude
  mkdir -p src .howl/dev; printf 'a\nb\nc\n' > src/a.ts; echo x > src/b.ts; echo q > 'src/q&r.ts'; git add .; git commit -qm base
  sha=$(git rev-parse HEAD); short=$(git rev-parse --short HEAD)
  printf -- '---\nverified_sha: %s\n---\n- `src/a.ts:3` ok\n- `src/b.ts` · `GET /x` · `npm run build --x/y` · `@types/node`\n' "$sha" > .howl/dev/project.md
  eq() { [ "$1" = "$2" ] || { printf 'git-stale self-check FAIL (%s):\n got [%s]\nwant [%s]\n' "$3" "$1" "$2" >&2; exit 1; }; }
  eq "$(cmd_stale .howl/dev/project.md 30)" "FRESH: 0 commits behind · all paths resolve" fresh
  mkdir -p .howl/dev/flows
  printf '<html><head>\n<meta name="howl:verified_sha" content="%s">\n</head><body>\n<p><code>src/a.ts:3</code> · <code>src/b.ts</code> · <code>src/q&amp;r.ts</code> · <code>npm run x</code></p>\n<pre><code class="x">src/zz.ts</code></pre>\n</body></html>\n' "$sha" > .howl/dev/flows/f.html
  eq "$(cmd_stale .howl/dev/flows/f.html 30)" "FRESH: 0 commits behind · all paths resolve" html-fresh
  echo 'new file' > src/c.ts; git rm -q src/b.ts; git add .; git commit -qm two
  eq "$(cmd_changed "$sha" || true)" "$(printf 'D src/b.ts\nA src/c.ts\nchanged: 2 since %s' "$short")" changed-sha
  eq "$(cmd_changed .howl/dev/project.md || true)" "$(printf 'D src/b.ts\nchanged: 1 since %s' "$short")" changed-doc
  eq "$(cmd_changed .howl/dev/flows/f.html || true)" "$(printf 'D src/b.ts\nchanged: 1 since %s' "$short")" html-changed
  eq "$(cmd_stale .howl/dev/flows/f.html 0 || true)" "$(printf 'STALE: 1 commits behind (> 0) · 1 dead paths\nUNRESOLVED src/b.ts')" html-stale
  eq "$(cmd_stale .howl/dev/project.md 0 || true)" "$(printf 'STALE: 1 commits behind (> 0) · 1 dead paths\nUNRESOLVED src/b.ts')" stale
  printf -- '- `src/a.ts:9`\n' > m.md
  eq "$(verify_paths m.md || true)" "BADLINE src/a.ts:9 (file has 3 lines)" badline
  eq "$(cmd_stale nope.md 30 || true)" "STALE: missing nope.md" missing
  printf -- '---\nverified_sha: deadbeef\n---\n' > m.md
  eq "$(cmd_stale m.md 30 || true)" "STALE: verified_sha 'deadbeef' unknown to git — full learn" unknown
  eq "$(cmd_churn 1.year 1)" "src/b.ts — 2 commits" churn
  echo "git-stale self-check: ok (fresh, stale by count + dead path, badline, missing, unknown sha, changed sha/doc, churn; .html meta sha + <code> paths)"
}

[ $# -gt 0 ] || { usage >&2; exit 2; }
case "$1" in
  --self-check) self_check ;;
  -h|--help) usage ;;
  stale|changed|verify-paths|churn)
    sub=$1; shift
    git rev-parse --git-dir >/dev/null 2>&1 || die "not a git repository: $(pwd)"
    case "$sub" in
      stale) [ $# -ge 1 ] || die "usage: stale <map> [--max 30]"; map=$1; max=30
             [ "${2:-}" != --max ] || max=${3:?--max needs a number}; cmd_stale "$map" "$max" ;;
      changed) [ $# -eq 1 ] || die "usage: changed <sha|doc>"; cmd_changed "$1" ;;
      verify-paths) { [ $# -eq 1 ] && [ -f "$1" ]; } || die "usage: verify-paths <file>"
                    if verify_paths "$1"; then echo "verify-paths: all resolve"; else echo "verify-paths: unresolved above"; exit 1; fi ;;
      churn) since=6.months n=10
             while [ $# -gt 0 ]; do case "$1" in --since) since=$2; shift 2 ;; -n) n=$2; shift 2 ;; *) die "usage: churn [--since 6.months] [-n 10]" ;; esac; done
             cmd_churn "$since" "$n" ;;
    esac ;;
  *) usage >&2; exit 2 ;;
esac
