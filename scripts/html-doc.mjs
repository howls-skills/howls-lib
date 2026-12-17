#!/usr/bin/env node
// html-doc.mjs — tài liệu HTML cho người đọc của bộ howls: bọc body bằng assets/doc-shell.html, đọc/ghi meta howl:*.
//   html-doc.mjs new <body-template.html|-> <dest.html> [KEY=VALUE ...] [--lang vi] [--apply]
//       body từ file hoặc stdin ('-'); {{KEY}} thay bằng VALUE nguyên văn (đã escape & " < >); các dòng <meta name="howl:..." content="...">
//       ở đầu body chuyển lên <head>; <title> lấy từ chữ của <h1> đầu tiên. Không --apply: chỉ in đích + số byte.
//       Không bao giờ ghi đè đích đã có (thoát 1); tạo thư mục cha khi thiếu.
//   html-doc.mjs meta get <file> <key>           in content của <meta name="howl:<key>">; .md cũ: "key: value" frontmatter
//   html-doc.mjs meta set <file> <key> <value>   sửa đúng giá trị content (thêm dòng meta trước </head> khi thiếu);
//                                                .md cũ: sửa / thêm "key: value" trong frontmatter
//   html-doc.mjs --self-check
// Import được: wrap(body, {lang}) · fill(text, {KEY: VALUE}) · getMeta(text, key) · setMeta(text, key, value)
// (text bắt đầu bằng "---" là Markdown có frontmatter, còn lại là HTML). Dòng cuối là tóm tắt.
// Thoát 0 xong · 1 đích đã có / meta không có / file thiếu </head> hoặc frontmatter · 2 sai tham số / thiếu file.
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHELL = new URL('../assets/doc-shell.html', import.meta.url);
const META_LINE = /^[ \t]*<meta\s+name="howl:[^"]*"\s+content="[^"]*"\s*\/?>[ \t]*$/;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const reKey = (k) => k.replace(/[.*+?^(){}$|[\]\\]/g, '\\$&');
const isMd = (text) => /^---\r?\n/.test(text);
const LEFT = /\{\{[A-Za-z0-9_]+\}\}/g;

export class MetaError extends Error {}

// fill(text, {KEY: VALUE}) → mọi {{KEY}} thay bằng VALUE nguyên văn (không escape, không diễn giải $)
export function fill(text, kv) {
  for (const [k, v] of Object.entries(kv)) text = text.split('{{' + k + '}}').join(v);
  return text;
}

// wrap(body, {lang}) → trang HTML hoàn chỉnh từ doc-shell.html
export function wrap(body, { lang = 'vi' } = {}) {
  const lines = body.split('\n'), meta = [];
  while (lines.length && (META_LINE.test(lines[0].replace(/\r$/, '')) || (meta.length && !lines[0].trim()))) {
    const l = lines.shift().replace(/\r$/, '').trim();
    if (l) meta.push(l);
  }
  while (lines.length && !lines[0].trim()) lines.shift();
  const rest = lines.join('\n').replace(/\s+$/, '');
  const h1 = rest.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = h1 ? h1[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '';
  const vals = { LANG: esc(lang), TITLE: title, BODY: rest };
  return readFileSync(SHELL, 'utf8')
    .replace(/\{\{META\}\}\n|\{\{(LANG|TITLE|BODY)\}\}/g, (_, k) => (k ? vals[k] : meta.map((l) => l + '\n').join(''))); // một lượt: giá trị chèn vào không bị thay tiếp
}

// fmRange(text) → [start, end] of the frontmatter lines (between the two "---"), or null
const fmRange = (text) => {
  const m = text.match(/^---\r?\n(?:[\s\S]*?\r?\n)?(---)[ \t]*(?:\r?\n|$)/);
  return m && [m[0].indexOf('\n') + 1, m[0].lastIndexOf('---')];
};
const headEnd = (text) => { const i = text.search(/<\/head>/i); return i < 0 ? text.length : i; };
const htmlMeta = (text, key) => {
  const re = new RegExp('<meta\\s+name="howl:' + reKey(key) + '"\\s+content="([^"]*)"', 'i');
  const m = re.exec(text.slice(0, headEnd(text)));
  return m && { start: m.index + m[0].length - m[1].length - 1, value: m[1] };
};
const fmLine = (text, key) => {
  const r = fmRange(text); if (!r) return null;
  const re = new RegExp('^(' + reKey(key) + ':[ \\t]*)(.*?)[ \\t]*\\r?$', 'm');
  const m = re.exec(text.slice(r[0], r[1]));
  return m && { start: r[0] + m.index + m[1].length, len: m[2].length, value: m[2] };
};

// getMeta(text, key) → string | null
export function getMeta(text, key) {
  if (isMd(text)) { const m = fmLine(text, key); return m ? m.value.replace(/^(["'])(.*)\1$/, '$2') : null; }
  const m = htmlMeta(text, key); return m ? unesc(m.value) : null;
}

// setMeta(text, key, value) → {text, status: 'updated'|'inserted'|'unchanged'}; MetaError khi không có chỗ ghi
export function setMeta(text, key, value) {
  value = String(value);
  if (/[\r\n]/.test(value) || !key || /[\s"<>:]/.test(key)) throw new MetaError('key/value must be one line, key without spaces, quotes or colons');
  if (isMd(text)) {
    const r = fmRange(text);
    if (!r) throw new MetaError('unterminated frontmatter');
    const m = fmLine(text, key);
    if (m) return m.value === value ? { text, status: 'unchanged' } : { text: text.slice(0, m.start) + value + text.slice(m.start + m.len), status: 'updated' };
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    return { text: text.slice(0, r[1]) + key + ': ' + value + nl + text.slice(r[1]), status: 'inserted' };
  }
  const m = htmlMeta(text, key), v = esc(value);
  if (m) return m.value === v ? { text, status: 'unchanged' } : { text: text.slice(0, m.start) + v + text.slice(m.start + m.value.length), status: 'updated' };
  const i = text.search(/<\/head>/i);
  if (i < 0) throw new MetaError('no </head> and no frontmatter to write into');
  return { text: text.slice(0, i) + '<meta name="howl:' + key + '" content="' + v + '">\n' + text.slice(i), status: 'inserted' };
}

// cmdNew → {code, msg}
function cmdNew(src, dest, kv, lang, apply) {
  if (existsSync(dest)) return { code: 1, msg: 'html-doc: ' + dest + ' exists — not overwritten' };
  // CLI values are plain text: escaped so a " or < cannot break an attribute or inject markup
  const out = wrap(fill(readFileSync(src === '-' ? 0 : src, 'utf8'), Object.fromEntries(Object.entries(kv).map(([k, v]) => [k, esc(v)]))), { lang });
  const n = Buffer.byteLength(out), left = (out.match(LEFT) || []).length;
  if (!apply) return { code: 0, msg: 'html-doc: would write ' + dest + ' (' + n + ' bytes, ' + left + ' placeholders left) — add --apply to write' };
  mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, out, { flag: 'wx' });
  return { code: 0, msg: 'html-doc: wrote ' + dest + ' (' + n + ' bytes, ' + left + ' placeholders left)' };
}

function selfCheck() {
  const me = fileURLToPath(import.meta.url), dir = mkdtempSync(join(tmpdir(), 'html-doc-'));
  const eq = (a, b, m) => { if (a !== b) { console.log('html-doc self-check FAIL (' + m + '):\n got: ' + JSON.stringify(a) + '\nwant: ' + JSON.stringify(b)); rmSync(dir, { recursive: true, force: true }); process.exit(1); } };
  const run = (args, input) => spawnSync(process.execPath, [me, ...args], { cwd: dir, input, encoding: 'utf8' });
  const last = (r) => r.stdout.trim().split('\n').pop();
  const read = (f) => readFileSync(join(dir, f), 'utf8');
  try {
    writeFileSync(join(dir, 'b.html'), '<meta name="howl:status" content="draft">\n<meta name="howl:slug" content="{{SLUG}}">\n\n<h1>SRS <code>{{SLUG}}</code> &amp; co</h1>\n<p>$& {{X}} {{LEFT}}</p>\n');
    let r = run(['new', 'b.html', 'out/d/x.html', 'SLUG=login-otp', 'X=$1&<b>']);
    eq(r.status, 0, 'dry-run exit'); eq(existsSync(join(dir, 'out')), false, 'dry-run wrote nothing');
    eq(/^html-doc: would write out\/d\/x\.html \(\d+ bytes, 1 placeholders left\) — add --apply to write$/.test(last(r)), true, 'dry-run summary');
    r = run(['new', 'b.html', 'out/d/x.html', 'SLUG=login-otp', 'X=$1&<b>', '--lang', 'en', '--apply']);
    eq(r.status, 0, 'apply exit'); eq(last(r).startsWith('html-doc: wrote out/d/x.html ('), true, 'apply summary');
    const html = read('out/d/x.html');
    eq(html.includes('<html lang="en">'), true, 'lang');
    eq(html.includes('<title>SRS login-otp &amp; co</title>'), true, 'title from h1');
    eq(/<meta name="howl:status" content="draft">\n<meta name="howl:slug" content="login-otp">\n<title>/.test(html), true, 'meta moved to head');
    eq(html.split('<main>')[1].includes('howl:'), false, 'meta left the body');
    eq(html.includes('<p>$& $1&amp;&lt;b&gt; {{LEFT}}</p>'), true, 'literal fill, value escaped');
    eq(/\{\{(BODY|META|TITLE|LANG)\}\}/.test(html), false, 'shell filled');
    const mt = '<meta name="howl:title" content="{{BODY}} {{TITLE}} {{META}}">', wr = wrap(mt + '\n<h1>T {{BODY}}</h1>');
    eq(wr.includes(mt) && wr.split('<h1>').length === 2 && wr.includes('<title>T {{BODY}}</title>'), true, 'placeholders inside values stay text');
    r = run(['new', 'b.html', 'out/d/x.html', '--apply']);
    eq(r.status, 1, 'no-overwrite exit'); eq(last(r), 'html-doc: out/d/x.html exists — not overwritten', 'no-overwrite msg');
    eq(read('out/d/x.html'), html, 'untouched');
    r = run(['new', '-', 's.html', '--apply'], '<h1>From <em>stdin</em></h1>\n');
    eq(r.status, 0, 'stdin exit');
    const s = read('s.html');
    eq(s.includes('<title>From stdin</title>') && s.includes('<html lang="vi">') && !/\n\n<title>/.test(s), true, 'stdin + default lang + no empty meta line');
    eq(run(['new', 'nope.html', 'z.html']).status, 2, 'missing body');
    eq(run(['new', 'b.html', 'z.html', 'oops']).status, 2, 'bad KEY=VALUE');
    // meta html
    eq(run(['meta', 'get', 'out/d/x.html', 'slug']).stdout, 'login-otp\n', 'get html');
    eq(run(['meta', 'get', 'out/d/x.html', 'nope']).status, 1, 'get absent');
    r = run(['meta', 'set', 'out/d/x.html', 'status', 'a&b "c" <d>']);
    eq(r.status + ' ' + last(r), '0 html-doc: out/d/x.html status updated', 'set html update');
    eq(read('out/d/x.html'), html.replace('content="draft"', 'content="a&amp;b &quot;c&quot; &lt;d&gt;"'), 'only the value bytes changed');
    eq(run(['meta', 'get', 'out/d/x.html', 'status']).stdout, 'a&b "c" <d>\n', 'get unescapes');
    eq(last(run(['meta', 'set', 'out/d/x.html', 'verified_sha', 'abc123'])), 'html-doc: out/d/x.html verified_sha inserted', 'set html insert');
    eq(/<meta name="howl:verified_sha" content="abc123">\n<\/head>/.test(read('out/d/x.html')), true, 'inserted before </head>');
    eq(last(run(['meta', 'set', 'out/d/x.html', 'verified_sha', 'abc123'])), 'html-doc: out/d/x.html verified_sha unchanged', 'set idempotent');
    // meta md legacy
    writeFileSync(join(dir, 'l.md'), '---\r\nslug: "old"\r\nstatus: draft\r\n---\r\n# T\r\nstatus: body\r\n');
    eq(run(['meta', 'get', 'l.md', 'slug']).stdout, 'old\n', 'get md (quotes stripped)');
    eq(run(['meta', 'get', 'l.md', 'verified_sha']).status, 1, 'get md absent');
    run(['meta', 'set', 'l.md', 'status', 'approved']); run(['meta', 'set', 'l.md', 'verified_sha', 'f00']);
    eq(read('l.md'), '---\r\nslug: "old"\r\nstatus: approved\r\nverified_sha: f00\r\n---\r\n# T\r\nstatus: body\r\n', 'set md update + insert');
    writeFileSync(join(dir, 'n.md'), '# no frontmatter\n');
    eq(run(['meta', 'set', 'n.md', 'status', 'x']).status, 1, 'set without frontmatter/head');
    eq(run(['meta', 'set', 'l.md', 'status', 'a\nb']).status, 2, 'multi-line value');
    eq(getMeta(setMeta('<head>\n</head>', 'k', 'v').text, 'k'), 'v', 'import API');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  console.log('html-doc self-check: ok (new dry-run/--apply/no-overwrite/stdin/--lang, literal fill, title from h1, meta moved, meta get/set html + md legacy)');
}

function main(args) {
  const die = (msg) => { process.stderr.write('html-doc: ' + msg + '\n'); process.exit(2); };
  const usage = () => readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 13).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n';
  if (args[0] === '--self-check') return selfCheck();
  if (!args.length || args[0] === '-h' || args[0] === '--help') { (args.length ? process.stdout : process.stderr).write(usage()); process.exit(args.length ? 0 : 2); }
  if (args[0] === 'new') {
    let lang = 'vi', apply = false; const pos = [], kv = {};
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (a === '--apply') apply = true;
      else if (a === '--lang') { lang = args[++i]; if (!lang) die('--lang needs a value'); }
      else if (pos.length < 2) pos.push(a);
      else if (a.indexOf('=') > 0) kv[a.slice(0, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
      else die('expected KEY=VALUE, got: ' + a);
    }
    if (pos.length < 2) die('usage: new <body-template.html|-> <dest.html> [KEY=VALUE ...] [--lang vi] [--apply]');
    if (pos[0] !== '-' && !existsSync(pos[0])) die('body template not found: ' + pos[0]);
    const r = cmdNew(pos[0], pos[1], kv, lang, apply);
    console.log(r.msg); process.exit(r.code);
  }
  if (args[0] === 'meta') {
    const [, sub, f, key, value] = args;
    if (!((sub === 'get' && args.length === 4) || (sub === 'set' && args.length === 5)) || !key) die('usage: meta get <file> <key> | meta set <file> <key> <value>');
    if (!existsSync(f)) die('file not found: ' + f);
    const text = readFileSync(f, 'utf8');
    if (sub === 'get') {
      const v = getMeta(text, key);
      if (v === null) { process.stderr.write('html-doc: ' + key + ' not set in ' + f + '\n'); process.exit(1); }
      console.log(v); return;
    }
    let r;
    try { r = setMeta(text, key, value); } catch (e) {
      if (!(e instanceof MetaError)) throw e;
      console.log('html-doc: ' + f + ': ' + e.message); process.exit(/one line/.test(e.message) ? 2 : 1);
    }
    if (r.status !== 'unchanged') writeFileSync(f, r.text);
    console.log('html-doc: ' + f + ' ' + key + ' ' + r.status); return;
  }
  die('unknown command: ' + args[0] + ' (try --help)');
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
