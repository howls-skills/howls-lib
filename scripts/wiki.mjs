#!/usr/bin/env node
// wiki.mjs — wiki tài liệu dự án trong .howl/: dựng trang, đóng dấu nguồn, cổng kiểm tra, pre-commit hook.
//   wiki.mjs init --templates <dir> [--project NAME] [--lang vi] [--apply]
//       chép <dir>/wiki.json, tạo trang còn thiếu từ <dir>/<section>/<page>.html ({{PROJECT}}, {{DATE}}); không ghi đè
//   wiki.mjs build
//       sinh index.html, wiki/assets/data.js, trang nhóm, trang từ Markdown; chèn khối script vào mọi trang; chỉ ghi file đổi byte
//   wiki.mjs stamp <page.html>... [--status ok|draft]
//       ghi howl:sources (file trích trong <code>), howl:status, howl:updated; từ chối trang còn class="todo"
//       không có --status: draft khi <main> còn khối class "missing" (Chưa có thông tin), còn lại ok
//   wiki.mjs check [--staged | --base <sha>]
//       luật changelog, stale, pages, secrets, unstaged (--staged); dòng todo: / warn: chỉ để biết
//   wiki.mjs hook [--apply]      cài lời gọi "check --staged" vào .git/hooks/pre-commit (giữa # howl:wiki … # /howl:wiki)
//   wiki.mjs --self-check
// Gốc = git toplevel của cwd, không có thì thư mục cha gần nhất chứa .howl/.
// Thoát 0 xong · 1 có lỗi / bị từ chối · 2 sai tham số.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, realpathSync, readdirSync, statSync, lstatSync, symlinkSync, chmodSync, renameSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, relative, posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wrap, fill, getMeta, setMeta } from './html-doc.mjs';
import { Marked } from '../assets/vendor/marked.esm.js';

const LIB = fileURLToPath(new URL('..', import.meta.url));
const IMAGES = 'wiki/assets/images.js';
const BLOCK_RE = /<!-- howl:wiki -->[\s\S]*?<!-- \/howl:wiki -->\n?/;
const HOOK_RE = /# howl:wiki\n[\s\S]*?# \/howl:wiki\n?/;
const TODO_RE = /class\s*=\s*["'][^"']*\btodo\b/i;
// còn chữ gợi ý của template: class="todo" ở bất kỳ đâu, hoặc chữ mẫu ‹…› còn trong <main>
const hasTodo = (html) => TODO_RE.test(html) || mainOf(html).includes('‹');
const SECRET_KEY = /password|passwd|pwd|secret|token|api_key|private_key|credential/i;
const SHAPES = [['GitHub token', /\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]{16,}/], ['GitLab token', /\bglpat-[A-Za-z0-9_-]{16,}/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{8,}/], ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/], ['API key (sk-)', /\bsk-[A-Za-z0-9_-]{16,}/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/]];
const SKIP = new Set(['node_modules', '.git', 'target', 'dist', 'build', 'vendor', '.venv', 'venv', '.wt', '.next', '.cache']);
const LABELS = { vi: { title: 'Tiêu đề', status: 'Trạng thái', updated: 'Cập nhật', pages: 'trang', sections: 'Các phần', empty: 'Trang còn trống', latest: 'Phiên bản mới nhất', full: 'Xem toàn bộ changelog' },
  en: { title: 'Title', status: 'Status', updated: 'Updated', pages: 'pages', sections: 'Sections', empty: 'Pages not written yet', latest: 'Latest version', full: 'Full changelog' } };
const KIND = { graph: 'flowchart', stateDiagram: 'stateDiagram-v2' };
const blank = (status) => !status || status === 'empty'; // howl:status rỗng hoặc "empty" = trang chưa viết
const B = '/0/1/2/3/4/5/6/7/8/9/'; // gốc giả để posix.relative không dính cwd

class Usage extends Error {}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const read = (f) => readFileSync(f, 'utf8');
const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };
const isDir = (f) => { try { return statSync(f).isDirectory(); } catch { return false; } };
const same = (f, v) => { try { return readFileSync(f).equals(Buffer.from(v)); } catch { return false; } };
const today = () => new Date().toLocaleDateString('sv-SE');
// = git hash-object khi không có filter (autocrlf); ponytail: repo dùng autocrlf có thể báo stale giả ở --staged
const blob = (buf) => createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex');
const git = (root, ...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
const gitZ = (root, ...a) => git(root, ...a).split('\0').filter(Boolean);
const gitTry = (root, ...a) => { try { return git(root, ...a); } catch { return null; } };
// rel: đoạn đầu có ":" hoặc "&" (entity) thì thêm ./ để trình duyệt không đọc thành scheme (x/../javascript:…)
const rel = (fromDir, to) => { const r = posix.relative(B + fromDir, B + to) || './'; return /^[^/]*[:&]/.test(r) ? './' + r : r; };
const textOf = (h) => unesc(h.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const h1Of = (html) => { const m = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i); return m ? textOf(m[1]) : ''; };
const mainOf = (html) => ((html.match(/<main\b[^>]*>([\s\S]*)<\/main>/i) || html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i) || [, html])[1])
  .replace(BLOCK_RE, '').replace(/<script\b[\s\S]*?<\/script>\s*/gi, '').trim();
const kindOf = (src) => { const k = (unesc(src).replace(/^\s*---[\s\S]*?---/, '').replace(/^\s*%%.*$/gm, '').trim().match(/^[\w-]+/) || [''])[0]; return KIND[k] || k; };
// real(p): đường dẫn thật sau khi theo symlink, kể cả khi phần đuôi chưa tồn tại; symlink gãy thì ném lỗi
const real = (p) => { if (lstatSync(p, { throwIfNoEntry: false })) return realpathSync(p); const d = dirname(p); return d === p ? p : join(real(d), basename(p)); };
const inside = (base, p) => { try { return (real(p) + sep).startsWith(real(base) + sep); } catch { return false; } };

// manifest(text, root) → wiki.json đã kiểm: id là tên file, from và glob không trỏ ra ngoài dự án
function manifest(text, root) {
  const man = JSON.parse(text);
  const id = (v) => { if (!/^[A-Za-z0-9][\w-]*$/.test(v)) throw new Usage('wiki.json: bad id ' + JSON.stringify(v) + ' (letters, digits, - and _ only)'); };
  for (const s of man.sections || []) {
    id(s.id);
    for (const p of s.pages || []) { id(p.id); if (p.from && !inside(root, join(root, p.from))) throw new Usage('wiki.json: "from" points outside the project: ' + p.from); }
    for (const g of s.collect || []) { id(g.id); for (const x of [].concat(g.glob)) if (/^\/|(^|\/)\.\.(\/|$)/.test(x)) throw new Usage('wiki.json: glob points outside .howl/: ' + x); }
  }
  return man;
}

