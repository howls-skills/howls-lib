# Changelog

Format theo [Keep a Changelog](https://keepachangelog.com), version theo [Semantic Versioning](https://semver.org).

## [Unreleased]

## [1.2.0] - 2026-12-17

### Added

- `scripts/wiki.mjs`: dựng wiki HTML nhiều trang cho dự án, mở từ `.howl/index.html` mà không cần server. `init` tạo trang từ template, `build` gom SRS, design, ADR, flow, báo cáo, release notes và changelog vào cây trang rồi sinh chỉ mục tìm kiếm, `stamp` ghi mã băm của từng file nguồn mà trang trích dẫn.
- `wiki.mjs check`: báo lỗi khi code đổi mà `CHANGELOG.md` không đổi, khi trang trích dẫn một file đã thay đổi, khi thiếu trang hoặc sơ đồ bắt buộc, khi chưa build lại, và khi một giá trị trong `.env` xuất hiện trong tài liệu (chỉ nêu tên biến). Dự án chưa có wiki thì `check --base` chỉ áp dụng luật changelog.
- `wiki.mjs hook`: xem trước rồi cài lời gọi `check --staged` vào `pre-commit`. Worktree phụ và commit merge được bỏ qua; dự án đặt `core.hooksPath` thì lệnh chỉ in dòng cần thêm.
- `assets/wiki/`: giao diện wiki có thanh bên, mục lục, tìm kiếm không phân biệt dấu tiếng Việt, và nút xuất PDF hoặc DOCX cho riêng trang đang mở, kèm các trang con hoặc cả wiki. File DOCX được sinh ngay trong trình duyệt, sơ đồ nằm trong file dưới dạng ảnh.
- `assets/vendor/marked.esm.js` (MIT, kèm license): đọc tài liệu Markdown cũ để dựng thành trang; HTML thô trong Markdown bị escape.

### Changed

- `changelog.mjs`: thêm nhóm `Internal` cho thay đổi người dùng không nhìn thấy. Các loại `internal`, `chore`, `refactor`, `test`, `ci`, `build`, `docs` đều vào nhóm này; trước đây `refactor` vào `Changed`.
- `references/html-doc.md`: thêm bảng chọn sơ đồ theo câu hỏi cần trả lời (use case, ngữ cảnh, container, triển khai, kế hoạch, biểu đồ tải), quy tắc vẽ sơ đồ, giới hạn khoảng 120 từ mỗi mục trước khi tới hình hoặc bảng, và yêu cầu rà tiếng Việt bằng các skill `viet-humanize`, `grammar-checker-vi`, `style-guide-vi` khi đã cài.

### Security

- `assets/doc-shell.html` và wiki ghim Mermaid ở bản 11.17.2 kèm mã băm, nên trình duyệt không chạy file đã bị sửa trên CDN. Tài liệu HTML tạo từ bản 1.1.0 vẫn giữ script cũ cho tới khi được tạo lại.
- `wiki.mjs`: link trong Markdown chỉ nhận `http`, `https`, `mailto`, `tel` và đường dẫn tương đối. Link dạng khác, ví dụ `javascript:`, chỉ còn phần chữ; đường dẫn sau khi viết lại cũng không thể biến thành dạng đó. Trang dựng từ Markdown chỉ chứa các thẻ và thuộc tính trong danh sách cho phép, mọi thẻ khác hiện thành chữ.
- `wiki.mjs` từ chối `wiki.json` trỏ ra ngoài dự án, không đọc tài liệu hay nhúng ảnh nằm ngoài dự án, và không ghi file qua symlink dẫn ra ngoài `.howl/`.
- `wiki.mjs check` nhận ra giá trị trong `.env` cả khi có ghi chú cuối dòng, khi URL không có tên người dùng và khi mật khẩu được mã hoá kiểu phần trăm. File `.env` là symlink cũng được đọc; file không đọc được thì có cảnh báo.
- `html-doc.mjs`: chữ `{{BODY}}`, `{{TITLE}}` nằm trong giá trị meta được giữ nguyên, không còn bị thay bằng nội dung trang.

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
