"""Đọc checklist / test case .xlsx của howls-tester: Testcase_ID (cột A), tiêu đề cột, kết quả từng case, bằng chứng.

Cột A là công thức kiểu =IF(F13="","",($F$2&"-"&ROW()-11-COUNTBLANK($F$12:F13))) nên file sinh bằng script
không có giá trị cache — tự tính lại theo đúng công thức từng dòng. Chỉ đọc (openpyxl read_only), không ghi.

CLI:
  python testcase_id.py <checklist.xlsx> "Xem DS"                # liệt kê toàn bộ ID của sheet
  python testcase_id.py <checklist.xlsx> "Xem DS" "khoảng trắng"  # lọc theo tên case / số dòng
  python testcase_id.py --self-check
In mỗi dòng: `dòng <n>\t<Testcase_ID>\t<Tên test case>`. Mã thoát: 0 xong · 1 không có sheet · 2 sai tham số.

Thư viện (import): testcase_ids, header_map, col, last_run, combine, read_sheet, index_media, media_for, sample_checklist.
"""
import datetime
import os
import re
import sys
import tempfile
from pathlib import Path

import openpyxl

FORMULA = re.compile(r'IF\(F(\d+)="","",\(\$F\$2&"-"&ROW\(\)-(\d+)-COUNTBLANK\(\$F\$(\d+):F(\d+)\)\)\)')
KNOWN = {"pass", "fail", "untested", "n/a"}
MEDIA = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".webm", ".txt", ".json"}  # ảnh / video (web), request + response (API)


def is_blank(v):
    return v is None or (isinstance(v, str) and v == "")


def norm(v):
    return re.sub(r"\s+", " ", str(v or "")).strip().lower()


def testcase_ids(path, sheet):
    """[(số dòng, Testcase_ID, tên case)] của sheet; dòng H1 (cột F trống) không có mã."""
    ws = openpyxl.load_workbook(path, read_only=True)[sheet]
    rows = list(ws.iter_rows(max_col=6, values_only=True))
    prefix = rows[1][5] if len(rows) > 1 else ""
    col_f = [r[5] if len(r) > 5 else None for r in rows]
    out = []
    for i, r in enumerate(rows, start=1):
        a = r[0]
        if isinstance(a, str) and a.startswith("="):
            m = FORMULA.search(a)
            if not m or is_blank(col_f[int(m.group(1)) - 1]):
                continue
            offset, start, end = int(m.group(2)), int(m.group(3)), int(m.group(4))
            blanks = sum(is_blank(col_f[k - 1]) for k in range(start, end + 1))
            out.append((i, f"{prefix}-{i - offset - blanks}", r[1]))
        elif a not in (None, "", "Testcase_ID"):
            out.append((i, str(a), r[1]))  # ID nhập tay
    return out


def header_map(rows):
    """Tìm dòng tiêu đề (ô 'Testcase_ID'), trả (dòng 0-based, {tiêu đề: [cột 0-based]}, [nhóm cột Lần 1/2/3 mỗi môi trường])."""
    for i, r in enumerate(rows[:20]):
        if r and norm(r[0]) == "testcase_id":
            cols = {}
            for c, v in enumerate(r):
                if norm(v):
                    cols.setdefault(norm(v), []).append(c)
            sub = rows[i + 1] if i + 1 < len(rows) else ()
            runs = [c for c, v in enumerate(sub) if re.fullmatch(r"lần \d+", norm(v))]
            groups = [runs[k:k + 3] for k in range(0, len(runs), 3)]
            return i, cols, groups
    return None


def col(cols, name, after=None):
    """Cột có tiêu đề `name`; `after`: lấy lần xuất hiện đầu tiên nằm sau cột đó."""
    found = cols.get(norm(name), [])
    if after is not None:
        found = [c for c in found if c > after]
    return found[0] if found else None


def last_run(values):
    """Lần test cuối có giá trị trong một môi trường (Lần 3 > Lần 2 > Lần 1)."""
    for v in reversed(values):
        if str(v or "").strip():
            return str(v).strip()
    return ""


def combine(envs):
    """Gộp kết quả các môi trường như công thức cột Q; '' = chưa test; giá trị lạ = Untested."""
    for s in ("Fail", "N/A"):
        if any(e.lower() == s.lower() for e in envs):
            return s
    if any(e and e.lower() != "pass" for e in envs):   # Untested hoặc giá trị lạ
        return "Untested"
    return "Pass" if any(envs) else ""


def read_sheet(path, ws, name):
    """Các case của một sheet checklist (None nếu sheet không phải checklist). Cột tìm theo tiêu đề."""
    rows = [tuple(r) for r in ws.iter_rows(values_only=True)]
    hdr = header_map(rows)
    if not hdr:
        return None
    _, cols, groups = hdr
    if not groups:
        return None
    get = lambda r, c: (r[c] if c is not None and c < len(r) else None)  # noqa: E731
    c_name, c_pri, c_sev = col(cols, "Tên Test case"), col(cols, "Độ ưu tiên"), col(cols, "Mức độ nghiêm trọng lỗi")
    c_note, c_bug, c_exp = col(cols, "Ghi chú"), col(cols, "Tên lỗi"), col(cols, "Kết quả mong đợi")
    c_desc = col(cols, "Mô tả lỗi")
    c_steps = col(cols, "Các bước thực hiện", after=c_bug) if c_bug is not None else None
    c_tester, c_date = col(cols, "Người test"), col(cols, "Ngày test")
    cases = []
    for row_no, tc_id, case_name in testcase_ids(path, name):
        r = rows[row_no - 1]
        runs = [[get(r, c) for c in g] for g in groups]
        envs = [last_run(v) for v in runs]
        date = get(r, c_date)
        if isinstance(date, (datetime.date, datetime.datetime)):
            date = date.strftime("%d/%m/%Y")
        s = lambda c: str(get(r, c) or "").strip()  # noqa: E731
        cases.append(dict(
            id=tc_id, row=row_no, sheet=name, name=str(case_name or ""), result=combine(envs), runs=runs,
            unknown=[e for e in envs if e and e.lower() not in KNOWN],
            priority=s(c_pri), severity=s(c_sev), expected=s(c_exp), note=s(c_note), bug=s(c_bug),
            desc=s(c_desc), steps=s(c_steps), tester=s(c_tester), date=str(date or "").strip()))
    title = rows[1][2] if len(rows) > 1 and len(rows[1]) > 2 and rows[1][2] else name
    return dict(sheet=name, title=str(title), cases=cases)


