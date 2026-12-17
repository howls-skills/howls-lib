---
name: howls-lib
description: Thư viện script dùng chung của bộ howls (resolve-cmds, c1-gate, changelog, batch table, xlsx, git-stale, html-doc…) kèm khung HTML và quy tắc tài liệu HTML. Không gọi trực tiếp — các skill howls khác gọi ../howls-lib/scripts/<tên>. Không dùng cho việc ngoài bộ howls.
---

# howls-lib

Gồm `scripts/` (script dùng chung), `assets/` (`doc-shell.html`: khung HTML chung cho tài liệu người đọc) và `references/`
(`html-doc.md`: quy tắc viết tài liệu HTML, mọi skill howls trỏ tới). Skill howls gọi bằng đường dẫn tương đối từ thư mục skill: `../howls-lib/scripts/<tên>`
(bản cài phẳng của `install.sh`). Mỗi script có `--help` và `--self-check`; mã thoát 0 xanh · 1 đỏ · 2 sai tham số.

## Mục lục script
<!-- mỗi script thêm một dòng: `tên` — việc — skill dùng -->
- `resolve-cmds.mjs [dir] [--json]` — lệnh lint/typecheck/build/test/coverage: `.howl/config.yaml` → manifest; thiếu = `pending`, caveat/CLAUDE.md in thành `hint` — dev-review (check.sh), dev-implement, devops-pipeline
- `c1-gate.mjs --base <sha> [--report <file>]` — cổng C1 nhánh ≥ 90% trên file nguồn đã đổi (lcov, coverage-summary.json, coverage.py json, jacoco.xml; khác ⇒ pending) — dev-implement, dev-review, dev-bugfix
- `git-stale.sh stale|changed|verify-paths|churn` — độ cũ của project.md / flow doc (`.html`: meta `howl:verified_sha`) so với git, kiểm đường dẫn trong backtick và `<code>` (`.html`), file đổi nhiều — dev-codemap, dev-docs, pm-orchestrate
- `scaffold.sh copy <template> <dest> [KEY=VALUE…] [--apply] | next-num <dir> <pattern>` — chép template không ghi đè, điền khoá nguyên văn; số kế tiếp 2 chữ số — dev-bugfix, tester (bug-NN)
- `testcase_id.py` — Testcase_ID theo công thức cột A, đọc tiêu đề cột / kết quả Lần 1-3 / bằng chứng của checklist .xlsx (openpyxl, chỉ đọc) — tester-run, tester-report, tester-evidence, tester-testcase
- `xlsx_xml.py` — sửa ô / sheet .xlsx qua XML giữ ảnh, `.bak`, chặn file đang mở (stdlib) — tester-run (`ghi_ket_qua.py`), tester-testcase (`ghi_note.py`)
- `batch_table.py` — đọc bảng bug batch / fix batch `.howl/` (parse_table, collect, frontmatter, batch_checklists) — tester-run, tester-report, pm-bug-sync
- `tester_config.py` — đọc / kiểm `.howls-tester.json` (`show`, `get`, `check --need web|api`) — tester-run, tester-testcase, tester-evidence
- `find-skill.sh` — tìm SKILL.md của một skill theo tên qua các gốc skill chuẩn (dự án, claude, codex, agy; `--provider`, `--all`) — pm-evolve (doctor)
- `splice-marker.mjs` — thay/chèn khối giữa marker `<!-- howl:context -->`, giữ nguyên byte ngoài marker, in diff, `--get` đọc khối — pm-init, pm-case-study (promote)
- `changelog.mjs` — `init` · `add --type <t> --bullet "…"` (refactor/test/ci/chore/build/docs → `Internal`) · `read-unreleased [--json]` · `cut <X.Y.Z> [--date]` trên CHANGELOG.md của cwd (Keep a Changelog; tạo `[Unreleased]` khi thiếu, cập nhật compare link; `.bak` khi file không sạch trong git) — devops-release, dev-docs
- `mask-secrets.sh` — lọc stdin → stdout, che Authorization/Bearer/Cookie, khoá kiểu password/token/secret/api_key, user:pass@ trong URL, dạng token đã biết (ghp_, glpat-, AKIA, JWT…), phần tên của email — devops-monitor, devops-deploy, devops-pipeline
- `append-record.sh <file> <heading>` — nối một mục `## <heading>` (thân từ stdin, đã qua mask-secrets) vào file Markdown, tạo file + thư mục khi thiếu — devops-monitor, devops-deploy
- `html-doc.mjs` — `new <body.html|-> <dest.html> [KEY=VALUE…] [--lang vi] [--apply]` bọc body bằng `assets/doc-shell.html` (không ghi đè, meta đầu body lên `<head>`, title từ `<h1>`) · `meta get|set <file> <key> [value]` đọc / sửa `<meta name="howl:<key>">` (`.md` cũ: frontmatter); import được: `wrap()`, `getMeta()`, `setMeta()`; quy tắc ở `references/html-doc.md` — ba-srs, ba-design, dev-docs, dev-review, tester-report, devops-release, pm-orchestrate
- `wiki.mjs` — `init --templates <dir> [--apply]` · `build` · `stamp <trang>… [--status ok|draft]` · `check [--staged | --base <sha>]` · `hook [--apply]`: wiki `.howl/index.html` + `wiki/` (manifest `wiki/wiki.json`, gom SRS/design/ADR… tại chỗ, `.md` cũ dựng thành trang qua `assets/vendor/marked.esm.js`, `data.js` cho `assets/wiki/`); cổng changelog / stale / pages / secrets, pre-commit — dev-docs, pm-init, pm-orchestrate, devops-release
- `howl-config.mjs` — `get <a.b.c>` · `dump [--json]` đọc `.howl/config.yaml` (YAML tối giản, không dependency; giới hạn ghi trong `--help`); import được: `loadConfig(dir)`, `getKey()` — devops-deploy, devops-monitor
