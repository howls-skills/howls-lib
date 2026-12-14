"""Sửa .xlsx bằng XML trong gói zip — giữ nguyên ảnh, định dạng, công thức (openpyxl làm mất ảnh khi lưu).

Chỉ dùng thư viện chuẩn. Dùng chung cho ghi_note.py (tester-testcase) và ghi_ket_qua.py (tester-run).

Thư viện (import):
  norm, attr, col_num, col_letter, esc, cell        — tiện ích chuỗi / ô
  sheet_part(z, name)                               — đường dẫn XML của sheet theo tên (None nếu không có)
  shared_strings(z), read_rows(xml, shared)          — đọc {dòng: {cột: giá trị}}
  drawing_last_row(z, part)                         — dòng cuối bị ảnh che
  append_children(sx, block, child_re, children)     — thêm phần tử vào styles.xml
  set_cells(xml, {"J14": "Pass"})                    — ghi chuỗi vào ô, giữ style ô cũ
  full_calc_on_load(workbook_xml)                   — bắt Excel tính lại công thức khi mở
  check_closed(path)                                — dừng nếu file đang mở trong Excel (~$ khoá)
  save_parts(path, {part: bytes})                   — ghi file tạm, kiểm phần còn lại giữ nguyên từng byte, .bak, thay file
CLI: python xlsx_xml.py --self-check
"""
import math
import os
import re
import shutil
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
ROW_RE = re.compile(r"<row\b[^>]*?/>|<row\b[^>]*>.*?</row>", re.S)
CELL_RE = re.compile(r"<c\b[^>]*?/>|<c\b[^>]*>.*?</c>", re.S)
SHEETDATA_RE = re.compile(r"<sheetData\s*/>|<sheetData\b[^>]*>(.*?)</sheetData>", re.S)


def norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip().lower()


def col_num(letters):
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n


def col_letter(n):
    s = ""
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def attr(tag, name):
    m = re.search(r'\b%s="([^"]*)"' % re.escape(name), tag)
    return m.group(1) if m else None


def sheet_part(z, name):
    """Đường dẫn file XML của sheet `name` (so không phân biệt hoa thường / khoảng trắng) trong gói .xlsx."""
    wbx = z.read("xl/workbook.xml").decode("utf-8")
    rels = z.read("xl/_rels/workbook.xml.rels").decode("utf-8")
    for tag in re.findall(r"<sheet\b[^>]*>", wbx):
        if norm(attr(tag, "name")) == norm(name):
            rid = attr(tag, "r:id")
            for rel in re.findall(r"<Relationship\b[^>]*>", rels):
                if attr(rel, "Id") == rid:
                    target = attr(rel, "Target")
                    return target.lstrip("/") if target.startswith("/") else "xl/" + target
    return None


def shared_strings(z):
    if "xl/sharedStrings.xml" not in z.namelist():
        return []
    root = ET.fromstring(z.read("xl/sharedStrings.xml"))
    return ["".join(t.text or "" for t in si.iter(NS + "t")) for si in root.iter(NS + "si")]


def read_rows(sheet_xml, shared):
    """{số dòng: {chữ cột: giá trị}} của các ô có nội dung."""
    rows = {}
    for row in ET.fromstring(sheet_xml.encode("utf-8")).iter(NS + "row"):
        cells = {}
        for c in row.iter(NS + "c"):
            ref, typ, v = c.get("r", ""), c.get("t"), c.find(NS + "v")
            if typ == "inlineStr":
                val = "".join(t.text or "" for t in c.iter(NS + "t"))
            elif v is None or v.text is None:
                val = ""
            elif typ == "s":
                val = shared[int(v.text)]
            else:
                val = v.text
            if val != "":
                cells[re.sub(r"\d", "", ref)] = val
        if cells:
            rows[int(row.get("r"))] = cells
    return rows


