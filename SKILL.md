---
name: howls-lib
description: Thư viện script dùng chung của bộ howls (resolve-cmds, c1-gate, changelog, batch table, xlsx, git-stale…). Không gọi trực tiếp — các skill howls khác gọi ../howls-lib/scripts/<tên>. Không dùng cho việc ngoài bộ howls.
---

# howls-lib

Chỉ chứa `scripts/`. Skill howls gọi bằng đường dẫn tương đối từ thư mục skill: `../howls-lib/scripts/<tên>`
(bản cài phẳng của `install.sh`). Mỗi script có `--help` và `--self-check`; mã thoát 0 xanh · 1 đỏ · 2 sai tham số.

## Mục lục script
<!-- mỗi script thêm một dòng: `tên` — việc — skill dùng -->
- `resolve-cmds.mjs [dir] [--json]` — lệnh lint/typecheck/build/test/coverage: `.howl/config.yaml` → manifest; thiếu = `pending`, caveat/CLAUDE.md in thành `hint` — dev-review (check.sh), dev-implement, devops-pipeline
- `c1-gate.mjs --base <sha> [--report <file>]` — cổng C1 nhánh ≥ 90% trên file nguồn đã đổi (lcov, coverage-summary.json, coverage.py json, jacoco.xml; khác ⇒ pending) — dev-implement, dev-review, dev-bugfix
- `git-stale.sh stale|changed|verify-paths|churn` — độ cũ của project.md / flow doc so với git, kiểm đường dẫn trong backtick, file đổi nhiều — dev-codemap, dev-docs, pm-orchestrate
- `scaffold.sh copy <template> <dest> [KEY=VALUE…] [--apply] | next-num <dir> <pattern>` — chép template không ghi đè, điền khoá nguyên văn; số kế tiếp 2 chữ số — dev-bugfix, tester (bug-NN)
