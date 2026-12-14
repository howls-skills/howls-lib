#!/usr/bin/env python3
"""Đọc bảng của bug batch / fix batch howls (`.howl/tester/batches/bug-*.md`, `.howl/dev/fixes/fix-*.md`).

Định dạng bảng: pm-orchestrate references/handoff.md (howls-pm). Chỉ thư viện chuẩn, chỉ đọc.
parse_table / collect / cells / batch_slugs + hằng tách nguyên văn từ pm-bug-sync/scripts/export_bugs.py
(giữ tên và chữ ký); thêm frontmatter(), batch_checklists().

  batch_table.py [--root DIR] [--slug SLUG]   in các dòng bug (đã ghép fix batch) dạng JSON
  batch_table.py --self-check
Mã thoát: 0 xong · 2 sai tham số.
"""
import argparse
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

COLUMNS = ["Batch", "Testcase_ID", "Severity", "Title", "Steps", "Expected", "Actual", "Evidence",
           "Status", "Fix status", "Root cause", "Fix files", "Regression test", "Source"]
# bug/fix table header -> export column
BUG_HEADERS = {"testcase_id": "Testcase_ID", "severity": "Severity", "title": "Title", "steps": "Steps",
               "expected": "Expected", "actual": "Actual", "evidence path": "Evidence", "evidence": "Evidence",
               "status": "Status", "source": "Source"}
FIX_HEADERS = {"testcase_id": "Testcase_ID", "root cause": "Root cause", "fix (files)": "Fix files",
               "fix files": "Fix files", "regression unit test": "Regression test",
               "regression test": "Regression test", "status": "Fix status"}
NUM = re.compile(r"(?:bug|fix)-(\d+)")


def cells(line):
    parts = re.split(r"(?<!\\)\|", line.strip().strip("|"))
    return [re.sub(r"<br\s*/?>", "\n", p.strip().replace("\\|", "|"), flags=re.I) for p in parts]


def parse_table(text, header_map):
    """First markdown table whose header contains Testcase_ID → list of dicts keyed by export column."""
    rows, keys = [], None
    for line in text.splitlines():
        if not line.lstrip().startswith("|"):
            if keys:
                break
            continue
        row = cells(line)
        if keys is None:
            if any(c.lower() == "testcase_id" for c in row):
                keys = [header_map.get(c.lower()) for c in row]
            continue
        if all(set(c) <= set("-: ") for c in row):
            continue
        rows.append({k: v for k, v in zip(keys, row) if k})
    return rows


def batch_slugs(text):
    slugs = set()
    m = re.search(r"^#\s*Bug batch\s+bug-\d+\s*[—-]+\s*(\S+)", text, re.M)
    if m:
        slugs.add(m.group(1))
    m = re.search(r"feature:\s*([^\s·]+)", text)
    if m:
        slugs.add(m.group(1))
    return slugs


def collect(root, slug=None):
    root = Path(root)
    fixes = {}
    for f in sorted((root / ".howl/dev/fixes").glob("fix-*.md")):
        nn = int(NUM.search(f.name).group(1))
        for r in parse_table(f.read_text(encoding="utf-8"), FIX_HEADERS):
            fixes[(nn, r.get("Testcase_ID", ""))] = r  # later rounds append rows: last wins
    out = []
    for f in sorted((root / ".howl/tester/batches").glob("bug-*.md")):
        text = f.read_text(encoding="utf-8")
        if slug and slug != "all" and slug not in batch_slugs(text):
            continue
        nn = int(NUM.search(f.name).group(1))
        for r in parse_table(text, BUG_HEADERS):
            fix = fixes.get((nn, r.get("Testcase_ID", "")), {})
            row = {c: r.get(c) or fix.get(c) or "" for c in COLUMNS}
            row["Batch"] = f"bug-{nn:02d}"
            row["Source"] = row["Source"] or "-"
            out.append(row)
    return out


def frontmatter(text):
    """Khoá: giá trị của khối --- đầu file (chỉ dạng phẳng `key: value`)."""
    m = re.match(r"---\s*\n(.*?)\n---", text, re.S)
    out = {}
    for line in (m.group(1).splitlines() if m else []):
        k, sep, v = line.partition(":")
        if sep and k.strip():
            out[k.strip()] = v.strip()
    return out


def batch_checklists(text):
    """Tên file các checklist mà bug batch ghi ở `checklist:` (có thể nhiều file, cách nhau bởi dấu phẩy)."""
    return [Path(p.strip()).name for p in frontmatter(text).get("checklist", "").split(",") if p.strip()]


BUG_SAMPLE = """---
batch: bug-01
created: 2026-12-01
checklist: .howl/tester/X/ABC_Checklist_XemDS.xlsx
---

# Bug batch bug-01 — xem-ds

| Testcase_ID | Severity | Title | Steps | Expected | Actual | Evidence path | Status | Source |
|---|---|---|---|---|---|---|---|---|
| XDS-2 | major | Không chặn \\| ký tự | 1. Nhập<br>2. Lưu | Chặn | Lưu được | a.png | open | - |
| XDS-3 | block | Mất dữ liệu | 1. Xoá | Còn | Mất | b.png | open | jira:ABC-1 |
"""
FIX_SAMPLE = """---
answers: bug-01
---
# Fix batch fix-01

| Testcase_ID | Root cause | Fix (files) | Regression unit test | Status |
| --- | --- | --- | --- | --- |
| XDS-2 | thiếu validate | `a.ts` | `t1` | fixed |
| XDS-3 | đúng SRS | - | - | wontdo |
"""


def self_check():
    root = Path(tempfile.mkdtemp(prefix="batch_table-"))
    (root / ".howl/tester/batches").mkdir(parents=True)
    (root / ".howl/dev/fixes").mkdir(parents=True)
    (root / ".howl/tester/batches/bug-01.md").write_text(BUG_SAMPLE, encoding="utf-8")
    (root / ".howl/dev/fixes/fix-01.md").write_text(FIX_SAMPLE, encoding="utf-8")
    rows = collect(root)
    assert [(r["Testcase_ID"], r["Status"], r["Fix status"]) for r in rows] == [("XDS-2", "open", "fixed"), ("XDS-3", "open", "wontdo")], rows
    assert rows[0]["Title"] == "Không chặn | ký tự" and rows[0]["Steps"] == "1. Nhập\n2. Lưu" and rows[1]["Root cause"] == "đúng SRS", rows
    assert rows[0]["Source"] == "-" and rows[1]["Source"] == "jira:ABC-1" and rows[0]["Batch"] == "bug-01"
    assert collect(root, "xem-ds") == rows and collect(root, "khac") == []
    assert frontmatter(BUG_SAMPLE)["checklist"].endswith("ABC_Checklist_XemDS.xlsx") and frontmatter("# x") == {}
    assert batch_checklists("---\nchecklist: /a/X.xlsx, b/Y.xlsx\n---\n") == ["X.xlsx", "Y.xlsx"] and batch_checklists("# x") == []
    shutil.rmtree(root)
    print("SELF-CHECK OK: batch_table (bảng bug + fix, ghép theo số batch, lọc slug, frontmatter)")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=".")
    ap.add_argument("--slug")
    ap.add_argument("--self-check", action="store_true")
    a = ap.parse_args()
    if a.self_check:
        self_check()
        return 0
    rows = collect(a.root, a.slug)
    print(json.dumps(rows, ensure_ascii=False, indent=2))
    print(f"{len(rows)} dòng bug", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
