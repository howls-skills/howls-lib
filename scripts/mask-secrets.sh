#!/usr/bin/env bash
# mask-secrets.sh — stdin -> stdout with secrets and personal data masked, one line at a time (a filter: no summary line).
#   ... | mask-secrets.sh
#   mask-secrets.sh --self-check
# Masks: Authorization / Proxy-Authorization values, Bearer|Basic|Token credentials, Cookie / Set-Cookie values,
# key=value or "key": "value" whose key holds password|passwd|pwd|secret|token|api_key|apikey|access_key|private_key|
# credential|session (any case), user:pass@ in URLs, known token shapes (ghp_/gho_/github_pat_, glpat-, xox?-, AKIA…,
# sk-…, JWT eyJ…), the local part of email addresses (kept: domain).
# ponytail: pattern list, not a secret scanner — a value with no telling key or shape passes through.
set -euo pipefail

ci() { # word -> case-insensitive ERE, "ab" -> "[Aa][Bb]"
  local lo up o="" c i
  lo=$(printf %s "$1" | tr A-Z a-z); up=$(printf %s "$1" | tr a-z A-Z)
  for ((i = 0; i < ${#lo}; i++)); do
    c=${lo:i:1}
    case $c in
      [a-z]) o="$o[${up:i:1}$c]" ;;
      *) o="$o$c" ;;
    esac
  done
  printf %s "$o"
}

build() {
  local AUTH COOKIE SCHEME KEYS k
  AUTH="(($(ci proxy-))?$(ci authorization))"
  COOKIE="(($(ci set-))?$(ci cookie))"
  SCHEME="($(ci bearer)|$(ci basic)|$(ci token))"
  KEYS=""
  for k in password passwd pwd secret token api_key api-key apikey access_key access-key private_key private-key credential session; do
    KEYS="$KEYS|$(ci "$k")"
  done
  KEYS="(${KEYS#|})"
  SED=(
    -e "s#(://[^/:@[:space:]]+:)[^@/[:space:]]+@#\1***@#g"
    -e "s#($AUTH[\"']?[[:space:]]*[:=][[:space:]]*[\"']?)[^\"',}]+#\1***#g"
    -e "s#($COOKIE[\"']?[[:space:]]*[:=][[:space:]]*[\"']?)[^\"'}]+#\1***#g"
    -e "s#($SCHEME[[:space:]]+)[A-Za-z0-9._~+/=-]{8,}#\1***#g"
    -e "s#([A-Za-z0-9_.-]*$KEYS[A-Za-z0-9_.-]*[\"']?[[:space:]]*[:=][[:space:]]*[\"']?)[^\"'[:space:],&;}]+#\1***#g"
    -e "s#(gh[pousr]_|github_pat_)[A-Za-z0-9_]{16,}#***#g"
    -e "s#glpat-[A-Za-z0-9_-]{16,}#***#g"
    -e "s#xox[abposr]-[A-Za-z0-9-]{8,}#***#g"
    -e "s#AKIA[0-9A-Z]{16}#***#g"
    -e "s#sk-[A-Za-z0-9_-]{16,}#***#g"
    -e "s#eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+#***#g"
    -e "s#[A-Za-z0-9._%+-]+@(([A-Za-z0-9-]+\.)+[A-Za-z]{2,})#***@\1#g"
  )
}

mask() { LC_ALL=C sed -E "${SED[@]}"; }

self_check() {
  local in out want n=0 fails=0
  while IFS='|' read -r in want; do
    n=$((n + 1))
    out=$(printf '%s\n' "$in" | mask)
    if [ "$out" != "$want" ]; then echo "FAIL: [$in] -> [$out], want [$want]"; fails=$((fails + 1)); fi
  done <<'EOF'
Authorization: Bearer abc.def-123456|Authorization: ***
curl -H "authorization: Basic dXNlcjpwYXNzd29yZA==" https://x|curl -H "authorization: ***" https://x
Cookie: sid=abc123; theme=dark|Cookie: ***
set-cookie: session=zzz; Path=/|set-cookie: ***
DB_PASSWORD=hunter2 PORT=5432|DB_PASSWORD=*** PORT=5432
{"api_key": "k-123", "name": "x"}|{"api_key": "***", "name": "x"}
GITHUB_TOKEN: ghp_abcdefghijklmnopqrstuvwxyz0123|GITHUB_TOKEN: ***
push to https://bob:s3cr3t@git.example.com/r.git|push to https://bob:***@git.example.com/r.git
found ghp_abcdefghijklmnopqrstuvwxyz0123 in log|found *** in log
using bearer abcdefghijkl123 now|using bearer *** now
key glpat-abcdefghijklmnop1234|key ***
jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_abc|jwt ***
aws AKIAABCDEFGHIJKLMNOP done|aws *** done
mail to nguyen.van.a@example.com.vn now|mail to ***@example.com.vn now
error: connection refused at db:5432|error: connection refused at db:5432
EOF
  [ "$fails" -eq 0 ] || { echo "self-check: FAIL ($fails of $n)"; exit 1; }
  echo "self-check: ok ($n lines: Authorization, Bearer/Basic, Cookie, key=value, JSON key, URL creds, token shapes, JWT, email, plain line kept)"
}

build
case "${1:-}" in
  --self-check) self_check ;;
  -h|--help) awk 'NR > 1 && !/^#/ { exit } NR > 1' "$0" ;;
  "") mask ;;
  *) echo "mask-secrets.sh: unknown argument $1 (reads stdin; --self-check, --help)" >&2; exit 2 ;;
esac