def drawing_last_row(z, part):
    """Dòng cuối cùng bị ảnh che trong sheet (0 nếu sheet không có ảnh)."""
    rel_path = os.path.dirname(part) + "/_rels/" + os.path.basename(part) + ".rels"
    if rel_path not in z.namelist():
        return 0
    last = 0
    for rel in re.findall(r"<Relationship\b[^>]*>", z.read(rel_path).decode("utf-8")):
        if not (attr(rel, "Type") or "").endswith("/drawing"):
            continue
        target = attr(rel, "Target")
        path = target.lstrip("/") if target.startswith("/") else os.path.normpath(
            os.path.join(os.path.dirname(part), target)).replace("\\", "/")
        if path not in z.namelist():
            continue
        dx = z.read(path).decode("utf-8")
        for anchor in re.findall(r"<xdr:(?:twoCellAnchor|oneCellAnchor)\b.*?</xdr:(?:twoCellAnchor|oneCellAnchor)>", dx, re.S):
            rws = [int(n) for n in re.findall(r"<xdr:row>(\d+)</xdr:row>", anchor)]
            cy = re.search(r'<xdr:ext\b[^>]*\bcy="(\d+)"', anchor)
            extra = math.ceil(int(cy.group(1)) / 190500) if cy and len(rws) == 1 else 0   # 190500 EMU = 1 dòng 15pt
            if rws:
                last = max(last, max(rws) + 1 + extra)
    return last


def append_children(sx, block, child_re, children):
    """Thêm phần tử con vào <block> của styles.xml, trả về (xml mới, chỉ số của phần tử đầu tiên vừa thêm)."""
    m = re.search(r"(<%s\b[^>]*>)(.*?)(</%s>)" % (block, block), sx, re.S)
    if not m:
        raise SystemExit(f"styles.xml không có <{block}>, không thêm được định dạng.")
    first = len(re.findall(child_re, m.group(2)))
    open_tag = m.group(1)
    if attr(open_tag, "count") is not None:
        open_tag = re.sub(r'\bcount="\d+"', 'count="%d"' % (first + len(children)), open_tag)
    return sx[:m.start()] + open_tag + m.group(2) + "".join(children) + m.group(3) + sx[m.end():], first


def esc(s):
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(s).replace("\r\n", "\n").replace("\r", "\n"))
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def cell(ref, value, style=None):
    """Thẻ <c> cho một ô: rỗng, số nguyên, hoặc chuỗi inline; style=None thì không gắn s."""
    s = f' s="{style}"' if style is not None else ""
    if value in ("", None):
        return f'<c r="{ref}"{s}/>'
    if isinstance(value, int):
        return f'<c r="{ref}"{s}><v>{value}</v></c>'
    return f'<c r="{ref}"{s} t="inlineStr"><is><t xml:space="preserve">{esc(value)}</t></is></c>'


def set_cells(xml, values):
    """Ghi {"J14": "Pass", …} vào sheet XML: giữ style (s) của ô cũ, thêm ô / dòng thiếu đúng thứ tự cột / dòng."""
    m = SHEETDATA_RE.search(xml)
    if not m:
        raise SystemExit("Sheet không có <sheetData>.")
    raw = {int(attr(t, "r")): t for t in ROW_RE.findall(m.group(1) or "")}
    by_row = {}
    for ref, val in values.items():
        mm = re.fullmatch(r"([A-Z]+)(\d+)", ref)
        if not mm:
            raise ValueError(f"Ô không hợp lệ: {ref}")
        by_row.setdefault(int(mm.group(2)), {})[ref] = val
    for r, vals in by_row.items():
        tag = raw.get(r, f'<row r="{r}"/>')
        open_tag = re.match(r"<row\b[^>]*?(?=/?>)", tag).group(0)
        open_tag = re.sub(r'\s+spans="[^"]*"', "", open_tag) + ">"
        inner = "" if tag.endswith("/>") and "</row>" not in tag else tag[tag.index(">") + 1:tag.rindex("</row>")]
        cmap = {attr(c, "r"): c for c in CELL_RE.findall(inner)}
        for ref, val in vals.items():
            cmap[ref] = cell(ref, val, attr(cmap.get(ref, ""), "s"))
        order = sorted(cmap, key=lambda ref: col_num(re.sub(r"\d", "", ref)))
        raw[r] = open_tag + "".join(cmap[k] for k in order) + "</row>"
    return xml[:m.start()] + "<sheetData>" + "".join(raw[k] for k in sorted(raw)) + "</sheetData>" + xml[m.end():]


def full_calc_on_load(wbx):
    """Đặt <calcPr fullCalcOnLoad="1"/> để Excel tính lại công thức (cột Q, thống kê) sau khi sửa ô bằng XML."""
    m = re.search(r"<calcPr\b[^>]*?/?>", wbx)
    if m:
        tag = m.group(0)
        if attr(tag, "fullCalcOnLoad") == "1":
            return wbx
        tag = re.sub(r'\s+fullCalcOnLoad="[^"]*"', "", tag)
        tag = re.sub(r"(/?>)$", r' fullCalcOnLoad="1"\1', tag)
        return wbx[:m.start()] + tag + wbx[m.end():]
    # ponytail: chèn sau </definedNames> hoặc </sheets>; workbook có externalReferences mà không definedNames thì sai thứ tự schema (hiếm)
    anchor = "</definedNames>" if "</definedNames>" in wbx else "</sheets>"
    return wbx.replace(anchor, anchor + '<calcPr fullCalcOnLoad="1"/>', 1)


