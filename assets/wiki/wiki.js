// wiki.js — khung wiki howls quanh <main> của doc-shell: thanh bên, breadcrumb, mục lục, trang trước/sau, tìm kiếm
// (bỏ dấu tiếng Việt), menu xuất PDF/DOCX, sơ đồ Mermaid; ?print=1[&children=1] là bản in (PDF), xong đặt <html data-ready="1">.
(() => {
  const me = document.currentScript, ROOT = me.dataset.root || '', PAGE = me.dataset.page || '';
  const D = window.HOWL_WIKI || { pages: [] }, pages = D.pages || [], html = document.documentElement, main = document.querySelector('main');
  const vi = (html.lang || D.lang || 'vi').startsWith('vi');
  const T = vi
    ? { home: 'Trang chủ', zoom: 'Phóng to', close: 'Đóng', nav: 'Các trang wiki', menu: 'Các trang', search: 'Tìm kiếm', none: 'Không tìm thấy trang nào', crumbs: 'Vị trí', toggle: 'Mở hoặc đóng', prev: 'Trang trước', next: 'Trang sau', pager: 'Chuyển trang',
        export: 'Xuất', only: 'Chỉ trang này', kids: 'Trang này và các trang con', all: 'Toàn bộ wiki', busy: 'Đang xuất…', fail: 'Xuất không thành công: ', ver: 'Phiên bản ',
        empty: 'Trang này chưa được viết. Phần bên dưới chỉ là khung mẫu.', st: { empty: 'Chưa viết', draft: 'Bản nháp' }, mErr: 'Không vẽ được sơ đồ Mermaid: ' }
    : { home: 'Home', zoom: 'Enlarge', close: 'Close', nav: 'Wiki pages', menu: 'Pages', search: 'Search', none: 'No page found', crumbs: 'Breadcrumb', toggle: 'Expand or collapse', prev: 'Previous', next: 'Next', pager: 'Pages',
        export: 'Export', only: 'This page only', kids: 'This page and its sub-pages', all: 'Whole wiki', busy: 'Exporting…', fail: 'Export failed: ', ver: 'Version ',
        empty: 'This page has not been written yet. What follows is only the template.', st: { empty: 'Not written', draft: 'Draft' }, mErr: 'Mermaid diagram could not be drawn: ' };
  const q = new URLSearchParams(location.search), PRINT = q.get('print') === '1';
  const byId = new Map(pages.map((p) => [p.id, p])), kids = new Map(), cur = byId.get(PAGE);
  pages.forEach((p) => { const k = p.parent || ''; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(p); });
  const desc = (id) => (kids.get(id) || []).flatMap((p) => [p, ...desc(p.id)]);
  const chain = (p) => (p ? [...chain(byId.get(p.parent)), p] : []);
  const open = new Set(chain(cur).map((p) => p.id));
  const label = (p) => (!p.parent && p.section) || p.title; // trang home mang tên phần của manifest
  // trang đang xem; index.html là trang giả {id: ''} lấy từ <main> của chính nó (trước khi gắn khung), con của nó là cả wiki
  const self = cur || (!PAGE && { id: '', title: D.project || T.home, body: ((c) => (c.querySelector('#toc')?.remove(), c.innerHTML))(main.cloneNode(true)) });
  const esc = (s) => s.replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const el = (tag, a = {}, ...c) => {
    const e = document.createElement(tag);
    for (const k in a) if (a[k] !== undefined) k === 'class' ? (e.className = a[k]) : k.startsWith('on') ? e.addEventListener(k.slice(2), a[k]) : e.setAttribute(k, a[k]);
    e.append(...c.filter((x) => x != null && x !== false));
    return e;
  };
  // thân trang trong data.js: đường dẫn tương đối theo .howl/; rewrite=true đổi sang tương đối theo trang hiện tại
  const abs = (u) => (/^([a-z][\w+.-]*:|#|\/)/i.test(u) ? u : ROOT + u);
  const frag = (body, rewrite) => {
    const t = document.createElement('template'); t.innerHTML = '<div>' + body + '</div>';
    const d = t.content.firstChild;
    if (rewrite) d.querySelectorAll('[src],[href]').forEach((n) => ['src', 'href'].forEach((a) => n.hasAttribute(a) && n.setAttribute(a, abs(n.getAttribute(a)))));
    return d;
  };
  const today = new Date().toLocaleDateString(vi ? 'vi-VN' : 'en-CA');
  const stamp = [D.version && T.ver + D.version, today].filter(Boolean).join(' · ');

  // ---------- Mermaid: tự vẽ để bắt lỗi, đổi theme và vẽ lại khi xuất ----------
  let lib, seq = 0;
  const dedent = (s) => { const ls = s.replace(/^\s*\n|\s+$/g, '').split('\n'), n = Math.min(...ls.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length)); return ls.map((l) => l.slice(n)).join('\n'); };
  async function svgOf(src, theme, flat) {
    lib ||= new Promise((res, rej) => { // ghim phiên bản và mã băm; đổi thì đổi cả assets/doc-shell.html
      const s = document.createElement('script');
      s.integrity = 'sha384-EOXBFmc3gx5mb+vn0vPvvGqACToJD24hhacX5Yx+8NUUQrHIle/Qi5Bg9o3zKwW2'; s.crossOrigin = 'anonymous';
      s.onload = () => { window.mermaid.initialize({ startOnLoad: false }); res(window.mermaid); };
      s.onerror = () => rej(new Error('cannot load ' + s.src));
      s.src = 'https://cdn.jsdelivr.net/npm/mermaid@11.17.2/dist/mermaid.min.js'; document.head.append(s);
    });
    const m = await lib, id = 'wk-m' + ++seq, fm = (src.match(/^---\n[\s\S]*?\n---\n/) || [''])[0];
    const cfg = { theme, ...(flat && { htmlLabels: false, flowchart: { htmlLabels: false } }) };
    try { return (await m.render(id, fm + '%%{init: ' + JSON.stringify(cfg) + '}%%\n' + src.slice(fm.length))).svg; }
    finally { document.getElementById('d' + id)?.remove(); }
  }
  async function diagrams() {
    const list = [...main.querySelectorAll('pre.mermaid')];
    list.forEach((p) => { p.dataset.src = dedent(p.textContent); p.setAttribute('data-processed', 'wiki'); }); // doc-shell bỏ qua thẻ đã đánh dấu
    const theme = !PRINT && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default';
    for (const p of list) {
      try {
        p.innerHTML = await svgOf(p.dataset.src, theme);
        const s = p.firstElementChild, vb = s.viewBox && s.viewBox.baseVal;
        if (vb && vb.width) { s.setAttribute('width', vb.width); s.setAttribute('height', vb.height); s.style.maxWidth = ''; if (!PRINT) zoomable(p, s, vb.width); }
      } catch (e) {
        p.textContent = p.dataset.src; p.classList.add('wk-failed');
        p.before(el('div', { class: 'mermaid-error', role: 'note' }, el('strong', {}, T.mErr), el('code', {}, String((e && e.message) || e).split('\n').slice(0, 3).join(' '))));
      }
    }
  }

  // sơ đồ bị thu nhỏ cho vừa khung: nút "Phóng to" mở bản cỡ thật trong <dialog>
  let zoom;
  function zoomable(p, s, w) {
    const b = el('button', { type: 'button', class: 'wk-zoom-btn', hidden: '', onclick: () => {
      if (!zoom) {
        zoom = el('dialog', { class: 'wk-zoom', 'aria-label': T.zoom }, el('form', { method: 'dialog' }, el('button', { class: 'wk-close' }, T.close)), el('div', { class: 'wk-zoom-body' }));
        document.body.append(zoom);
      }
      zoom.lastChild.replaceChildren(s.cloneNode(true)); zoom.showModal();
      zoom.addEventListener('close', () => b.focus(), { once: true });
    } }, T.zoom);
    p.after(b);
    new ResizeObserver(() => { b.hidden = s.getBoundingClientRect().width >= w - 1; }).observe(p);
  }
  // <code> trong dòng: cho phép xuống dòng sau / . _ - @ : = & ? , (thẻ <wbr> không thêm ký tự khi copy)
  const wbr = (root) => root.querySelectorAll('code').forEach((c) => {
    if (c.closest('pre')) return;
    const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT), list = [];
    while (w.nextNode()) if (/[\/._\-@:=&?,][^\s]/.test(w.currentNode.data)) list.push(w.currentNode);
    for (const t of list) t.replaceWith(...t.data.split(/(?<=[\/._\-@:=&?,])(?=\S)/).flatMap((x, i) => (i ? [document.createElement('wbr'), x] : [x])));
  });

  // ---------- Xuất DOCX ----------
  const loaded = {};
  const load = (src) => (loaded[src] ||= new Promise((ok, no) => document.head.append(el('script', { src, onload: ok, onerror: () => no(new Error(src)) }))));
  const img = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('image')); i.src = src; });
  const png = (i, k, w = i.naturalWidth, h = i.naturalHeight) => new Promise((ok, no) => {
    const c = el('canvas', { width: Math.ceil(w * k), height: Math.ceil(h * k) }), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height);
    c.toBlob((b) => (b ? b.arrayBuffer().then((a) => ok(new Uint8Array(a))) : no(new Error('canvas'))), 'image/png');
  });
  async function imageOf(n) {
    if (n.matches('pre.mermaid')) { // vẽ lại từ mã nguồn: theme sáng, nhãn SVG thuần (không foreignObject) để canvas không bị khoá
      const s = new DOMParser().parseFromString(await svgOf(dedent(n.textContent), 'default', true), 'image/svg+xml').documentElement;
      const [, , w = 600, h = 400] = (s.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      s.setAttribute('width', w); s.setAttribute('height', h); s.removeAttribute('style');
      const i = await img('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(s)));
      return { bytes: await png(i, 2, w, h), width: w, height: h, alt: n.closest('figure')?.querySelector('figcaption')?.textContent.trim() || '' };
    }
    const src = (n.getAttribute('src') || '').split(/[?#]/)[0];
    let bytes;
    try { const r = await fetch(abs(src)); if (r.ok) bytes = new Uint8Array(await r.arrayBuffer()); } catch { /* file:// chặn fetch → images.js */ }
    if (!bytes) {
      await load(ROOT + 'wiki/assets/images.js').catch(() => {});
      const all = window.HOWL_WIKI_IMAGES || {}, u = all[src] || all[decodeURI(src)];
      if (!u) return null;
      bytes = Uint8Array.from(atob(u.slice(u.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    }
    const url = URL.createObjectURL(new Blob([bytes])), i = await img(url).finally(() => setTimeout(() => URL.revokeObjectURL(url)));
    if (bytes[0] !== 0x89 && bytes[0] !== 0xff) bytes = await png(i, 1); // svg, webp… → png
    return { bytes, width: i.naturalWidth, height: i.naturalHeight, alt: n.alt || '' };
  }
  async function docx(withKids, summary) {
    const text0 = summary.textContent;
    summary.textContent = T.busy; summary.parentNode.setAttribute('aria-busy', 'true');
    try {
      await load(ROOT + 'wiki/assets/docx.js');
      const list = [self, ...(withKids ? desc(self.id) : [])];
      const blob = await window.HowlDocx.build({ title: D.project || self.title, subtitle: [self.id && self.title, stamp].filter(Boolean).join(' · '), lang: vi ? 'vi' : 'en',
        pages: list.map((p) => ({ title: p.title, element: frag(p.body) })), imageOf, progress: (i, n) => { if (n > 1) summary.textContent = T.busy + ' ' + i + '/' + n; } });
      const a = el('a', { href: URL.createObjectURL(blob), download: [D.project, self.id.replace(/\//g, '-'), withKids && 'all'].filter(Boolean).join('-') + '.docx' });
      document.body.append(a); a.click(); a.remove();
    } catch (e) { alert(T.fail + ((e && e.message) || e)); }
    finally { summary.textContent = text0; summary.parentNode.removeAttribute('aria-busy'); }
  }

  // ---------- Khung wiki ----------
  function tree(id) {
    const list = kids.get(id);
    if (!list) return null;
    const link = (p, text, page) => { const st = page && T.st[p.status];
      return el('a', { href: ROOT + p.path, 'aria-current': page && p.id === PAGE ? 'page' : undefined }, el('span', {}, text), st && el('span', { class: 'wk-dot ' + p.status, role: 'img', 'aria-label': st, title: st })); };
    return el('ul', {}, ...list.map((p) => {
      // home của phần có tên riêng: nhãn phần vẫn trỏ về home, còn home hiện thành mục con đầu tiên
      const split = label(p) !== p.title, on = open.has(p.id), sub = tree(p.id) || (split ? el('ul') : null);
      if (split) sub.prepend(el('li', { class: 'wk-leaf' }, link(p, p.title, true)));
      const a = link(p, label(p), !split);
      if (!sub) return el('li', { class: 'wk-leaf' }, a);
      sub.hidden = !on;
      const b = el('button', { type: 'button', class: 'wk-tog', 'aria-expanded': String(on), 'aria-label': T.toggle + ': ' + label(p),
        onclick: () => { sub.hidden = !sub.hidden; b.setAttribute('aria-expanded', String(!sub.hidden)); } });
      return el('li', {}, el('div', { class: 'wk-row' }, b, a), sub);
    }));
  }

  const fc = new Map();
  const fold = (s) => { let o = ''; for (const c of s) { let f = fc.get(c); if (f === undefined) { f = c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace('đ', 'd'); if (f.length !== c.length) f = c; fc.set(c, f); } o += f; } return o; };
  const text = (h) => { const t = document.createElement('textarea'); t.innerHTML = h.replace(/<pre[^>]*class="[^"]*mermaid[\s\S]*?<\/pre>|<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/?(p|div|h\d|li|t[dhr]|pre|figure|figcaption|blockquote|br|dt|dd)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, ''); return t.value.replace(/\s+/g, ' ').trim(); };
  const mark = (s, f, terms) => { // s và f (đã bỏ dấu) dài bằng nhau nên vị trí khớp dùng chung
    const on = new Uint8Array(s.length);
    for (const t of terms) for (let i = f.indexOf(t); i >= 0; i = f.indexOf(t, i + 1)) on.fill(1, i, i + t.length);
    let o = '';
    for (let i = 0; i < s.length; i++) o += (on[i] && !on[i - 1] ? '<mark>' : '') + esc(s[i]) + (on[i] && !on[i + 1] ? '</mark>' : '');
    return o;
  };
  let idx;
  function find(query) {
    const terms = fold(query).split(/\s+/).filter(Boolean), phrase = terms.join(' ');
    if (!terms.length) return [];
    idx ||= pages.map((p) => { const b = text(p.body); return { p, b, f: fold(b), t: fold(p.title), h: fold((p.body.match(/<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>/gi) || []).map(text).join(' ')) }; });
    return idx.map((x) => {
      let s = 0;
      for (const t of terms) { const v = x.t.includes(t) ? 100 : x.h.includes(t) ? 10 : x.f.includes(t) ? 1 : 0; if (!v) return null; s += v; }
      s += x.t.includes(phrase) ? 1000 : x.h.includes(phrase) ? 500 : x.f.includes(phrase) ? 150 : 0; // cả cụm liền nhau đứng trước các từ rời
      const skip = x.f.startsWith(x.t) ? x.t.length : 0; // bỏ h1 lặp lại tiêu đề ở đầu thân
      let i = -1; for (const t of [phrase, ...terms]) if ((i = x.f.indexOf(t, skip)) >= 0) break;
      let a = Math.max(skip, i - 50); if (a > skip) a = x.b.indexOf(' ', a) + 1 || a; // cắt ở ranh giới từ
      const b = Math.min(x.b.length, a + 170);
      return { p: x.p, s, title: mark(x.p.title, x.t, terms), snip: (a > skip ? '…' : '') + mark(x.b.slice(a, b), x.f.slice(a, b), terms) + (b < x.b.length ? '…' : '') };
    }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 20);
  }
  function searchBox() {
    const input = el('input', { id: 'wk-q', type: 'search', placeholder: T.search + ' ( / )', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'wk-res', 'aria-autocomplete': 'list' });
    const res = el('ul', { id: 'wk-res', class: 'wk-res', role: 'listbox', 'aria-label': T.search });
    const box = el('div', { class: 'wk-search', role: 'search' }, el('label', { for: 'wk-q', class: 'wk-sr' }, T.search), input, res);
    let hits = [], act = -1;
    const show = (on) => { res.hidden = !on; input.setAttribute('aria-expanded', String(on)); };
    const pick = () => {
      [...res.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === act)));
      if (act >= 0) { input.setAttribute('aria-activedescendant', 'wk-r' + act); res.children[act].scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
    };
    input.addEventListener('input', () => {
      hits = find(input.value); act = hits.length ? 0 : -1;
      res.replaceChildren(...(hits.length ? hits.map((h, i) => {
        const sec = chain(h.p)[0], a = el('a', { href: ROOT + h.p.path, tabindex: '-1' });
        a.innerHTML = '<strong>' + h.title + '</strong>' + (sec !== h.p || label(sec) !== sec.title ? '<small>' + esc(label(sec)) + '</small>' : '') + '<span>' + h.snip + '</span>';
        return el('li', { id: 'wk-r' + i, role: 'option' }, a);
      }) : [el('li', { class: 'wk-none', role: 'option', 'aria-disabled': 'true' }, T.none)]));
      show(!!input.value.trim()); pick();
    });
    input.addEventListener('keydown', (e) => {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length) { e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; pick(); }
      else if (e.key === 'Enter' && hits[act]) { e.preventDefault(); location.href = ROOT + hits[act].p.path; }
      else if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; hits = []; show(false); }
    });
    input.addEventListener('focus', () => show(!!input.value.trim()));
    document.addEventListener('click', (e) => { if (!box.contains(e.target)) show(false); });
    show(false);
    return box;
  }

  function chrome() {
    document.body.classList.add('wk');
    const small = matchMedia('(max-width: 899px)');
    const burger = el('button', { type: 'button', class: 'wk-burger', 'aria-controls': 'wk-side', 'aria-expanded': 'false', onclick: () => menu(!document.body.classList.contains('wk-open')) }, T.menu);
    const menu = (on) => { document.body.classList.toggle('wk-open', on); burger.setAttribute('aria-expanded', String(on)); if (on) side.querySelector('input').focus(); };
    const side = el('aside', { id: 'wk-side', class: 'wk-side' },
      el('a', { class: 'wk-home', href: ROOT + 'index.html' }, D.project || T.home), searchBox(), el('nav', { class: 'wk-nav', 'aria-label': T.nav }, tree('')));
    document.body.prepend(side, el('div', { class: 'wk-shade', onclick: () => menu(false) }));
    document.addEventListener('keydown', (e) => {
      const a = document.activeElement;
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !(a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable))) {
        e.preventDefault(); if (small.matches) menu(true); else side.querySelector('input').focus();
      } else if (e.key === 'Escape' && document.body.classList.contains('wk-open')) { menu(false); burger.focus(); }
    });

    // index.html (PAGE rỗng): h1 đã là tên dự án, không cần breadcrumb
    const crumbs = el('nav', { class: 'wk-crumbs', 'aria-label': T.crumbs }, PAGE && el('ol', {},
      el('li', {}, el('a', { href: ROOT + 'index.html' }, D.project || T.home)),
      ...chain(cur).flatMap((p) => {
        const here = (t) => el('li', {}, el('span', { 'aria-current': 'page' }, t)), go = (t) => el('li', {}, el('a', { href: ROOT + p.path }, t));
        if (p !== cur) return [go(label(p))];
        return label(p) !== p.title ? [go(label(p)), here(p.title)] : [here(p.title)]; // home: tên phần › tiêu đề trang
      })));
    let exp = null;
    if (self) {
      const has = desc(self.id).length > 0, summary = el('summary', {}, T.export), here = location.href.split(/[?#]/)[0];
      const item = (fmt, all) => el('button', { type: 'button', onclick: () => { exp.open = false; fmt === 'PDF' ? window.open(here + '?print=1' + (all ? '&children=1' : '') + '&autoprint=1') : docx(all, summary); } }, all ? (self.id ? T.kids : T.all) : T.only);
      exp = el('details', { class: 'wk-exp' }, summary, el('div', { class: 'wk-pop' },
        ...['PDF', 'DOCX'].map((f) => el('div', { role: 'group', 'aria-label': f }, el('div', { class: 'wk-h', 'aria-hidden': 'true' }, f), item(f, false), has && item(f, true)))));
      document.addEventListener('click', (e) => { if (!exp.contains(e.target)) exp.open = false; });
      exp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { exp.open = false; summary.focus(); } });
    }
    const bar = el('div', { class: 'wk-bar' }, burger, crumbs, exp);
    main.prepend(bar);
    if (cur && cur.status === 'empty') bar.after(el('div', { class: 'warn wk-banner', role: 'note' }, T.empty));
    const i = cur ? pages.indexOf(cur) : -1, prev = pages[i - 1], next = pages[i + 1];
    const link = (p, cls, label) => p && el('a', { class: cls, href: ROOT + p.path, rel: cls }, el('small', {}, label), p.title);
    if (prev || next) main.append(el('nav', { class: 'wk-pager', 'aria-label': T.pager }, link(prev, 'prev', '‹ ' + T.prev), link(next, 'next', T.next + ' ›')));
  }

  if (PRINT) {
    html.classList.add('wk-print');
    main.prepend(el('p', { class: 'wk-cover' }, [D.project, stamp].filter(Boolean).join(' · ')));
    if (self && q.get('children') === '1') for (const p of desc(self.id)) main.append(el('section', { class: 'wk-sheet' }, ...frag(p.body, true).childNodes));
    wbr(main);
    // bảng rộng hơn khổ giấy: chia đều cột và ngắt chữ, tránh Chrome thu nhỏ cả bản in
    main.querySelectorAll('table').forEach((t) => t.scrollWidth > main.clientWidth && t.classList.add('wk-fit'));
  } else { wbr(main); chrome(); }
  diagrams()
    .then(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))))
    .then(() => { html.dataset.ready = '1'; if (PRINT && q.has('autoprint')) setTimeout(print, 100); });
})();
