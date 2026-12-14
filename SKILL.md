---
name: howls-lib
description: Thư viện script dùng chung của bộ howls (resolve-cmds, c1-gate, changelog, batch table, xlsx, git-stale…). Không gọi trực tiếp — các skill howls khác gọi ../howls-lib/scripts/<tên>. Không dùng cho việc ngoài bộ howls.
---

# howls-lib

Chỉ chứa `scripts/`. Skill howls gọi bằng đường dẫn tương đối từ thư mục skill: `../howls-lib/scripts/<tên>`
(bản cài phẳng của `install.sh`). Mỗi script có `--help` và `--self-check`; mã thoát 0 xanh · 1 đỏ · 2 sai tham số.

## Mục lục script
<!-- mỗi script thêm một dòng: `tên` — việc — skill dùng -->
- `find-skill.sh` — tìm SKILL.md của một skill theo tên qua các gốc skill chuẩn (dự án, claude, codex, agy; `--provider`, `--all`) — pm-evolve (doctor)
- `splice-marker.mjs` — thay/chèn khối giữa marker `<!-- howl:context -->`, giữ nguyên byte ngoài marker, in diff, `--get` đọc khối — pm-init, pm-case-study (promote)