def check_closed(path):
    """Dừng (SystemExit) nếu file đang mở trong Excel (file khoá ~$<tên>) hoặc không ghi được."""
    opened = os.path.exists(os.path.join(os.path.dirname(path), "~$" + os.path.basename(path)))
    try:
        with open(path, "r+b"):
            pass
    except PermissionError:
        opened = True
    if opened:
        raise SystemExit(f"Không ghi được {path}: file đang mở trong Excel. Đóng file rồi chạy lại.")


def save_parts(path, changed):
    """Thay các phần {tên phần: bytes} trong gói; mọi phần khác phải giữ nguyên từng byte; sao lưu <file>.bak trước khi thay."""
    for part, data in changed.items():
        if part.endswith(".xml"):
            ET.fromstring(data)                     # XML phải hợp lệ trước khi ghi
    tmp = path + ".tmp_xml"
    try:
        with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                zout.writestr(item, changed.get(item.filename, None) or zin.read(item.filename))
        with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp) as zchk:
            if zchk.testzip() is not None or zchk.namelist() != zin.namelist():
                raise SystemExit("File tạm bị lỗi, đã giữ nguyên file gốc.")
            for item in zin.infolist():
                if item.filename not in changed and zchk.getinfo(item.filename).CRC != item.CRC:
                    raise SystemExit(f"Phần {item.filename} bị thay đổi ngoài ý muốn, đã giữ nguyên file gốc.")
        shutil.copy2(path, path + ".bak")
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def self_check():
    tmp = tempfile.mkdtemp(prefix="xlsx_xml-")
    path = os.path.join(tmp, "a.xlsx")
    sheet = ('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
             '<row r="2" spans="1:3"><c r="A2" s="4" t="s"><v>0</v></c><c r="C2" s="7"/></row></sheetData></worksheet>')
    files = {
        "xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                           'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                           '<sheets><sheet name="Xem DS" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                                      '<Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        "xl/worksheets/sheet1.xml": sheet,
        "xl/sharedStrings.xml": '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Mã</t></si></sst>',
        "xl/media/image1.png": "ẢNH",
    }
    with zipfile.ZipFile(path, "w") as z:
        for k, v in files.items():
            z.writestr(k, v)
    with zipfile.ZipFile(path) as z:
        part = sheet_part(z, " xem  ds ")
        assert part == "xl/worksheets/sheet1.xml" and sheet_part(z, "Note") is None, part
        xml = z.read(part).decode("utf-8")
        new = set_cells(xml, {"B2": "Pass", "C2": "a<b", "A5": "x"})
        wbx = full_calc_on_load(z.read("xl/workbook.xml").decode("utf-8"))
        rows = read_rows(new, shared_strings(z))
    assert rows == {2: {"A": "Mã", "B": "Pass", "C": "a<b"}, 5: {"A": "x"}}, rows
    assert '<c r="C2" s="7" t="inlineStr">' in new and "spans" not in new and new.index('r="B2"') < new.index('r="C2"'), new
    assert '<calcPr fullCalcOnLoad="1"/>' in wbx and full_calc_on_load(wbx) == wbx
    save_parts(path, {part: new.encode("utf-8"), "xl/workbook.xml": wbx.encode("utf-8")})
    with zipfile.ZipFile(path) as z:
        assert z.read("xl/media/image1.png").decode("utf-8") == "ẢNH"
    assert os.path.exists(path + ".bak")
    open(os.path.join(tmp, "~$a.xlsx"), "w").close()
    try:
        check_closed(path)
        raise AssertionError("phải chặn khi có file khoá ~$")
    except SystemExit as e:
        assert "đang mở" in str(e)
    assert col_letter(24) == "X" and col_letter(28) == "AB" and col_num("AB") == 28
    shutil.rmtree(tmp)
    print("SELF-CHECK OK: xlsx_xml (sửa ô giữ style, thêm dòng, giữ ảnh, .bak, chặn file đang mở)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1:] == ["--self-check"]:
        self_check()
        sys.exit(0)
    print(__doc__)
    sys.exit(2)