def index_media(root):
    """{tên file không đuôi: [đường dẫn]} của mọi bằng chứng dưới `root` (đệ quy)."""
    idx = {}
    if root and os.path.isdir(root):
        for p in sorted(Path(root).rglob("*")):
            if p.is_file() and p.suffix.lower() in MEDIA:
                idx.setdefault(p.stem, []).append(p)
    return idx


def media_for(idx, tc_id):
    """Bằng chứng của một case: tên = Testcase_ID hoặc Testcase_ID + một chữ thường (a/b/c…)."""
    pat = re.compile(re.escape(tc_id) + r"[a-z]?")
    return sorted(p for stem, ps in idx.items() if pat.fullmatch(stem) for p in ps)


HEADERS = ["Testcase_ID", "Tên Test case", "Tiền điều kiện", "Các bước thực hiện", "Test Data", "Kết quả mong đợi",
           "Phụ thuộc Testcase_ID", "Mức độ nghiêm trọng lỗi", "Độ ưu tiên", "Chrome", None, None, "<Môi trường kiểm thử>",
           None, None, None, "Kết quả hiện tại", "Mã Bug", "Người test", "Ngày test", "Ghi chú", "Tên lỗi", "Mô tả lỗi",
           "Các bước thực hiện"]


def sample_checklist(path, names=("Check giao diện", None, "Nhập ký tự đặc biệt", "Nhập khoảng trắng")):
    """Checklist mẫu cùng bố cục template (tiêu đề dòng 9, Lần 1/2/3 dòng 10, case từ dòng 12) cho --self-check.
    `None` trong names = dòng H1 (không mã). Trả về path."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Xem DS"
    ws["C2"], ws["F2"] = "Xem danh sách", "XDS"
    for i, h in enumerate(HEADERS, 1):
        if h:
            ws.cell(9, i, h)
    for i, c in enumerate("JKLMNO"):
        ws[f"{c}10"] = f"Lần {i % 3 + 1}"
    for k, n in enumerate(names):
        r = 12 + k
        ws[f"A{r}"] = f'=IF(F{r}="","",($F$2&"-"&ROW()-11-COUNTBLANK($F$12:F{r})))'
        ws[f"B{r}"] = n or "Nhóm"
        if n:
            ws[f"F{r}"], ws[f"I{r}"] = f"- {n} đúng", "High"
    wb.create_sheet("Note")
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    wb.save(path)
    return path


def self_check():
    tmp = Path(tempfile.mkdtemp(prefix="testcase_id-"))
    ck = sample_checklist(tmp / "ABC_Checklist_X.xlsx")
    ids = [(r, i) for r, i, _ in testcase_ids(ck, "Xem DS")]
    assert ids == [(12, "XDS-1"), (14, "XDS-2"), (15, "XDS-3")], ids
    wb = openpyxl.load_workbook(ck)
    ws = wb["Xem DS"]
    ws["J12"], ws["K14"], ws["U14"], ws["V14"], ws["M15"] = "Pass", "Fail", "Lỗi: a — Mong đợi (SRS): b", "Sai", "Blocked"
    wb.save(ck)
    sh = read_sheet(ck, openpyxl.load_workbook(ck, read_only=True)["Xem DS"], "Xem DS")
    got = {c["id"]: (c["result"], c["unknown"]) for c in sh["cases"]}
    assert got == {"XDS-1": ("Pass", []), "XDS-2": ("Fail", []), "XDS-3": ("Untested", ["Blocked"])}, got
    c2 = sh["cases"][1]
    assert c2["bug"] == "Sai" and c2["expected"] == "- Nhập ký tự đặc biệt đúng" and c2["runs"][0] == [None, "Fail", None], c2
    shots = tmp / "Screenshots" / "Menu"
    shots.mkdir(parents=True)
    for n in ("XDS-2a.png", "XDS-2b.png", "XDS-20.png", "XDS-2.txt"):
        (shots / n).write_bytes(b"x")
    assert [p.name for p in media_for(index_media(tmp / "Screenshots"), "XDS-2")] == ["XDS-2.txt", "XDS-2a.png", "XDS-2b.png"]
    print("SELF-CHECK OK: testcase_id (ID theo công thức, kết quả theo Lần, bằng chứng a/b/c)")


def main(argv):
    if argv[1:] == ["--self-check"]:
        self_check()
        return 0
    if len(argv) < 3 or argv[1] in ("-h", "--help"):
        print(__doc__)
        return 2
    path, sheet = argv[1], argv[2]
    key = argv[3].lower() if len(argv) > 3 else None
    try:
        rows = testcase_ids(path, sheet)
    except KeyError:
        print(f"{path}: không có sheet '{sheet}'", file=sys.stderr)
        return 1
    n = 0
    for row, tc_id, name in rows:
        if key and key not in str(name).lower() and key != str(row):
            continue
        print(f"dòng {row}\t{tc_id}\t{name}")
        n += 1
    print(f"{n} case", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv))
