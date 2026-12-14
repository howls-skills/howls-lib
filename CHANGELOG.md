# Changelog

Format theo [Keep a Changelog](https://keepachangelog.com), version theo [Semantic Versioning](https://semver.org).

## [Unreleased]

## [1.1.0] - 2026-12-15

### Added

- `assets/doc-shell.html`: khung HTML dùng chung cho mọi tài liệu người đọc của bộ howls, gồm CSS nhúng sẵn, giao diện sáng/tối, mục lục tự sinh từ h2/h3, `<figure>` có chú thích và sơ đồ Mermaid tải qua CDN (khi offline vẫn hiện mã nguồn sơ đồ).
- `scripts/html-doc.mjs`: lệnh `new` bọc body template thành trang HTML (không ghi đè, chuyển meta lên `<head>`, lấy tiêu đề từ `<h1>`); lệnh `meta get|set` đọc và sửa `<meta name="howl:<key>">`, với file `.md` cũ thì đọc và sửa frontmatter. Script node khác import được `wrap()`, `getMeta()`, `setMeta()`.
- `references/html-doc.md`: quy tắc chung cho tài liệu HTML, nêu loại tài liệu nào dùng HTML, cấu trúc trang, cách chú thích hình, chọn sơ đồ Mermaid, chụp màn hình và đặt metadata.

### Changed

- `git-stale.sh`: `stale` và `changed` đọc `verified_sha` từ meta của file `.html`; `verify-paths` kiểm thêm đường dẫn trong `<code>…</code>` của file `.html`. File `.md` vẫn chạy như cũ.

## [1.0.0] - 2026-12-14

### Added

- Thư viện script dùng chung của bộ howls, gọi bằng `../howls-lib/scripts/<tên>` (bản cài phẳng của `install.sh`); mỗi script có `--help`, `--self-check`, mã thoát 0/1/2.
- Dev: `resolve-cmds.mjs`, `c1-gate.mjs`, `git-stale.sh`, `scaffold.sh`.
- Tester: `testcase_id.py`, `xlsx_xml.py`, `batch_table.py`, `tester_config.py` (gộp các bản chép trong howls-tester / howls-pm).
- PM: `find-skill.sh`, `splice-marker.mjs`.
- DevOps: `changelog.mjs`, `mask-secrets.sh`, `append-record.sh`, `howl-config.mjs`.
