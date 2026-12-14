---
name: howls-lib
description: Thư viện script dùng chung của bộ howls (resolve-cmds, c1-gate, changelog, batch table, xlsx, git-stale…). Không gọi trực tiếp — các skill howls khác gọi ../howls-lib/scripts/<tên>. Không dùng cho việc ngoài bộ howls.
---

# howls-lib

Chỉ chứa `scripts/`. Skill howls gọi bằng đường dẫn tương đối từ thư mục skill: `../howls-lib/scripts/<tên>`
(bản cài phẳng của `install.sh`). Mỗi script có `--help` và `--self-check`; mã thoát 0 xanh · 1 đỏ · 2 sai tham số.

## Mục lục script
<!-- mỗi script thêm một dòng: `tên` — việc — skill dùng -->
- `changelog.mjs` — `init` · `add --type <t> --bullet "…"` · `read-unreleased [--json]` · `cut <X.Y.Z> [--date]` trên CHANGELOG.md của cwd (Keep a Changelog; tạo `[Unreleased]` khi thiếu, cập nhật compare link; `.bak` khi file không sạch trong git) — devops-release, dev-docs
- `mask-secrets.sh` — lọc stdin → stdout, che Authorization/Bearer/Cookie, khoá kiểu password/token/secret/api_key, user:pass@ trong URL, dạng token đã biết (ghp_, glpat-, AKIA, JWT…), phần tên của email — devops-monitor, devops-deploy, devops-pipeline
- `append-record.sh <file> <heading>` — nối một mục `## <heading>` (thân từ stdin, đã qua mask-secrets) vào file Markdown, tạo file + thư mục khi thiếu — devops-monitor, devops-deploy
- `howl-config.mjs` — `get <a.b.c>` · `dump [--json]` đọc `.howl/config.yaml` (YAML tối giản, không dependency; giới hạn ghi trong `--help`); import được: `loadConfig(dir)`, `getKey()` — devops-deploy, devops-monitor
