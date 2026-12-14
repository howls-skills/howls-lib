---
name: howls-lib
description: Thư viện script dùng chung của bộ howls (resolve-cmds, c1-gate, changelog, batch table, xlsx, git-stale…). Không gọi trực tiếp — các skill howls khác gọi ../howls-lib/scripts/<tên>. Không dùng cho việc ngoài bộ howls.
---

# howls-lib

Chỉ chứa `scripts/`. Skill howls gọi bằng đường dẫn tương đối từ thư mục skill: `../howls-lib/scripts/<tên>`
(bản cài phẳng của `install.sh`). Mỗi script có `--help` và `--self-check`; mã thoát 0 xanh · 1 đỏ · 2 sai tham số.

## Mục lục script
<!-- mỗi script thêm một dòng: `tên` — việc — skill dùng -->
- `testcase_id.py` — Testcase_ID theo công thức cột A, đọc tiêu đề cột / kết quả Lần 1-3 / bằng chứng của checklist .xlsx (openpyxl, chỉ đọc) — tester-run, tester-report, tester-evidence, tester-testcase
- `xlsx_xml.py` — sửa ô / sheet .xlsx qua XML giữ ảnh, `.bak`, chặn file đang mở (stdlib) — tester-run (`ghi_ket_qua.py`), tester-testcase (`ghi_note.py`)
- `batch_table.py` — đọc bảng bug batch / fix batch `.howl/` (parse_table, collect, frontmatter, batch_checklists) — tester-run, tester-report, pm-bug-sync
- `tester_config.py` — đọc / kiểm `.howls-tester.json` (`show`, `get`, `check --need web|api`) — tester-run, tester-testcase, tester-evidence
