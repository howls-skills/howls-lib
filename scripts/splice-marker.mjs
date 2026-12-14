#!/usr/bin/env node
// splice-marker.mjs — replace or insert one managed block between <!-- NAME --> and <!-- /NAME --> lines.
//   splice-marker.mjs <file> --block FILE|- [--marker NAME] [--title LINE] [--ignore REGEX] [--apply]
//   splice-marker.mjs <file> --get [--marker NAME]      print the current block (markers included)
//   splice-marker.mjs --self-check
// NAME defaults to howl:context. The block must start with the open marker line and end with the close marker line.
// States (marker lines counted by exact match):
//   file absent            → created          (--title line, blank line, block; or the block alone)
//   no markers             → block appended   (newline ensured, one blank line, block)
//   one pair, in order     → block up to date (equal after dropping lines matching --ignore) | block refreshed
//   anything else          → unbalanced markers — fix by hand (exit 1, nothing written)
// Bytes outside the markers never change. Prints a unified diff of the change, then "<file>: <status>" last
// ("(plan)" appended without --apply). Exit 0 ok · 1 unbalanced markers / --get without a block · 2 bad args.
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const die = (msg, code = 2) => { process.stderr.write(`splice-marker: ${msg}\n`); process.exit(code); };
const markers = (name) => [`<!-- ${name} -->`, `<!-- /${name} -->`];

// locate(text, name) → {state, start, end} with start/end the char range of the block (close line without its newline)
export function locate(text, name) {
  const [open, close] = markers(name);
  const opens = [], closes = [];
  let pos = 0;
  for (const line of text.split('\n')) {
    const bare = line.replace(/\r$/, '');
    if (bare === open) opens.push(pos);
    if (bare === close) closes.push(pos + bare.length);
    pos += line.length + 1;
  }
  if (!opens.length && !closes.length) return { state: 'none' };
  if (opens.length === 1 && closes.length === 1 && opens[0] < closes[0]) return { state: 'pair', start: opens[0], end: closes[0] };
  return { state: 'unbalanced' };
}

// splice(old|null, block, opts) → {status, text}; text null when nothing is written
export function splice(old, block, { name = 'howl:context', title = '', ignore = null } = {}) {
  block = block.replace(/\n+$/, '');
  if (old === null) return { status: 'created', text: (title ? `${title}\n\n` : '') + block + '\n' };
  const at = locate(old, name);
  if (at.state === 'none') return { status: 'block appended', text: old + (old && !old.endsWith('\n') ? '\n' : '') + '\n' + block + '\n' };
  if (at.state === 'unbalanced') return { status: 'unbalanced markers — fix by hand', text: null };
  const cur = old.slice(at.start, at.end);
  const norm = (s) => s.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => !(ignore && ignore.test(l))).join('\n');
  if (norm(cur) === norm(block)) return { status: 'block up to date', text: null };
  return { status: 'block refreshed', text: old.slice(0, at.start) + block + old.slice(at.end) };
}

function diff(label, a, b) {
  const dir = mkdtempSync(join(tmpdir(), 'splice-'));
  try {
    writeFileSync(join(dir, 'a'), a); writeFileSync(join(dir, 'b'), b);
    const r = spawnSync('diff', ['-u', '--label', `a/${label}`, '--label', `b/${label}`, join(dir, 'a'), join(dir, 'b')], { encoding: 'utf8' });
    return r.error ? b : r.stdout;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function selfCheck() {
  const B = '<!-- howl:context -->\n<!-- gen 2026-01-01 -->\nbody\n<!-- /howl:context -->';
  const B2 = B.replace('2026-01-01', '2026-02-02');
  const ign = /^<!-- gen /;
  const eq = (a, b, m) => { if (a !== b) { console.log(`fail: ${m}\n got: ${JSON.stringify(a)}\nwant: ${JSON.stringify(b)}`); process.exit(1); } };
  let r = splice(null, B, { title: '# t' });
  eq(r.status, 'created', 'created'); eq(r.text, `# t\n\n${B}\n`, 'created text');
  r = splice('# x\r\nkeep', B); eq(r.status, 'block appended', 'append'); eq(r.text, `# x\r\nkeep\n\n${B}\n`, 'append keeps bytes');
  const doc = `# x\r\npre\n${B}\npost  \n`;
  r = splice(doc, B2, { ignore: ign }); eq(r.status, 'block up to date', 'provenance ignored'); eq(r.text, null, 'no write');
  r = splice(doc, B2.replace('body', 'new'), { ignore: ign });
  eq(r.status, 'block refreshed', 'refresh'); eq(r.text, doc.replace(B, B2.replace('body', 'new')), 'refresh keeps outside bytes');
  eq(splice(r.text, B2.replace('body', 'new'), { ignore: ign }).status, 'block up to date', 'idempotent');
  eq(splice(`${B}\n${B}\n`, B).status, 'unbalanced markers — fix by hand', 'two pairs');
  eq(splice('<!-- /howl:context -->\n<!-- howl:context -->\n', B).status, 'unbalanced markers — fix by hand', 'reversed');
  eq(splice('a\n<!-- x -->\nb\n<!-- /x -->\n', '<!-- x -->\nc\n<!-- /x -->', { name: 'x' }).text, 'a\n<!-- x -->\nc\n<!-- /x -->\n', '--marker');
  console.log('self-check: ok (created, appended, up to date ignoring provenance, refreshed, idempotent, unbalanced, CRLF kept, --marker)');
}

const args = process.argv.slice(2);
if (args[0] === '--self-check') { selfCheck(); process.exit(0); }
if (!args.length || args[0] === '-h' || args[0] === '--help') {
  process.stdout.write(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 13).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n');
  process.exit(args.length ? 0 : 2);
}
const opt = { name: 'howl:context', title: '', ignore: null, block: null, get: false, apply: false };
let target = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i], val = () => (i + 1 < args.length ? args[++i] : die(`${a} needs a value`));
  if (a === '--block') opt.block = val();
  else if (a === '--marker') opt.name = val();
  else if (a === '--title') opt.title = val();
  else if (a === '--ignore') { const v = val(); try { opt.ignore = new RegExp(v); } catch { die(`bad --ignore regex: ${v}`); } }
  else if (a === '--get') opt.get = true;
  else if (a === '--apply') opt.apply = true;
  else if (a.startsWith('-')) die(`unknown option ${a}`);
  else if (target) die('one file only'); else target = a;
}
if (!target) die('missing <file>');
const old = existsSync(target) ? readFileSync(target, 'utf8') : null;
if (opt.get) {
  const at = old === null ? { state: 'none' } : locate(old, opt.name);
  if (at.state !== 'pair') die(`${target}: ${old === null ? 'file absent' : at.state === 'none' ? 'no block' : 'unbalanced markers'}`, 1);
  process.stdout.write(old.slice(at.start, at.end) + '\n');
  process.exit(0);
}
if (opt.block === null) die('need --block FILE|- or --get');
const block = readFileSync(opt.block === '-' ? 0 : opt.block, 'utf8');
const [open, close] = markers(opt.name);
const lines = block.replace(/\n+$/, '').split('\n');
if (lines[0] !== open || lines.at(-1) !== close) die(`block must start with "${open}" and end with "${close}"`);
const r = splice(old, block, opt);
if (r.text !== null) {
  process.stdout.write(diff(target, old ?? '', r.text));
  if (opt.apply) writeFileSync(target, r.text);
}
console.log(`${target}: ${r.status}${r.text !== null && !opt.apply ? ' (plan)' : ''}`);
process.exit(r.status.startsWith('unbalanced') ? 1 : 0);