// safeUrl(u): chỉ http(s), mailto, tel và đường dẫn tương đối; phần trước / ? # còn ":" hoặc "&" (entity) thì coi là scheme lạ
const safeUrl = (u) => { const s = String(u).replace(/[\x00-\x20\x7f-\x9f]/g, ''); return /^(https?|mailto|tel):/i.test(s) || !/[:&]/.test(s.split(/[/?#]/)[0]); };
const md = new Marked({ gfm: true, renderer: { // HTML thô trong Markdown bị escape; khối mermaid thành <pre class="mermaid">; link lạ chỉ còn chữ
  html: ({ text }) => esc(text),
  link(t) { return safeUrl(t.href) ? false : this.parser.parseInline(t.tokens); },
  image: (t) => (safeUrl(t.href) ? false : esc(t.text)),
  text(t) { if (!t.tokens) t.escaped = false; return false; }, // marked coi chữ trong <code>, <pre>, <kbd> thô là đã escape
  code: (t) => (t.lang === 'mermaid' ? '<pre class="mermaid">' + esc(t.text) + '</pre>\n' : false) } });

// walk(dir, depth) → đường dẫn file tương đối (kể cả symlink tới file), bỏ qua thư mục nặng (node_modules, .git…)
function walk(dir, depth = 9, pre = '', pick = isFile) {
  let ents; try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return ents.flatMap((e) => (e.isDirectory() ? (depth && !SKIP.has(e.name) ? walk(join(dir, e.name), depth - 1, pre + e.name + '/', pick) : [])
    : e.isFile() || pick(join(dir, e.name)) ? [pre + e.name] : []));
}

// mdHtml(text) → HTML chỉ gồm thẻ và thuộc tính marked sinh ra; mọi dấu < khác thành chữ (lớp chặn cuối, không phụ thuộc marked)
const MD_TAG = /<\/?(?:a|blockquote|br|code|del|em|h[1-6]|hr|img|input|li|ol|p|pre|strong|table|tbody|td|th|thead|tr|ul)(?:\s+(?:align|alt|checked|class|disabled|href|src|start|title|type)="[^"]*")*\s*\/?>|</g;
const mdHtml = (text) => md.parse(text).replace(MD_TAG, (m) => (m === '<' ? '&lt;' : m));

// relink(html, from, to, map) — src/href tương đối viết từ thư mục from đổi sang thư mục to (tính từ .howl/); map: .md → trang sinh
function relink(html, from, to, map = {}) {
  // chỉ xét thẻ thật; từng thuộc tính được đọc trọn, nên chữ giống src='…' trong văn bản hay trong title không bị sửa
  return html.replace(/<[a-z](?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, (tag) => tag.replace(/([^\s"'=<>/]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)')/g, (all, name, eq, v1, v2) => {
    const a = name + eq, q = v1 === undefined ? "'" : '"', url = v1 ?? v2;
    if (!/^(src|href)$/i.test(name) || !url || /^(#|\/|[a-z][\w+.-]*:)/i.test(url)) return all;
    const i = url.search(/[?#]/), p = i < 0 ? url : url.slice(0, i);
    if (!p) return all;
    const t = posix.normalize(posix.join(from, p));
    return a + q + rel(to, map[t] || t) + (i < 0 ? '' : url.slice(i)) + q;
  }));
}

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { fm: {}, body: text };
  const fm = {};
  for (const l of m[1].split(/\r?\n/)) { const k = l.match(/^([\w-]+):\s*(.*?)\s*$/); if (k) fm[k[1]] = k[2].replace(/^(["'])(.*)\1$/, '$2'); }
  return { fm, body: text.slice(m[0].length) };
}

// withBlock(html, path, id) — chèn / làm mới khối howl:wiki trước </body>; ROOT theo độ sâu của path (tính từ .howl/)
function withBlock(html, path, id) {
  const r = '../'.repeat(path.split('/').length - 1), t = html.replace(BLOCK_RE, ''), i = t.toLowerCase().lastIndexOf('</body>');
  if (i < 0) return t;
  return t.slice(0, i) + '<!-- howl:wiki -->\n<link rel="stylesheet" href="' + r + 'wiki/assets/wiki.css">\n<script src="' + r + 'wiki/assets/data.js"></script>\n'
    + '<script src="' + r + 'wiki/assets/wiki.js" data-root="' + r + '" data-page="' + esc(id) + '"></script>\n<!-- /howl:wiki -->\n' + t.slice(i);
}

// glob(H, pattern) — '*' chỉ trong một đoạn đường dẫn; lấy .html và .md (cùng tên: .html thắng)
function glob(H, pattern) {
  const segs = pattern.split('/');
  let paths = [''];
  segs.forEach((seg, i) => {
    const re = new RegExp('^' + seg.replace(/[.+?^$(){}|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$'), last = i === segs.length - 1;
    paths = paths.flatMap((d) => { let n; try { n = readdirSync(join(H, d)); } catch { return []; }
      return n.filter((x) => re.test(x)).map((x) => posix.join(d, x)).filter((p) => (last ? /\.(html|md)$/.test(p) && isFile(join(H, p)) : isDir(join(H, p)))); });
  });
  const html = new Set(paths.filter((p) => p.endsWith('.html')).map((p) => p.slice(0, -5)));
  return paths.filter((p) => !/(^|\/)(orca|herdr|\.wt|bin)\/|^wiki\/|brief|ledger|(^|\/)\.env/i.test(p) && !(p.endsWith('.md') && html.has(p.slice(0, -3))));
}

// plan(root) → mọi thứ build sẽ ghi (out), file sinh mồ côi (remove), trang cho data.js (recs) và dữ liệu cho check
function plan(root) {
  const H = join(root, '.howl'), mf = join(H, 'wiki/wiki.json');
  if (!isFile(mf)) throw new Usage('no .howl/wiki/wiki.json — run: wiki.mjs init --templates <dir> --apply');
  const man = manifest(read(mf), root), lang = man.lang || 'vi', L = LABELS[lang] || LABELS.en;
  const out = new Map(), recs = [], inputs = new Set(['.howl/wiki/wiki.json']), missing = [], pages = [], srcs = [], notes = [], cards = [];
  const rr = (p) => posix.normalize(posix.join('.howl', p)), ex = (p) => isFile(join(H, p));
  const own = (p) => inside(root, join(H, p)) || inside(H, join(H, p)); // chỉ đọc file của dự án, kể cả sau khi theo symlink
  const get = (p) => { if (!own(p)) throw new Usage('refusing to read outside the project (symlink?): .howl/' + p); return read(join(H, p)); };
  const load = (p) => { const text = get(p); inputs.add(rr(p)); srcs.push({ file: rr(p), text }); return text; };
  const changelog = ex('../CHANGELOG.md') ? load('../CHANGELOG.md') : '';
  const version = (changelog.match(/^##\s+\[(\d+\.\d+\.\d+[^\]]*)\]/m) || [, ''])[1];
  const docMap = {}, seen = new Set();
  const secs = (man.sections || []).map((s) => { // lượt 1: trang, trang thêm, nhóm của từng phần
    const ents = [], extras = [], known = new Set((s.collect || []).map((g) => g.id + '.html'));
    for (const p of s.pages || []) {
      const path = 'wiki/' + s.id + '/' + p.id + '.html'; known.add(p.id + '.html');
      if (p.from) { if (ex('../' + p.from)) ents.push({ ...p, kind: 'from', path, src: '../' + p.from }); }
      else if (ex(path)) ents.push({ ...p, kind: 'page', path });
      else missing.push(rr(path));
    }
    for (const f of walk(join(H, 'wiki', s.id), 0).filter((f) => f.endsWith('.html') && !known.has(f)).sort()) {
      const path = 'wiki/' + s.id + '/' + f, t = get(path);
      if (getMeta(t, 'generated') !== '1') extras.push({ id: f.slice(0, -5), kind: 'page', path, title: h1Of(t) || f.slice(0, -5), extra: true });
    }
    for (const g of s.collect || []) {
      const docs = [...new Set([].concat(g.glob).flatMap((p) => glob(H, p)))].filter((d) => !seen.has(d)).sort();
      if (g.reverse) docs.reverse();
      for (const d of docs) { seen.add(d); if (d.endsWith('.md')) docMap[d] = 'wiki/md/' + d.slice(0, -3) + '.html'; }
      if (docs.length) ents.push({ ...g, kind: 'group', path: 'wiki/' + s.id + '/' + g.id + '.html', docs });
    }
    return { s, ents: ents.concat(extras) };
  });
  const gen = (id, body, metas) => wrap(metas.filter(([, v]) => v).map(([k, v]) => '<meta name="howl:' + k + '" content="' + esc(v) + '">').join('\n') + '\n' + body, { lang });
  const rec = (id, path, parent, title, text) => {
    out.set(path, withBlock(text, path, id));
    return { id, path, parent, title, status: getMeta(text, 'status') || '', updated: getMeta(text, 'updated') || '', body: relink(mainOf(text), posix.dirname(path), '') };
  };
  const fromMd = (src, path, id) => { // Markdown cũ → trang HTML; frontmatter thành meta, không hiện
    const { fm, body } = frontmatter(load(src));
    let html = relink(mdHtml(body), posix.dirname(src), posix.dirname(path), docMap);
    const title = fm.title || h1Of(html) || posix.basename(src, '.md');
    if (!/<h1\b/i.test(html)) html = '<h1>' + esc(title) + '</h1>\n' + html;
    return { title, text: gen(id, html, [['generated', '1'], ['title', fm.title], ['status', fm.status], ['updated', fm.updated || fm.date || fm.created]]) };
  };
  for (const { s, ents } of secs) { // lượt 2: bản ghi theo thứ tự điều hướng (sâu trước)
    if (!ents.length) continue;
    const home = ents.find((e) => e.id === 'index' && e.kind !== 'group') || ents[0], hid = s.id + '/' + home.id, n0 = recs.length;
    for (const e of [home, ...ents.filter((x) => x !== home)]) {
      const id = s.id + '/' + e.id, parent = e === home ? null : hid;
      if (e.kind === 'page') {
        const text = load(e.path), r = rec(id, e.path, parent, e.title || h1Of(text), text);
        recs.push(r); pages.push({ ...e, file: rr(e.path), text, status: r.status, section: s.title, title: r.title });
      } else if (e.kind === 'from') { const g = fromMd(e.src, e.path, id); recs.push(rec(id, e.path, parent, e.title || g.title, g.text)); }
      else {
        const drs = e.docs.map((d) => {
          const did = d.replace(/\.(html|md)$/, '');
          if (d.endsWith('.md')) { const g = fromMd(d, docMap[d], did); return rec(did, docMap[d], id, g.title, g.text); }
          const t = load(d); return rec(did, d, id, h1Of(t) || posix.basename(did), t);
        });
        const rows = drs.map((r) => '<tr><td><a href="' + esc(rel(posix.dirname(e.path), r.path)) + '">' + esc(r.title) + '</a></td><td>' + esc(r.status) + '</td><td>' + esc(r.updated) + '</td></tr>');
        const body = '<h1>' + esc(e.title) + '</h1>\n<table>\n<thead><tr><th>' + L.title + '</th><th>' + L.status + '</th><th>' + L.updated + '</th></tr></thead>\n<tbody>\n' + rows.join('\n') + '\n</tbody>\n</table>';
        recs.push(rec(id, e.path, parent, e.title, gen(id, body, [['generated', '1']])), ...drs);
      }
    }
    const { id, path, parent, title, ...rest } = recs[n0]; // home của phần mang tên phần cho thanh bên / breadcrumb
    recs[n0] = { id, path, parent, title, section: s.title, ...rest };
    const inside = ents.filter((e) => !e.extra).map((e) => esc(e.title)).join(' · '); // trang manifest và nhóm đang có
    cards.push('<a class="card" href="' + esc(home.path) + '"><strong>' + esc(s.title) + '</strong> <small>' + inside + '</small> <span>' + (recs.length - n0) + ' ' + L.pages + '</span></a>');
  }
  const ov = recs.find((r) => r.id === 'overview/index'), p1 = ov && !blank(ov.status) ? (ov.body.match(/<p\b[^>]*>[\s\S]*?<\/p>/i) || [''])[0] : '';
  const summary = TODO_RE.test(p1) || p1.includes('‹') ? '' : p1; // trang chưa viết: không đưa chữ gợi ý ra cổng vào
  const latest = (changelog.match(/^##\s+\[\d+\.\d+\.\d+[\s\S]*?(?=^##\s|^\[[^\]]+\]:|(?![\s\S]))/m) || [''])[0];
  const lh = latest.match(/^##\s+\[([^\]]+)\][ \t]*(?:-[ \t]*(\S+))?.*\n?/), clPage = secs.flatMap((x) => x.ents).find((e) => e.kind === 'from' && e.from === 'CHANGELOG.md');
  const news = lh ? '<h2>' + L.latest + ': ' + esc(lh[1]) + (lh[2] ? ' (' + esc(lh[2]) + ')' : '') + '</h2>\n' + relink(mdHtml(latest.slice(lh[0].length)), '..', '')
    + (clPage ? '<p><a href="' + esc(clPage.path) + '">' + L.full + '</a></p>\n' : '') : '';
  const empty = pages.filter((p) => blank(p.status) && !p.extra).map((p) => '<li><a href="' + esc(p.path) + '">' + esc(p.section + ' › ' + p.title) + '</a></li>');
  const index = '<h1>' + esc(man.project || basename(root)) + '</h1>\n' + (summary && summary + '\n') + '<h2>' + L.sections + '</h2>\n<div class="cards">\n' + cards.join('\n') + '\n</div>\n'
    + news + (empty.length ? '<h2>' + L.empty + '</h2>\n<ul>\n' + empty.join('\n') + '\n</ul>\n' : '');
  out.set('index.html', withBlock(gen('', index, [['generated', '1']]), 'index.html', ''));
  out.set('wiki/assets/data.js', 'window.HOWL_WIKI = ' + JSON.stringify({ project: man.project || '', version, lang }).slice(0, -1) + ',"pages":[\n' + recs.map((r) => JSON.stringify(r)).join(',\n') + '\n]};\n');
  for (const f of ['wiki.js', 'wiki.css', 'docx.js']) {
    if (isFile(join(LIB, 'assets/wiki', f))) out.set('wiki/assets/' + f, readFileSync(join(LIB, 'assets/wiki', f)));
    else notes.push('warn: ' + join(LIB, 'assets/wiki', f) + ' — missing in howls-lib, not copied');
  }
  const imgs = {}; // ảnh raster cục bộ → data URI cho DOCX khi fetch() bị chặn (file://)
  for (const r of recs) for (const [, src] of r.body.matchAll(/<img\b[^>]*?\ssrc=["']([^"']+)["']/gi)) {
    const m = src.match(/\.(png|jpe?g|gif|webp)$/i);
    if (m && !/^([a-z][\w+.-]*:|\/|#)/i.test(src) && isFile(join(H, src)) && own(src)) imgs[src] = 'data:image/' + m[1].toLowerCase().replace('jpg', 'jpeg') + ';base64,' + readFileSync(join(H, src)).toString('base64');
  }
  if (Object.keys(imgs).length) out.set(IMAGES, 'window.HOWL_WIKI_IMAGES = ' + JSON.stringify(imgs) + ';\n');
  out.set('wiki/.gitignore', 'assets/images.js\n');
  const remove = walk(join(H, 'wiki')).map((p) => 'wiki/' + p).filter((p) => p.endsWith('.html') && !out.has(p) && getMeta(get(p), 'generated') === '1');
  return { out, remove, recs, inputs, missing, pages, srcs, notes };
}

function build(root) {
  const H = join(root, '.howl'), P = plan(root);
  for (const p of [...P.out.keys(), ...P.remove]) if (!inside(H, join(H, p))) throw new Usage('refusing to write outside .howl/ (symlink?): .howl/' + p);
  let n = 0;
  for (const [p, v] of P.out) if (!same(join(H, p), v)) { mkdirSync(dirname(join(H, p)), { recursive: true }); writeFileSync(join(H, p), v); n++; }
  for (const p of P.remove) { rmSync(join(H, p)); n++; }
  P.notes.forEach((l) => console.log(l));
  console.log('wiki: built ' + P.recs.length + ' pages (' + n + ' files written)');
  return 0;
}

function init(root, o) {
  if (!o.templates || !isFile(join(o.templates, 'wiki.json'))) throw new Usage('init needs --templates <dir> holding wiki.json');
  const mf = join(root, '.howl/wiki/wiki.json'), project = o.project || basename(root), date = today(), todo = [];
  let manText = isFile(mf) ? read(mf) : fill(read(join(o.templates, 'wiki.json')), { PROJECT: JSON.stringify(project).slice(1, -1), DATE: date });
  if (!isFile(mf)) { if (o.lang) manText = manText.replace(/"lang"\s*:\s*"[^"]*"/, '"lang": ' + JSON.stringify(o.lang)); todo.push(['.howl/wiki/wiki.json', manText]); }
  const man = manifest(manText, root), lang = o.lang || man.lang || 'vi';
  for (const s of man.sections || []) for (const p of s.pages || []) {
    const dest = '.howl/wiki/' + s.id + '/' + p.id + '.html', tpl = join(o.templates, s.id, p.id + '.html');
    if (p.from || isFile(join(root, dest))) continue;
    if (!isFile(tpl)) { console.log('warn: no template ' + s.id + '/' + p.id + '.html'); continue; }
    todo.push([dest, wrap(fill(read(tpl), { PROJECT: esc(project), DATE: date }), { lang })]);
  }
  for (const [p] of todo) if (!inside(join(root, '.howl'), join(root, p))) throw new Usage('refusing to write outside .howl/ (symlink?): ' + p);
  for (const [p, t] of todo) {
    if (o.apply) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t, { flag: 'wx' }); }
    console.log((o.apply ? 'created ' : 'would create ') + p);
  }
  console.log('wiki: init ' + (o.apply ? 'created ' : 'would create ') + todo.length + ' file(s)' + (o.apply || !todo.length ? '' : ' — add --apply to write'));
  return 0;
}

// cited(root, html) → file của repo được trích trong <code>path</code> / <code>path:line</code>
const cited = (root, html) => [...new Set([...mainOf(html).matchAll(/<code\b[^>]*>([^<]+)<\/code>/gi)]
  .map((m) => unesc(m[1]).trim().replace(/:\d+(-\d+)?$/, ''))
  .filter((p) => p && resolve(root, p).startsWith(root + sep) && isFile(join(root, p))))].sort();

function stamp(root, files, given) {
  let bad = 0, n = 0;
  for (const f of files) {
    const abs = resolve(f), name = relative(root, abs);
    if (!isFile(abs)) throw new Usage('page not found: ' + f);
    const t = read(abs);
    const wikiPage = name.split(sep).join('/').startsWith('.howl/wiki/'); // ngoài wiki (flow doc…): không đụng howl:status, ‹ được phép
    if (wikiPage ? hasTodo(t) : TODO_RE.test(t)) { console.log('stamp: ' + name + ' — refused: template guidance (class="todo" or ‹…›) is still there'); bad++; continue; }
    const status = given || (/class="[^"]*\bmissing\b/.test(mainOf(t)) ? 'draft' : 'ok'); // trang draft đóng dấu lại vẫn là draft
    const list = cited(root, t).map((p) => p.replace(/ /g, '%20') + '@' + blob(readFileSync(join(root, p))).slice(0, 10));
    let x = setMeta(t, 'sources', list.join(' ')).text;
    if (wikiPage) x = setMeta(x, 'status', status).text;
    if (x !== t) { x = setMeta(x, 'updated', today()).text; writeFileSync(abs, x); n++; }
    console.log('stamp: ' + name + ' — ' + list.length + ' source(s)' + (wikiPage ? ', status ' + status : '') + (x === t ? ', unchanged' : ''));
  }
  console.log(bad ? 'wiki: ' + bad + ' page(s) refused' : 'wiki: stamped ' + n + ' page(s)');
  return bad ? 1 : 0;
}

// envSecrets(root) → [[tên biến, file, [giá trị cần tìm]]] từ .env* (bỏ *.example/.sample/.template, giá trị < 6 ký tự, giá trị giống file mẫu)
// ponytail: chỉ quét .env* sâu tối đa 2 thư mục dưới gốc; giá trị nhiều dòng chỉ xét dòng đầu
// envVals(s) → các cách công cụ khác nhau đọc một giá trị (dotenv cắt ở #, compose cắt ở " #"); phần tử đầu là cách đọc chuẩn
function envVals(s) {
  const q = s.match(/^(["'`])((?:\\.|(?!\1).)*)\1/);
  return q ? [q[2], q[2].replace(/\\(.)/g, '$1')] : [s.split(/\s#/)[0], s, s.split('#')[0], s.replace(/^["'`]/, '')].map((x) => x.trim());
}
function envSecrets(root, info) {
  const kv = (f) => read(join(root, f)).split('\n').map((l) => l.match(/^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], envVals(m[2])]);
  const dec = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
  const all = walk(root, 2, '', (p) => !isDir(p)).filter((f) => /(^|\/)\.env[^/]*$/.test(f)), envs = all.filter((f) => isFile(join(root, f))), res = [];
  for (const f of all) if (!envs.includes(f)) info.push('warn: ' + f + ' — not a readable file (broken symlink or pipe): its values were not checked');
  for (const f of envs.filter((f) => !/\.(example|sample|template)$/.test(f))) {
    const ex = envs.filter((e) => dirname(e) === dirname(f) && /\.(example|sample|template)$/.test(e)).flatMap(kv);
    for (const [k, vs] of kv(f)) {
      const pw = vs.map((v) => v.match(/^[a-z][\w+.-]*:\/\/[^\s:@/]*:([^\s/]+)@/i)).filter(Boolean).flatMap((m) => [m[1], dec(m[1])]);
      if (!(SECRET_KEY.test(k) || pw.length) || ex.some(([k2, v2]) => k2 === k && v2[0] === vs[0])) continue;
      const vals = [...vs, ...pw].filter((x) => x.length >= 6);
      if (vals.length) res.push([k, f, [...new Set(vals.flatMap((x) => [x, esc(x)]))]]);
    }
  }
  return res;
}

function check(root, o) {
  const H = join(root, '.howl'), found = [], info = [];
  const find = (rule, p, msg) => found.push(rule + ': ' + p + ' — ' + msg);
  if (o.staged) {
    const gd = resolve(root, git(root, 'rev-parse', '--git-dir')), why = gd !== resolve(root, git(root, 'rev-parse', '--git-common-dir')) ? 'linked worktree'
      : isFile(join(gd, 'MERGE_HEAD')) ? 'merge in progress' : !isFile(join(H, 'index.html')) ? 'no .howl/index.html' : '';
    if (why) { console.log('wiki: check skipped (' + why + ')'); return 0; }
  }
  if (o.base && gitTry(root, 'rev-parse', '--verify', '--quiet', o.base + '^{commit}') === null) throw new Usage('--base: not a commit: ' + o.base);
  const changed = o.staged ? gitZ(root, 'diff', '--cached', '--name-only', '-z')
    : o.base ? [...new Set([...gitZ(root, 'diff', '--name-only', '-z', o.base + '...HEAD'), ...gitZ(root, 'diff', '--name-only', '-z', 'HEAD'), ...gitZ(root, 'ls-files', '-o', '--exclude-standard', '-z')])] : null;
  if (changed) { // changelog
    const code = changed.filter((f) => !f.startsWith('.howl/') && !f.endsWith('.md'));
    if (code.length && !changed.includes('CHANGELOG.md')) find('changelog', 'CHANGELOG.md', code.length + ' changed file(s) outside documentation (' + code[0] + (code.length > 1 ? ', …' : '') + ') but CHANGELOG.md did not change; add a line (internal work goes under Internal)');
  }
  if (!isFile(join(H, 'wiki/wiki.json'))) { // chưa có wiki: chỉ luật changelog (khi có --base)
    found.forEach((l) => console.log(l));
    console.log(found.length ? 'wiki: ' + found.length + ' problem(s)' : 'wiki: ok (no wiki' + (changed ? ', changelog rule only)' : ')'));
    return found.length ? 1 : 0;
  }
  const P = plan(root);
  for (const s of P.srcs) { // stale
    const list = (getMeta(s.text, 'sources') || '').split(/\s+/).filter(Boolean).map((e) => [e.slice(0, e.lastIndexOf('@')).replace(/%20/g, ' '), e.slice(e.lastIndexOf('@') + 1)]);
    if (o.staged && !list.some(([p]) => changed.includes(p))) continue;
    for (const [p, h] of o.staged ? list.filter(([p]) => changed.includes(p)) : list) { // --staged: chỉ file đã stage
      const now = o.staged ? git(root, 'ls-files', '-s', '--', p).split(/\s+/)[1] : isFile(join(root, p)) ? blob(readFileSync(join(root, p))) : null;
      if (!now) find('stale', s.file, 'cites ' + p + ', which no longer exists; update the page, then run stamp');
      else if (!h || !now.startsWith(h)) find('stale', s.file, p + ' changed since the page was stamped; re-read it, update the page, then run stamp');
    }
  }
  for (const f of P.missing) find('pages', f, 'manifest page missing; run init --apply'); // pages
  for (const p of P.pages) {
    if (blank(p.status)) { info.push('todo: ' + p.file + ' — page not written yet (status empty)'); continue; }
    if (hasTodo(p.text)) find('pages', p.file, 'template guidance (class="todo" or ‹…›) left on a page that is not empty');
    const kinds = [...p.text.matchAll(/<pre\b[^>]*class="[^"]*\bmermaid\b[^"]*"[^>]*>([\s\S]*?)<\/pre>/gi)].map((m) => kindOf(m[1]));
    for (const need of p.figures || []) if (!need.split('|').some((k) => kinds.includes(KIND[k] || k))) {
      const msg = 'needs a ' + need + ' diagram (<pre class="mermaid">)'; // thiếu sơ đồ: lỗi trên trang ok, chỉ nhắc trên trang draft
      if (p.status === 'ok') find('pages', p.file, msg); else info.push('todo: ' + p.file + ' — ' + msg);
    }
  }
  for (const s of P.srcs) for (const m of s.text.matchAll(/<div class="[^"]*\bmissing\b[^"]*"[^>]*>([\s\S]*?)<\/div>/g)) info.push('todo: ' + s.file + ' — ' + textOf(m[1]));
  if (!o.staged || changed.some((f) => P.inputs.has(f))) {
    const old = [...P.out].filter(([p, v]) => p !== IMAGES && !same(join(H, p), v)).map(([p]) => p).concat(P.remove);
    if (old.length) find('pages', '.howl/' + old[0], 'build output out of date (' + old.length + ' file(s)); run wiki.mjs build');
  }
  const secrets = envSecrets(root, info); // secrets: chỉ nêu tên biến và trang, KHÔNG BAO GIỜ in giá trị
  for (const s of P.srcs) {
    for (const [k, f, vals] of secrets) if (vals.some((v) => s.text.includes(v))) find('secrets', s.file, 'contains the value of ' + k + ' from ' + f + '; name the variable instead');
    for (const [name, re] of SHAPES) if (re.test(s.text)) find('secrets', s.file, 'contains something shaped like a ' + name);
  }
  if (o.staged) { // unstaged
    const watch = new Set(['CHANGELOG.md', '.howl/wiki/assets/data.js', ...P.srcs.map((s) => s.file), ...[...P.out.keys()].filter((p) => p.endsWith('.html')).map((p) => posix.join('.howl', p))]);
    for (const f of gitZ(root, 'diff', '--name-only', '-z')) if (watch.has(f)) find('unstaged', f, 'has tracked changes that are not added; git add it');
  } else if (gitTry(root, 'remote')) { // warn: trang liên hệ được git theo dõi trong repo public
    const r = spawnSync('gh', ['repo', 'view', '--json', 'visibility', '-q', '.visibility'], { cwd: root, timeout: 3000, encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === 'PUBLIC') for (const f of ['.howl/wiki/overview/team.html', '.howl/wiki/overview/partners.html'])
      if (gitTry(root, 'ls-files', '--error-unmatch', f) !== null) info.push('warn: ' + f + ' — tracked by git in a public GitHub repo: contact details are public');
  }
  if (o.staged) { const n = info.length; info.splice(0, n, ...info.filter((l) => !l.startsWith('todo: '))); if (n > info.length) info.push('todo: ' + (n - info.length) + ' open item(s); list them with wiki.mjs check'); } // hook: không in lại cả danh sách mỗi lần commit
  info.concat(P.notes, found).forEach((l) => console.log(l));
  console.log(found.length ? 'wiki: ' + found.length + ' problem(s)' : 'wiki: ok (' + P.recs.length + ' pages' + (o.staged ? ', staged' : o.base ? ', since ' + o.base : '') + ')');
  return found.length ? 1 : 0;
}

const HOOK = ['# howl:wiki',
  'w=; for d in "$HOWLS_LIB" "$' + '{HOWLS_LIB:+$HOWLS_LIB/scripts}" "$HOME/.agents/skills/howls-lib/scripts" "$HOME/.claude/skills/howls-lib/scripts"; do',
  '  [ -n "$d" ] && [ -f "$d/wiki.mjs" ] && { w="$d/wiki.mjs"; break; }; done',
  'if [ -n "$w" ]; then node "$w" check --staged || exit 1; else echo "howl:wiki: wiki.mjs not found (set HOWLS_LIB), docs check skipped" >&2; fi',
  '# /howl:wiki', ''].join('\n');

function hook(root, apply) {
  const hp = gitTry(root, 'config', 'core.hooksPath'), file = join(resolve(root, git(root, 'rev-parse', '--git-common-dir')), 'hooks', 'pre-commit');
  const name = relative(root, file), old = isFile(file) ? read(file) : null;
  const byHand = (why) => { console.log(HOOK + 'wiki: ' + why + ' — add the lines above by hand, right after the shebang'); return 1; };
  if (hp) return byHand('core.hooksPath is set (' + hp + ')');
  if (old !== null && !/^#!.*\b(ba|da|k|z)?sh\b/.test(old)) return byHand(name + ' is not a shell script');
  const neu = old === null ? '#!/bin/sh\n' + HOOK : HOOK_RE.test(old) ? old.replace(HOOK_RE, () => HOOK) : old.replace(/^.*(\n|$)/, (l) => (l.endsWith('\n') ? l : l + '\n') + HOOK);
  if (neu === old) { console.log('wiki: hook up to date (' + name + ')'); return 0; }
  if (!apply) { console.log(HOOK + 'wiki: would ' + (old === null ? 'create ' : 'update ') + name + ' — add --apply to write'); return 0; }
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, neu); if (old === null) chmodSync(file, 0o755);
  console.log('wiki: hook ' + (old === null ? 'created' : 'updated') + ' (' + name + ')');
  return 0;
}

function selfCheck() {
  const me = fileURLToPath(import.meta.url), T = realpathSync(mkdtempSync(join(tmpdir(), 'wiki-')));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', HOWLS_LIB: dirname(me), PATH: dirname(process.execPath) + ':' + process.env.PATH };
  let n = 0;
  const ok = (c, m) => { n++; if (!c) throw new Error(m); };
  const sh = (cwd, cmd) => spawnSync('sh', ['-c', cmd], { cwd, env, encoding: 'utf8' });
  const g = (cwd, cmd) => { const r = sh(cwd, cmd); if (r.status) throw new Error(cmd + ': ' + r.stdout + r.stderr); return r.stdout.trim(); };
  const w = (cwd, ...a) => { const r = spawnSync(process.execPath, [me, ...a], { cwd, env, encoding: 'utf8' }); r.out = r.stdout + r.stderr; r.last = r.stdout.trim().split('\n').pop(); return r; };
  const put = (f, t) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };
  const tree = (d) => walk(d).sort().map((f) => f + '\n' + read(join(d, f))).join('\n');
  const repo = (d) => { mkdirSync(d, { recursive: true }); g(d, 'git init -q -b main && git config user.email t@t && git config user.name t && git config commit.gpgsign false'); return d; };
  try {
    const tpl = join(T, 'tpl'), A = repo(join(T, 'a')), Hd = join(A, '.howl'), wk = (p) => join(Hd, 'wiki', p);
    put(join(tpl, 'wiki.json'), JSON.stringify({ project: '{{PROJECT}}', lang: 'vi', sections: [
      { id: 'overview', title: 'Tổng quan', pages: [{ id: 'index', title: 'Giới thiệu', figures: ['flowchart'] }, { id: 'team', title: 'Thành viên' }] },
      { id: 'architecture', title: 'Kiến trúc', pages: [{ id: 'index', title: 'Kiến trúc tổng thể' }], collect: [{ id: 'adr', title: 'ADR', glob: ['ba/adr/*'] }] },
      { id: 'planning', title: 'Kế hoạch', pages: [{ id: 'changelog', title: 'Changelog', from: 'CHANGELOG.md' }],
        collect: [{ id: 'plans', title: 'Kế hoạch', glob: ['pm/plans/*'] }, { id: 'releases', title: 'Phát hành', glob: ['devops/releases/*'], reverse: true }] }] }, null, 2));
    put(join(tpl, 'overview/index.html'), '<meta name="howl:status" content="">\n<h1>{{PROJECT}}</h1>\n<p class="todo">Tóm tắt dự án.</p>\n');
    put(join(tpl, 'overview/team.html'), '<meta name="howl:status" content="empty">\n<h1>Thành viên</h1>\n<div class="warn missing">Chưa có thông tin: liên hệ</div>\n');
    put(join(tpl, 'architecture/index.html'), '<h1>Kiến trúc</h1>\n<p>Xem <code>src/app.js:2</code>.</p>\n<figure><img src="index.assets/a.png" alt="a"><figcaption>A</figcaption></figure>\n');
    put(join(A, 'src/app.js'), 'let a = 1;\n');
    put(join(A, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- first, see [x](docs/x.md)\n');
    put(join(A, '.gitignore'), '.env*\n');
    g(A, 'git add -A && git commit -qm init');
    // init
    let r = w(join(A, 'src'), 'init', '--templates', tpl);
    ok(r.status === 0 && r.out.includes('would create .howl/wiki/wiki.json') && !existsSync(wk('')), 'init dry-run: ' + r.out);
    r = w(A, 'init', '--templates', tpl, '--project', 'Dự án "A"', '--apply');
    ok(r.status === 0 && r.last === 'wiki: init created 4 file(s)', 'init --apply: ' + r.out);
    ok(read(wk('overview/index.html')).includes('<h1>Dự án &quot;A&quot;</h1>') && JSON.parse(read(wk('wiki.json'))).project === 'Dự án "A"', 'init fills PROJECT');
    put(wk('overview/index.html'), read(wk('overview/index.html')).replace('</main>', '<p>mine</p>\n</main>'));
    r = w(A, 'init', '--templates', tpl, '--apply');
    ok(r.last === 'wiki: init created 0 file(s)' && read(wk('overview/index.html')).includes('<p>mine</p>'), 'init never overwrites: ' + r.out);
    // build
    put(join(Hd, 'ba/adr/0001-a.md'), '---\ntitle: Quyết định A\nstatus: Accepted\ndate: 2026-02-03\n---\n# ADR-0001\n\n<script>alert(1)</script>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n'
      + '~~~mermaid\ngraph TD\n  A-->B\n~~~\n\nXem [C](0003-c.md#x) và [code](../../../src/app.js).\n');
    put(join(Hd, 'ba/adr/0002-b.md'), '# B md\n');
    put(join(Hd, 'ba/adr/0002-b.html'), wrap('<meta name="howl:status" content="Proposed">\n<h1>B html</h1>\n<p>b</p>'));
    put(join(Hd, 'ba/adr/0003-c.md'), '# C\n\n[k1](javascript:alert(1)) [k2](java&#115;cript:alert(1)) [k3](javascript&colon;alert(1)) <javascript:alert(1)> ![k4](data:text/html,x) [k8](x/../javascript:alert(1)) [k9](../../javascript&colon;alert(1)) [k10](../../java&#115;cript:alert(1))\n\nx <code><img/src/onerror=alert(1)></code> <kbd><svg/onload=alert(1)></kbd> <pre><b/onclick=alert(1)></pre>\n\ny <!-- src=\'q --> [k11](https://e.f/x "/../z") <!-- \' --> [k12](https://e.f/y "t src=\'a/../b\'")\n\n[k5](https://a.b/c:d) [k6](0001-a.md#x) [k7](#y)\n');
    put(join(Hd, 'ba/adr/notes.txt'), 'x');
    for (const v of ['1.0.0', '1.1.0']) put(join(Hd, 'devops/releases/' + v + '.html'), wrap('<h1>Bản ' + v + '</h1>'));
    put(wk('architecture/extra.html'), wrap('<h1>Trang thêm</h1>'));
    put(wk('architecture/index.assets/a.png'), 'PNGDATA');
    r = w(A, 'build');
    ok(r.status === 0 && /^wiki: built 12 pages \(\d+ files written\)$/.test(r.last), 'build: ' + r.out);
    const snap = tree(Hd);
    r = w(A, 'build');
    ok(r.last === 'wiki: built 12 pages (0 files written)' && tree(Hd) === snap, 'second build byte-identical: ' + r.out);
    const a1 = read(join(Hd, 'wiki/md/ba/adr/0001-a.html'));
    ok(a1.includes('<table>') && a1.includes('<pre class="mermaid">graph TD') && a1.includes('&lt;script&gt;alert(1)') && !a1.includes('<script>alert'), 'md: table, mermaid, raw HTML escaped');
    const BAD = /\s(href|src)="(?!\.{1,2}\/|https?:|mailto:|tel:|#)[^"/]*[:&]/i, // đoạn đầu còn ":" hay "&" là trình duyệt có thể đọc thành scheme
      c3 = mainOf(read(wk('md/ba/adr/0003-c.html')));
    ok(!BAD.test(c3) && ['k1', 'k2', 'k3', 'k4', 'k8', 'k9', 'k10'].every((k) => c3.includes(k)) && c3.includes('href="https://a.b/c:d"') && c3.includes('href="0001-a.html#x"') && c3.includes('href="#y"')
      && !/<[a-z]+\/|<(code|kbd|b)>/i.test(c3) && c3.includes('&lt;img/src/onerror') && c3.includes('<a href="https://e.f/x" title="/../z">k11</a>') && c3.includes('a/../b'), 'md: unsafe link schemes dropped, text kept: ' + c3);
    const pin = (f) => (read(join(dirname(me), '../assets', f)).match(/https:\/\/cdn[^']+|sha384-[^']+/g) || []).sort().join(' ');
    ok(/mermaid@\d+\.\d+\.\d+\/\S+ sha384-/.test(pin('doc-shell.html')) && pin('doc-shell.html') === pin('wiki/wiki.js'), 'mermaid: exact version + integrity, same in doc-shell and wiki.js');
    ok(getMeta(a1, 'status') === 'Accepted' && getMeta(a1, 'updated') === '2026-02-03' && getMeta(a1, 'generated') === '1' && !mainOf(a1).includes('title:'), 'md: frontmatter -> metas, not shown');
    ok(a1.includes('href="0003-c.html#x"') && a1.includes('href="../../../../../src/app.js"'), 'md: links to generated page / repo file');
    ok(!existsSync(join(Hd, 'wiki/md/ba/adr/0002-b.html')) && !existsSync(wk('planning/plans.html')), 'html wins over md; empty group has no page');
    const blk = (f) => [...read(join(Hd, f)).matchAll(/data-root="([^"]*)" data-page="([^"]*)"/g)].map((m) => m[1] + '|' + m[2]).join(' ');
    ok(blk('index.html') === '|' && blk('wiki/overview/index.html') === '../../|overview/index' && blk('ba/adr/0002-b.html') === '../../|ba/adr/0002-b'
      && blk('wiki/md/ba/adr/0001-a.html') === '../../../../|ba/adr/0001-a', 'script block once, ROOT depth');
    const adr = read(wk('architecture/adr.html'));
    ok(getMeta(adr, 'generated') === '1' && adr.includes('href="../md/ba/adr/0001-a.html">Quyết định A</a></td><td>Accepted') && adr.includes('href="../../ba/adr/0002-b.html"'), 'group list page');
    const D = JSON.parse(read(wk('assets/data.js')).replace(/^window\.HOWL_WIKI = /, '').replace(/;\n$/, '')), byId = Object.fromEntries(D.pages.map((p) => [p.id, p]));
    ok(D.pages.some((p) => p.body.includes('k8')) && D.pages.every((p) => !BAD.test(p.body)), 'data.js bodies: rewritten links never turn into a scheme');
    ok(D.pages.map((p) => p.id).join() === 'overview/index,overview/team,architecture/index,architecture/adr,ba/adr/0001-a,ba/adr/0002-b,ba/adr/0003-c,architecture/extra,'
      + 'planning/changelog,planning/releases,devops/releases/1.1.0,devops/releases/1.0.0', 'data.js order: ' + D.pages.map((p) => p.id));
    ok(D.version === '1.0.0' && byId['overview/index'].parent === null && byId['architecture/adr'].parent === 'architecture/index' && byId['ba/adr/0001-a'].parent === 'architecture/adr'
      && byId['planning/changelog'].parent === null && byId['devops/releases/1.0.0'].parent === 'planning/releases', 'data.js version + parents');
    ok(Object.keys(byId['overview/index']).join() === 'id,path,parent,title,section,status,updated,body' && byId['planning/changelog'].section === 'Kế hoạch'
      && D.pages.filter((p) => 'section' in p).length === 3, 'data.js: section title on home records only');
    ok(byId['architecture/index'].body.includes('src="wiki/architecture/index.assets/a.png"') && byId['architecture/adr'].body.includes('href="wiki/md/ba/adr/0001-a.html"')
      && byId['planning/changelog'].body.includes('href="../docs/x.md"') && byId['ba/adr/0001-a'].body.includes('href="wiki/md/ba/adr/0003-c.html#x"'), 'data.js bodies rebased to .howl/');
    const ix = read(join(Hd, 'index.html'));
    ok(!ix.includes('Tóm tắt dự án') && ix.includes('<h2>Phiên bản mới nhất: 1.0.0 (2026-01-01)</h2>') && !ix.includes('[1.0.0]')
      && ix.includes('<a href="wiki/planning/changelog.html">Xem toàn bộ changelog</a>') && ix.includes('<small>Kiến trúc tổng thể · ADR</small>'), 'index.html: no template summary, latest version, changelog link, card list');
    ok(D.pages.every((p) => !p.body.includes('<script')) && byId['ba/adr/0001-a'].title === 'Quyết định A', 'bodies without <script>, md title from frontmatter');
    ok(read(wk('assets/images.js')).includes('"wiki/architecture/index.assets/a.png":"data:image/png;base64,') && read(wk('.gitignore')) === 'assets/images.js\n', 'images.js + .gitignore');
    put(join(Hd, 'pm/plans/p1.md'), '# P1\n'); w(A, 'build');
    ok(existsSync(wk('planning/plans.html')), 'group page appears');
    rmSync(join(Hd, 'pm'), { recursive: true }); w(A, 'build');
    ok(!existsSync(wk('planning/plans.html')) && !existsSync(join(Hd, 'wiki/md/pm/plans/p1.html')), 'orphan generated pages removed');
    // stamp
    r = w(A, 'stamp', wk('overview/index.html'));
    ok(r.status === 1 && r.out.includes('refused'), 'stamp refuses class="todo"');
    const tm0 = read(wk('overview/team.html'));
    const tmx = () => getMeta(read(wk('overview/team.html')), 'status');
    w(A, 'stamp', wk('overview/team.html'));
    ok(tmx() === 'draft', 'stamp: page with a "missing" block defaults to draft');
    w(A, 'stamp', wk('overview/team.html'), '--status', 'ok');
    ok(tmx() === 'ok', 'stamp: --status overrides the default');
    put(wk('overview/team.html'), tm0.replace('</main>', '<p>‹Tên› là trưởng nhóm.</p>\n</main>'));
    ok(w(A, 'stamp', wk('overview/team.html')).status === 1, 'stamp refuses a leftover ‹…›');
    const fl = join(Hd, 'dev/flows/f.html');
    put(fl, wrap('<meta name="howl:status" content="draft">\n<h1>F</h1>\n<p><code>src/app.js</code> trả ‹mã›.</p>'));
    r = w(A, 'stamp', fl);
    ok(r.status === 0 && getMeta(read(fl), 'status') === 'draft' && getMeta(read(fl), 'sources').startsWith('src/app.js@') && getMeta(read(fl), 'updated') === today(), 'stamp outside wiki/ keeps howl:status, allows ‹: ' + r.out);
    r = w(join(A, 'src'), 'stamp', '../.howl/wiki/architecture/index.html');
    const ai0 = wk('architecture/index.html'), ai = () => read(ai0);
    ok(r.status === 0 && getMeta(ai(), 'sources') === 'src/app.js@' + g(A, 'git hash-object src/app.js').slice(0, 10) && getMeta(ai(), 'status') === 'ok' && getMeta(ai(), 'updated') === today(), 'stamp ok: ' + r.out);
    const st = ai(); w(A, 'stamp', wk('architecture/index.html'));
    ok(ai() === st, 'stamp idempotent');
    // check
    const chk = (...a) => w(A, 'check', ...a);
    r = chk(); ok(r.status === 1 && r.out.includes('build output out of date'), 'pages: build out of date: ' + r.out);
    w(A, 'build'); r = chk();
    ok(r.status === 0 && r.out.includes('todo: .howl/wiki/overview/team.html — Chưa có thông tin: liên hệ') && r.last === 'wiki: ok (12 pages)', 'check ok + todo lines: ' + r.out);
    put(join(A, 'src/app.js'), 'let a = 2;\n'); r = chk();
    ok(r.status === 1 && r.out.includes('stale: .howl/wiki/architecture/index.html — src/app.js changed'), 'stale: ' + r.out);
    renameSync(join(A, 'src/app.js'), join(A, 'app.bak'));
    ok(chk().out.includes('cites src/app.js, which no longer exists'), 'stale: cited source gone');
    renameSync(join(A, 'app.bak'), join(A, 'src/app.js')); w(A, 'stamp', wk('architecture/index.html')); w(A, 'build');
    ok(chk().status === 0, 'stale: fixed by stamp + build');
    const ov = wk('overview/index.html');
    put(ov, setMeta(read(ov), 'status', 'draft').text); w(A, 'build'); r = chk();
    ok(r.out.includes('pages: .howl/wiki/overview/index.html — template guidance') && r.out.includes('todo: .howl/wiki/overview/index.html — needs a flowchart diagram'), 'pages: todo on draft page; figure only todo: on draft: ' + r.out);
    ok(!read(join(Hd, 'index.html')).includes('Tóm tắt dự án'), 'index.html: a draft overview whose first <p> is class="todo" gives no summary');
    put(ov, read(ov).replace(' class="todo"', '')); w(A, 'build');
    ok(chk().status === 0, 'pages: draft page without its figure passes');
    put(ov, setMeta(read(ov), 'status', 'ok').text); w(A, 'build');
    ok(chk().out.includes('pages: .howl/wiki/overview/index.html — needs a flowchart diagram'), 'pages: figure missing on an ok page');
    put(wk('overview/team.html'), setMeta(read(wk('overview/team.html')), 'status', 'draft').text); w(A, 'build');
    ok(chk().out.includes('pages: .howl/wiki/overview/team.html — template guidance'), 'pages: leftover ‹…› on a draft page');
    put(wk('overview/team.html'), tm0); w(A, 'build');
    put(ov, read(ov).replace('</main>', '<figure><pre class="mermaid">graph LR\n  A--&gt;B</pre><figcaption>x</figcaption></figure>\n</main>')); w(A, 'build');
    ok(chk().status === 0, 'pages: graph counts as flowchart, todo gone');
    ok(read(join(Hd, 'index.html')).includes('<p>Tóm tắt dự án.</p>'), 'index.html: summary once overview/index is written');
    renameSync(ov, ov + '.x');
    ok(chk().out.includes('pages: .howl/wiki/overview/index.html — manifest page missing'), 'pages: manifest page missing');
    renameSync(ov + '.x', ov);
    put(join(A, '.env'), 'DB_PASSWORD=supersecret123\nAPI_TOKEN="samevalue1"\nSHORT_SECRET=abc\nDATABASE_URL=postgres://u:pa55word99@h/db\nPORT=5432123\nMAIL_PASSWORD="mail secret9" # gửi thư\nJWT_SECRET=jwtsecret77 # ký token\nREDIS_URL=redis://:r3disp%40ss@h/0\nOLD_TOKEN="dup1secret"\nOLD_TOKEN=dup2\n');
    put(join(A, '.env.example'), 'API_TOKEN=samevalue1\n');
    const tm = wk('overview/team.html'), team = read(tm);
    put(tm, team.replace('</main>', '<p>supersecret123 samevalue1 abc pa55word99 5432123 mail secret9 jwtsecret77 r3disp@ss dup1secret ghp_' + 'a'.repeat(36) + '</p>\n</main>')); r = chk();
    ok(r.status === 1 && r.out.includes('secrets: .howl/wiki/overview/team.html — contains the value of DB_PASSWORD from .env') && ['DATABASE_URL', 'MAIL_PASSWORD', 'JWT_SECRET', 'REDIS_URL', 'OLD_TOKEN'].every((k) => r.out.includes('value of ' + k))
      && r.out.includes('shaped like a GitHub token'), 'secrets found: ' + r.out);
    ok(!/API_TOKEN|SHORT_SECRET|PORT|supersecret123|pa55word99|secret9|jwtsecret77|r3disp|dup1secret/.test(r.out), 'secrets: example/short/plain skipped, values never printed');
    renameSync(join(A, '.env'), join(T, 'real.env')); symlinkSync(join(T, 'real.env'), join(A, '.env')); symlinkSync(join(T, 'none'), join(A, '.env.local')); r = chk();
    ok(r.status === 1 && r.out.includes('value of DB_PASSWORD from .env') && r.out.includes('warn: .env.local — not a readable file'), 'secrets: symlinked .env is read, broken one is reported: ' + r.out);
    rmSync(join(A, '.env.local')); put(tm, team);
    ok(chk().status === 0, 'secrets: clean page passes');
    put(join(A, 'src/u.js'), 'u\n'); put(join(A, '.git/info/exclude'), 'src/u.js\n'); // file có thật nhưng không nằm trong index
    put(ai0, read(ai0).replace('</main>', '<p><code>src/u.js</code></p>\n</main>')); w(A, 'stamp', ai0); w(A, 'build');
    g(A, 'git add -A && git commit -qm docs');
    put(join(A, 'src/app.js'), 'let a = 3;\n');
    ok(chk('--base', 'HEAD').out.includes('changelog: CHANGELOG.md — 1 changed file(s) outside documentation (src/app.js)'), 'changelog: code without CHANGELOG');
    put(join(A, 'CHANGELOG.md'), read(join(A, 'CHANGELOG.md')).replace('## [Unreleased]\n', '## [Unreleased]\n\n### Internal\n\n- tweak\n'));
    ok(!chk('--base', 'HEAD').out.includes('changelog:') && chk('--base', 'nope').status === 2, 'changelog: passes with CHANGELOG; bad --base -> 2');
    // --staged
    g(A, 'git add src/app.js'); r = chk('--staged');
    ok(r.status === 1 && r.out.includes('changelog:') && r.out.includes('stale: .howl/wiki/architecture/index.html') && r.out.includes('unstaged: CHANGELOG.md'), 'staged: changelog, stale (index), unstaged: ' + r.out);
    ok(!r.out.includes('src/u.js'), 'staged: a cited file outside the index is not "gone": ' + r.out);
    w(A, 'stamp', wk('architecture/index.html')); w(A, 'build'); g(A, 'git add -A'); r = chk('--staged');
    ok(r.status === 0 && r.last === 'wiki: ok (12 pages, staged)', 'staged: everything added passes: ' + r.out);
    g(A, 'git commit -qm c2 && git worktree add -q ../a-wt');
    ok(w(join(T, 'a-wt'), 'check', '--staged').stdout === 'wiki: check skipped (linked worktree)\n', 'staged: linked worktree skipped');
    g(A, 'git rev-parse HEAD > .git/MERGE_HEAD');
    ok(chk('--staged').stdout === 'wiki: check skipped (merge in progress)\n', 'staged: merge skipped');
    rmSync(join(A, '.git/MERGE_HEAD'));
    const Bd = repo(join(T, 'b'));
    put(join(Bd, '.gitignore'), '.howl/\n'); put(join(Bd, 'main.go'), 'package main\n'); put(join(Bd, 'CHANGELOG.md'), '# Changelog\n');
    g(Bd, 'git add -A && git commit -qm init'); w(Bd, 'init', '--templates', tpl, '--apply'); w(Bd, 'build');
    put(join(Bd, 'main.go'), 'package main // 2\n'); g(Bd, 'git add main.go');
    ok(w(Bd, 'check', '--staged').out.includes('changelog:'), 'ignored .howl: code without CHANGELOG blocked');
    put(join(Bd, 'CHANGELOG.md'), '# Changelog\n\n- x\n'); w(Bd, 'build'); g(Bd, 'git add CHANGELOG.md'); r = w(Bd, 'check', '--staged');
    ok(r.status === 0, 'ignored .howl: passes, untracked docs are not "unstaged": ' + r.out);
    // ra ngoài dự án: manifest xấu và symlink bị từ chối, không ghi gì
    const E = repo(join(T, 'e')), em = (s) => put(join(E, '.howl/wiki/wiki.json'), JSON.stringify({ project: 'E', lang: 'vi', sections: [s] }));
    for (const [s, m] of [[{ id: '../../x', pages: [] }, 'bad id'], [{ id: 's', pages: [{ id: '../../../x', title: 'x' }] }, 'bad id'],
      [{ id: 's', pages: [{ id: 'x', title: 'x', from: '../b/CHANGELOG.md' }] }, 'outside the project'], [{ id: 's', collect: [{ id: 'g', title: 'g', glob: ['../../b/*'] }] }, 'outside .howl/']]) {
      em(s); r = w(E, 'build'); ok(r.status === 2 && r.out.includes(m), 'manifest refused (' + m + '): ' + r.out);
    }
    put(join(E, 'CHANGELOG.md'), '# Changelog\n'); em({ id: 's', pages: [{ id: 'x', title: 'x', from: 'CHANGELOG.md' }] });
    mkdirSync(join(T, 'out')); symlinkSync(join(T, 'out'), join(E, '.howl/wiki/s')); r = w(E, 'build');
    ok(r.status === 2 && r.out.includes('refusing to write outside') && !readdirSync(join(T, 'out')).length, 'build: symlinked section refused: ' + r.out);
    rmSync(join(E, '.howl/wiki/s')); r = w(E, 'build'); ok(r.status === 0, 'build works once the symlink is gone: ' + r.out);
    put(join(T, 'x.png'), 'TOPSECRET'); put(join(E, '.howl/ba/i.md'), '# I\n\n![p](../../../x.png)\n'); put(join(T, 'secret.md'), '# TOPSECRET\n');
    em({ id: 's', collect: [{ id: 'g', title: 'g', glob: ['ba/*'] }] }); r = w(E, 'build');
    ok(r.status === 0 && !tree(join(E, '.howl')).includes(Buffer.from('TOPSECRET').toString('base64')), 'image outside the project is not embedded: ' + r.out);
    symlinkSync(join(T, 'secret.md'), join(E, '.howl/ba/s.md')); r = w(E, 'build');
    ok(r.status === 2 && r.out.includes('refusing to read outside') && !tree(join(E, '.howl/wiki')).includes('TOPSECRET'), 'symlinked document refused: ' + r.out);
    const C = repo(join(T, 'c'));
    put(join(C, 'a.py'), 'x = 1\n'); g(C, 'git add -A && git commit -qm init');
    ok(w(C, 'check').stdout === 'wiki: ok (no wiki)\n', 'no wiki: plain check is one ok line');
    put(join(C, 'a.py'), 'x = 2\n'); r = w(C, 'check', '--base', 'HEAD');
    ok(r.status === 1 && r.out.includes('changelog: CHANGELOG.md'), 'no wiki: --base runs the changelog rule');
    put(join(C, 'CHANGELOG.md'), '# Changelog\n'); r = w(C, 'check', '--base', 'HEAD');
    ok(r.status === 0 && r.last === 'wiki: ok (no wiki, changelog rule only)', 'no wiki: --base passes with CHANGELOG: ' + r.out);
    // hook
    g(Bd, 'git config core.hooksPath .hooks'); r = w(Bd, 'hook', '--apply');
    ok(r.status === 1 && r.out.includes('core.hooksPath is set') && !existsSync(join(Bd, '.hooks')) && !existsSync(join(Bd, '.git/hooks/pre-commit')), 'hook: hooksPath -> print only');
    const hf = join(A, '.git/hooks/pre-commit');
    r = w(A, 'hook'); ok(r.status === 0 && r.last.includes('would create .git/hooks/pre-commit') && !existsSync(hf), 'hook dry-run');
    r = w(A, 'hook', '--apply'); ok(r.status === 0 && read(hf).startsWith('#!/bin/sh\n# howl:wiki\n') && (statSync(hf).mode & 0o111) === 0o111, 'hook created 0755');
    ok(w(A, 'hook', '--apply').last.startsWith('wiki: hook up to date'), 'hook idempotent');
    put(hf, '#!/usr/bin/env node\n'); ok(w(A, 'hook', '--apply').status === 1 && read(hf) === '#!/usr/bin/env node\n', 'hook: non-shell left alone');
    put(hf, '#!/bin/bash\necho mine\n'); w(A, 'hook', '--apply');
    ok(read(hf) === '#!/bin/bash\n' + HOOK + 'echo mine\n', 'hook inserted after the shebang, rest kept');
    put(join(A, 'src/app.js'), 'let a = 4;\n'); g(A, 'git add src/app.js'); r = sh(A, 'git commit -qm blocked');
    ok(r.status !== 0 && (r.stdout + r.stderr).includes('changelog:'), 'real commit blocked: ' + r.stdout + r.stderr);
    put(join(A, 'CHANGELOG.md'), read(join(A, 'CHANGELOG.md')).replace('- tweak\n', '- tweak\n- tweak 2\n'));
    w(A, 'stamp', wk('architecture/index.html')); w(A, 'build'); r = sh(A, 'git add -A && git commit -qm accepted');
    ok(r.status === 0 && (r.stdout + r.stderr).includes('mine'), 'real commit accepted after changelog + stamp + build: ' + r.stdout + r.stderr);
  } catch (e) { console.log('wiki self-check FAIL: ' + e.message); return 1; } finally { rmSync(T, { recursive: true, force: true }); }
  console.log('wiki self-check: ok (' + n + ' checks: init, build twice identical, html over md, groups, legacy md, script block, data.js, images, stamp, '
    + 'check rules pass/fail, ‹…›, flow-doc stamp, no-wiki check, --staged main/worktree/merge/ignored .howl, hook create/insert/hooksPath, real commit blocked then accepted)');
  return 0;
}

function findRoot() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  for (let d = process.cwd(); ; d = dirname(d)) { if (isDir(join(d, '.howl'))) return d; if (dirname(d) === d) return null; }
}

function main(argv) {
  const [cmd, ...rest] = argv, o = { _: [] };
  if (cmd === '--self-check') return selfCheck();
  if (!cmd || cmd === '-h' || cmd === '--help') {
    const head = [];
    for (const l of read(fileURLToPath(import.meta.url)).split('\n').slice(1)) { if (!l.startsWith('//')) break; head.push(l.replace(/^\/\/ ?/, '')); }
    (cmd ? process.stdout : process.stderr).write(head.join('\n') + '\n');
    return cmd ? 0 : 2;
  }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (['--templates', '--project', '--lang', '--status', '--base'].includes(a)) { if (rest[i + 1] === undefined) throw new Usage(a + ' needs a value'); o[a.slice(2)] = rest[++i]; }
    else if (a === '--apply' || a === '--staged') o[a.slice(2)] = true;
    else if (a.startsWith('--')) throw new Usage('unknown option ' + a);
    else o._.push(a);
  }
  const root = findRoot();
  if (!root) throw new Usage('not inside a git repo or a folder holding .howl/');
  if (cmd === 'init') return init(root, o);
  if (cmd === 'build') return build(root);
  if (cmd === 'stamp') {
    if (!o._.length || (o.status && !['ok', 'draft'].includes(o.status))) throw new Usage('usage: stamp <page.html>... [--status ok|draft]');
    return stamp(root, o._, o.status);
  }
  if (cmd === 'check') { if (o.staged && o.base) throw new Usage('--staged and --base exclude each other'); return check(root, o); }
  if (cmd === 'hook') return hook(root, o.apply);
  throw new Usage('unknown command: ' + cmd + ' (try --help)');
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { process.stderr.write('wiki: ' + (e instanceof Usage ? e.message : e.stack) + '\n'); process.exitCode = 2; }
}
