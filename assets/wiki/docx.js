// docx.js — xuất DOCX cho wiki howls: tự sinh OOXML (document, styles, numbering, media, rels) và gói ZIP stored + CRC32, không thư viện.
// window.HowlDocx.build({title, subtitle, lang, pages: [{title, element}], imageOf, progress}) → Promise<Blob>; progress(i, n) sau mỗi trang (tuỳ chọn)
// element: nút DOM tách rời chứa thân trang; imageOf(node) → Promise<{bytes, width, height, alt} | null> cho <img> và <pre class="mermaid">.
(() => {
  const TW = 9638, MAXW = TW / 15, MAXH = 630; // vùng chữ A4 lề 2 cm (twip); 1 px = 15 twip; ảnh tối đa (px)
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const BLOCK = new Set('ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DETAILS DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE UL'.split(' '));
  const SKIP = new Set('SCRIPT STYLE BUTTON INPUT SELECT TEXTAREA SVG CANVAS TEMPLATE NOSCRIPT'.split(' '));
  const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const enc = new TextEncoder();

  // CRC32 + ZIP stored (không nén), ngày cố định để cùng nội dung ra cùng byte
  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc32 = (d) => { let c = -1; for (const b of d) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  function zip(files) {
    const out = [], cd = []; let off = 0;
    for (const [name, data] of files) {
      const n = enc.encode(name), d = typeof data === 'string' ? enc.encode(data) : data, crc = crc32(d);
      const h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
      [[0, 0x04034b50, 4], [4, 20, 2], [12, 33, 2], [14, crc, 4], [18, d.length, 4], [22, d.length, 4], [26, n.length, 2]].forEach(([o, v, s]) => s === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [14, 33, 2], [16, crc, 4], [20, d.length, 4], [24, d.length, 4], [28, n.length, 2], [42, off, 4]].forEach(([o, v, s]) => s === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
      out.push(h, n, d); cd.push(c, n); off += 30 + n.length + d.length;
    }
    const size = cd.reduce((s, p) => s + p.byteLength, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
    return new Blob([...out, ...cd, e], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  const T = { vi: { img: 'Không nhúng được ảnh', fig: 'Không vẽ được sơ đồ, giữ mã nguồn' }, en: { img: 'Image could not be embedded', fig: 'Diagram could not be drawn; source kept' } };

  async function build({ title, subtitle, lang = 'vi', pages, imageOf, progress }) {
    const L = T[lang] || T.en, rels = [], media = [], nums = [];
    let breakNext = false, pics = 0;
    const rel = (type, target, ext) => { const id = 'rId' + (rels.length + 10); rels.push('<Relationship Id="' + id + '" Type="' + REL + type + '" Target="' + esc(target) + '"' + (ext ? ' TargetMode="External"' : '') + '/>'); return id; };

    // đoạn văn; thứ tự phần tử trong pPr theo schema
    const para = (runs, p = {}) => {
      let pr = (p.style ? '<w:pStyle w:val="' + p.style + '"/>' : '') + (p.keepNext ? '<w:keepNext/>' : '');
      if (breakNext) { pr += '<w:pageBreakBefore/>'; breakNext = false; }
      if (p.num) { // đoạn đầu của mục danh sách mang số/bullet, đoạn sau chỉ thụt lề
        const ind = p.num.used ? '<w:ind w:left="' + (p.num.lvl + 1) * 425 + '"/>' : '';
        if (!p.num.used) { pr += '<w:numPr><w:ilvl w:val="' + p.num.lvl + '"/><w:numId w:val="' + p.num.id + '"/></w:numPr>'; p.num.used = true; }
        pr += '<w:spacing w:after="60"/>' + ind;
      }
      if (p.jc) pr += '<w:jc w:val="' + p.jc + '"/>';
      return '<w:p>' + (pr ? '<w:pPr>' + pr + '</w:pPr>' : '') + runs + '</w:p>';
    };
    const rpr = (f) => { const s = (f.code ? '<w:rStyle w:val="CodeChar"/>' : f.link ? '<w:rStyle w:val="Hyperlink"/>' : '') + (f.b ? '<w:b/>' : '') + (f.i ? '<w:i/>' : '') + (f.s ? '<w:strike/>' : '') + (f.sup ? '<w:vertAlign w:val="superscript"/>' : f.sub ? '<w:vertAlign w:val="subscript"/>' : ''); return s ? '<w:rPr>' + s + '</w:rPr>' : ''; };
    const run = (t, f = {}) => '<w:r>' + rpr(f) + t.split('\n').map((l) => '<w:t xml:space="preserve">' + esc(l) + '</w:t>').join('<w:br/>') + '</w:r>';

    // items của một đoạn: {t, f} chữ hoặc {x} XML sẵn; gộp khoảng trắng như HTML rồi ghép run
    const ser = (items) => {
      let xml = '', sp = true, text = false;
      const last = items.findLastIndex((it) => it.t !== undefined && it.t.trim());
      items.forEach((it, i) => {
        if (it.x !== undefined) { xml += it.x; if (it.br) sp = true; else if (it.pic) text = true; return; }
        let t = it.t; if (sp) t = t.replace(/^ +/, ''); if (i === last) t = t.replace(/ +$/, ''); if (i > last) t = t.trim();
        if (!t) return; xml += run(t, it.f); sp = t.endsWith(' '); text = true;
      });
      return text ? xml : '';
    };

    async function drawing(node) {
      let im = null; try { im = await imageOf(node); } catch { /* ảnh lỗi → dòng chú thích */ }
      const type = im && (im.bytes[0] === 0x89 ? 'png' : im.bytes[0] === 0xff ? 'jpeg' : im.bytes[0] === 0x47 ? 'gif' : '');
      if (!type) return null;
      const k = Math.min(1, MAXW / im.width, MAXH / im.height), cx = Math.round(im.width * k * 9525), cy = Math.round(im.height * k * 9525);
      const n = ++pics, name = 'image' + n + '.' + type, id = rel('image', 'media/' + name);
      media.push(['word/media/' + name, im.bytes]);
      return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + n + '" name="' + name + '" descr="' + esc(im.alt || '') + '"/>' +
        '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
        '<pic:nvPicPr><pic:cNvPr id="' + n + '" name="' + name + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
    }

    async function inl(n, f, items) {
      if (n.nodeType === 3) { items.push({ t: n.data.replace(/\s+/g, ' '), f }); return; }
      if (n.nodeType !== 1 || SKIP.has(n.tagName.toUpperCase())) return;
      const tag = n.tagName, g = { ...f };
      if (tag === 'BR') { items.push({ x: '<w:r><w:br/></w:r>', br: 1 }); return; }
      if (tag === 'IMG') { const d = await drawing(n); items.push(d ? { x: d, pic: 1 } : { t: ' [' + L.img + ': ' + (n.alt || n.getAttribute('src') || '') + '] ', f: { i: 1 } }); return; }
      if (/^(STRONG|B|TH)$/.test(tag)) g.b = 1;
      if (/^(EM|I|CITE)$/.test(tag)) g.i = 1;
      if (/^(S|DEL|STRIKE)$/.test(tag)) g.s = 1;
      if (/^(CODE|KBD|SAMP|TT)$/.test(tag)) g.code = 1;
      if (tag === 'SUP') g.sup = 1; if (tag === 'SUB') g.sub = 1;
      if (n.classList.contains('badge')) g.b = 1;
      const href = tag === 'A' && n.getAttribute('href') || '';
      if (/^(https?:|mailto:)/i.test(href)) { g.link = 1; items.push({ x: '<w:hyperlink r:id="' + rel('hyperlink', href, 1) + '">' }); }
      for (const c of n.childNodes) await inl(c, g, items);
      if (g.link && !f.link) items.push({ x: '</w:hyperlink>' });
    }

    // khối: chữ rời gom thành đoạn, phần tử khối xử lý theo thẻ
    async function blocks(node, ctx) {
      let xml = '', items = [];
      const flush = () => { const r = ser(items); items = []; if (r) xml += para(r, ctx.p); };
      for (const c of node.childNodes) {
        if (c.nodeType === 1 && BLOCK.has(c.tagName)) { flush(); xml += await block(c, ctx); } else await inl(c, ctx.f || {}, items);
      }
      flush();
      return xml;
    }

    async function block(n, ctx) {
      const tag = n.tagName, cls = n.classList;
      if (/^H[1-6]$/.test(tag)) { const items = []; await inl(n, {}, items); const r = ser(items); return r ? para(r, { style: 'Heading' + Math.min(+tag[1], 4) }) : ''; }
      if (tag === 'UL' || tag === 'OL') return list(n, ctx);
      if (tag === 'TABLE') return table(n);
      if (tag === 'PRE') {
        if (cls.contains('mermaid')) {
          const d = await drawing(n);
          if (d) return para(d, { jc: 'center', keepNext: ctx.fig });
          return code(n.textContent) + para(run(L.fig, { i: 1 }), { style: 'Caption' });
        }
        return code(n.textContent);
      }
      if (tag === 'FIGURE') return blocks(n, { ...ctx, fig: 1, p: { jc: 'center', keepNext: 1 } });
      if (tag === 'FIGCAPTION') return blocks(n, { ...ctx, p: { style: 'Caption' } });
      if (tag === 'HR' || (tag === 'NAV' && n.id === 'toc')) return '';
      if (cls.contains('note') || cls.contains('warn') || tag === 'BLOCKQUOTE') return blocks(n, { ...ctx, p: { style: cls.contains('warn') ? 'Warn' : 'Note' } });
      if (tag === 'DT') return blocks(n, { ...ctx, f: { b: 1 } });
      return blocks(n, ctx);
    }

    const code = (t) => para(run(t.replace(/^\n/, '').replace(/\s+$/, '').replace(/\t/g, '    ')), { style: 'Code' });

    async function list(n, ctx) {
      const lvl = Math.min(ctx.lvl || 0, 8), ol = n.tagName === 'OL', id = nums.length + 1;
      nums.push({ a: ol ? 1 : 0, lvl, start: ol ? +(n.getAttribute('start') || 1) : 0 });
      let xml = '';
      for (const li of n.children) if (li.tagName === 'LI') xml += await blocks(li, { ...ctx, lvl: lvl + 1, p: { style: ctx.p && ctx.p.style, num: { id, lvl } } });
      return xml;
    }

    async function table(t) {
      const rows = [...t.rows], width = Math.max(...rows.map((r) => [...r.cells].reduce((s, c) => s + c.colSpan, 0)), 1);
      // bề rộng cột: đủ cho từ dài nhất (tối đa 20 ký tự), phần dư chia theo độ dài chữ của cột
      const len = Array(width).fill(1), word = Array(width).fill(1), sum = (a) => a.reduce((s, x) => s + x, 0);
      rows.forEach((r) => { let i = 0; for (const c of r.cells) { const t = c.textContent.trim(); if (c.colSpan === 1) { len[i] = Math.max(len[i], Math.min(t.length, 60)); word[i] = Math.max(word[i], ...t.split(/\s+/).map((w) => Math.min(w.length, 20))); } i += c.colSpan; } });
      const need = word.map((w) => w * 110 + 230), rest = TW - sum(need);
      const cols = need.map((n, i) => Math.floor(rest < 0 ? (n * TW) / sum(need) : n + (rest * len[i]) / sum(len)));
      let xml = '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="' + TW + '" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>' + cols.map((w) => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>';
      let head = true;
      for (const r of rows) {
        head = head && (r.parentNode.tagName === 'THEAD' || [...r.cells].every((c) => c.tagName === 'TH'));
        xml += '<w:tr><w:trPr><w:cantSplit/>' + (head ? '<w:tblHeader/>' : '') + '</w:trPr>';
        let i = 0;
        for (const c of r.cells) {
          const span = Math.min(c.colSpan, width - i), w = cols.slice(i, i + span).reduce((s, x) => s + x, 0), th = c.tagName === 'TH';
          i += span;
          xml += '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/>' + (span > 1 ? '<w:gridSpan w:val="' + span + '"/>' : '') + (th ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F4F7"/>' : '') + '</w:tcPr>' +
            ((await blocks(c, { p: { style: 'TableText' }, f: th ? { b: 1 } : {} })) || '<w:p><w:pPr><w:pStyle w:val="TableText"/></w:pPr></w:p>') + '</w:tc>';
        }
        for (; i < width; i++) xml += '<w:tc><w:tcPr><w:tcW w:w="' + cols[i] + '" w:type="dxa"/></w:tcPr><w:p/></w:tc>';
        xml += '</w:tr>';
      }
      // ponytail: rowspan chưa gộp ô (vMerge); thêm khi trang wiki thật dùng rowspan
      return xml + '</w:tbl><w:p><w:pPr><w:spacing w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';
    }

    let body = para(run(title), { style: 'Title' }) + (subtitle ? para(run(subtitle), { style: 'Subtitle' }) : '');
    for (const [i, pg] of pages.entries()) {
      if (i) breakNext = true;
      if (!pg.element.querySelector('h1')) body += para(run(pg.title), { style: 'Heading1' });
      body += await blocks(pg.element, {});
      if (progress) progress(i + 1, pages.length);
    }
    body += '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>';

    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const langTag = lang === 'vi' ? 'vi-VN' : 'en-US';
    const st = (id, name, ppr, rpr2, extra = '') => '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>' + extra + '<w:qFormat/>' + (ppr ? '<w:pPr>' + ppr + '</w:pPr>' : '') + (rpr2 ? '<w:rPr>' + rpr2 + '</w:rPr>' : '') + '</w:style>';
    const hd = (n, sz, before) => st('Heading' + n, 'heading ' + n, '<w:keepNext/><w:keepLines/><w:spacing w:before="' + before + '" w:after="120"/><w:outlineLvl w:val="' + (n - 1) + '"/>', '<w:b/><w:color w:val="1F2328"/><w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/>', '<w:uiPriority w:val="9"/>');
    const box = (color, fill) => '<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="' + color + '"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/><w:spacing w:after="0"/><w:ind w:left="170" w:right="113"/>';
    const mono = '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>';
    const styles = head + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="' + langTag + '"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      st('Title', 'Title', '<w:spacing w:after="60"/>', '<w:b/><w:sz w:val="44"/><w:szCs w:val="44"/>') +
      st('Subtitle', 'Subtitle', '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="6" w:color="D1D9E0"/></w:pBdr><w:spacing w:after="360"/>', '<w:color w:val="59636E"/>') +
      hd(1, 36, 240) + hd(2, 28, 300) + hd(3, 24, 240) + hd(4, 22, 200) +
      st('Caption', 'caption', '<w:spacing w:before="60" w:after="240"/><w:jc w:val="center"/>', '<w:i/><w:color w:val="59636E"/><w:sz w:val="19"/><w:szCs w:val="19"/>') +
      st('Code', 'Code', '<w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="D1D9E0"/><w:left w:val="single" w:sz="4" w:space="4" w:color="D1D9E0"/><w:bottom w:val="single" w:sz="4" w:space="4" w:color="D1D9E0"/><w:right w:val="single" w:sz="4" w:space="4" w:color="D1D9E0"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/><w:spacing w:before="60" w:after="180" w:line="240" w:lineRule="auto"/><w:ind w:left="113" w:right="113"/>', mono + '<w:sz w:val="18"/><w:szCs w:val="18"/>') +
      st('Note', 'Note', box('0969DA', 'DDF4FF'), '') + st('Warn', 'Warning', box('9A6700', 'FFF8C5'), '') +
      st('TableText', 'Table Text', '<w:spacing w:after="40" w:line="252" w:lineRule="auto"/>', '<w:sz w:val="19"/><w:szCs w:val="19"/>') +
      '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0969DA"/><w:u w:val="single"/></w:rPr></w:style>' +
      '<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr>' + mono + '<w:sz w:val="20"/><w:szCs w:val="20"/><w:shd w:val="clear" w:color="auto" w:fill="F0F2F4"/></w:rPr></w:style>' +
      '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => '<w:' + s + ' w:val="single" w:sz="4" w:space="0" w:color="BFC5CC"/>').join('') + '</w:tblBorders><w:tblCellMar><w:top w:w="57" w:type="dxa"/><w:left w:w="85" w:type="dxa"/><w:bottom w:w="57" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>';

    const BUL = ['•', '◦', '▪'], FMT = [['decimal', '%#.'], ['lowerLetter', '%#.'], ['lowerRoman', '%#.']];
    const lvls = (ol) => Array.from({ length: 9 }, (_, i) => '<w:lvl w:ilvl="' + i + '"><w:start w:val="1"/><w:numFmt w:val="' + (ol ? FMT[i % 3][0] : 'bullet') + '"/><w:lvlText w:val="' + (ol ? FMT[i % 3][1].replace('#', i + 1) : BUL[i % 3]) + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (i + 1) * 425 + '" w:hanging="283"/></w:pPr></w:lvl>').join('');
    const numbering = head + '<w:numbering ' + NS + '>' + [0, 1].map((a) => '<w:abstractNum w:abstractNumId="' + a + '"><w:multiLevelType w:val="multilevel"/>' + lvls(a) + '</w:abstractNum>').join('') +
      nums.map((n, i) => '<w:num w:numId="' + (i + 1) + '"><w:abstractNumId w:val="' + n.a + '"/>' + (n.a ? '<w:lvlOverride w:ilvl="' + n.lvl + '"><w:startOverride w:val="' + n.start + '"/></w:lvlOverride>' : '') + '</w:num>').join('') + '</w:numbering>';

    const document_ = head + '<w:document ' + NS + '><w:body>' + body + '</w:body></w:document>';
    const docRels = head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + 'styles" Target="styles.xml"/><Relationship Id="rId2" Type="' + REL + 'numbering" Target="numbering.xml"/>' + rels.join('') + '</Relationships>';
    const types = head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
    const rootRels = head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + 'officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>';
    const core = head + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + esc(title) + '</dc:title><dc:language>' + langTag + '</dc:language></cp:coreProperties>';
    return zip([['[Content_Types].xml', types], ['_rels/.rels', rootRels], ['docProps/core.xml', core], ['word/document.xml', document_], ['word/styles.xml', styles], ['word/numbering.xml', numbering], ['word/_rels/document.xml.rels', docRels], ...media]);
  }

  window.HowlDocx = { build };
})();
