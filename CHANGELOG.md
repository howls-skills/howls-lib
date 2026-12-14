# Changelog

Format theo [Keep a Changelog](https://keepachangelog.com), version theo [Semantic Versioning](https://semver.org).

## [Unreleased]

## [1.0.0] - 2026-12-14

### Added

- Thư viện script dùng chung của bộ howls, gọi bằng `../howls-lib/scripts/<tên>` (bản cài phẳng của `install.sh`); mỗi script có `--help`, `--self-check`, mã thoát 0/1/2.
- Dev: `resolve-cmds.mjs`, `c1-gate.mjs`, `git-stale.sh`, `scaffold.sh`.
- Tester: `testcase_id.py`, `xlsx_xml.py`, `batch_table.py`, `tester_config.py` (gộp các bản chép trong howls-tester / howls-pm).
- PM: `find-skill.sh`, `splice-marker.mjs`.
- DevOps: `changelog.mjs`, `mask-secrets.sh`, `append-record.sh`, `howl-config.mjs`.
