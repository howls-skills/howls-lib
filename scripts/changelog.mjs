#!/usr/bin/env node
// changelog.mjs — Keep a Changelog helper on CHANGELOG.md of the current directory.
//   changelog.mjs init                                  create the file / add "## [Unreleased]" when missing
//   changelog.mjs add --type <type> --bullet "<text>"   add one bullet under [Unreleased] (creates it when missing)
//   changelog.mjs read-unreleased [--json]              print [Unreleased]; exit 1 when it is missing or empty
//   changelog.mjs cut <X.Y.Z> [--date YYYY-MM-DD]       [Unreleased] -> "## [X.Y.Z] - date", fresh empty [Unreleased],
//                                                       compare links updated when the file has them
//   changelog.mjs --self-check
// Options: --file <path> (default ./CHANGELOG.md).
// Types: feature|feat|added -> Added · change|changed|perf -> Changed · deprecate -> Deprecated ·
//        remove|removed -> Removed · fix|bugfix|fixed -> Fixed · security -> Security ·
//        internal|chore|refactor|test|ci|build|docs -> Internal (section names work too).
// Writing a file that is not tracked-and-clean in git keeps a <file>.bak first (git is the backup otherwise).
// Exit 0 ok · 1 nothing to read / cut, version already there · 2 bad call. Last line: "changelog: …".
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ORDER = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security', 'Internal'];
const TYPES = {
  feature: 'Added', feat: 'Added', added: 'Added', add: 'Added',
  change: 'Changed', changed: 'Changed', perf: 'Changed',
  deprecate: 'Deprecated', deprecated: 'Deprecated',
  remove: 'Removed', removed: 'Removed',
  fix: 'Fixed', bugfix: 'Fixed', fixed: 'Fixed', bug: 'Fixed',
  security: 'Security', sec: 'Security',
  internal: 'Internal', chore: 'Internal', refactor: 'Internal', test: 'Internal', ci: 'Internal', build: 'Internal', docs: 'Internal',
};
const HEADER = '# Changelog\n\nFormat: [Keep a Changelog](https://keepachangelog.com), [Semantic Versioning](https://semver.org).\n';
const UNREL = /^##\s+\[?unreleased\]?\s*$/i;
const LINKDEF = /^\[[^\]]+\]:\s*\S+/;

function fail(code, msg) { console.error('changelog: ' + msg); process.exit(code); }

// -> {start, end} line indexes of the [Unreleased] block (start = heading line), or null
function findUnreleased(lines) {
  const start = lines.findIndex((l) => UNREL.test(l));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/^##\s/.test(lines[end]) && !LINKDEF.test(lines[end])) end++;
  return { start, end };
}

// body lines -> {pre: [lines], sections: [{name, lines}]}
function splitSections(body) {
  const out = { pre: [], sections: [] };
  let cur = null;
  for (const l of body) {
    const m = l.match(/^###\s+(.+?)\s*$/);
    if (m) { cur = { name: m[1], lines: [] }; out.sections.push(cur); continue; }
    (cur ? cur.lines : out.pre).push(l);
  }
  const trim = (a) => { while (a.length && !a[0].trim()) a.shift(); while (a.length && !a.at(-1).trim()) a.pop(); return a; };
  trim(out.pre); out.sections.forEach((s) => trim(s.lines));
  return out;
}

function bulletsOf(lines) { // bullet + its indented continuation lines -> one string each
  const res = [];
  for (const l of lines) {
    if (/^[-*+]\s+/.test(l)) res.push(l.replace(/^[-*+]\s+/, ''));
    else if (l.trim() && res.length && /^\s/.test(l)) res[res.length - 1] += '\n' + l.trim();
    else if (l.trim()) res.push(l.trim());
  }
  return res;
}

export function readUnreleased(text) {
  const lines = text.split('\n');
  const u = findUnreleased(lines);
  if (!u) return { found: false, empty: true, bullets: 0, sections: {}, other: [], breaking: false, text: '' };
  const body = lines.slice(u.start + 1, u.end);
  const s = splitSections(body);
  const sections = {};
  for (const sec of s.sections) { const b = bulletsOf(sec.lines); if (b.length) sections[sec.name] = (sections[sec.name] || []).concat(b); }
  const other = bulletsOf(s.pre);
  const all = Object.values(sections).flat().concat(other);
  const bodyText = body.join('\n').trim();
  return { found: true, empty: all.length === 0, bullets: all.length, sections, other, breaking: /BREAKING/.test(bodyText), text: bodyText };
}

function renderUnreleased(heading, s) {
  const out = [heading, ''];
  if (s.pre.length) out.push(...s.pre, '');
  for (const sec of s.sections) out.push('### ' + sec.name, '', ...sec.lines, '');
  return out;
}

function insertUnreleased(lines) { // -> lines with an empty [Unreleased] block before the first "## " heading
  let at = lines.findIndex((l, i) => i > 0 && (/^##\s/.test(l) || LINKDEF.test(l)));
  if (at < 0) { at = lines.length; while (at > 0 && !lines[at - 1].trim()) at--; return [...lines.slice(0, at), '', '## [Unreleased]', '']; }
  return [...lines.slice(0, at), '## [Unreleased]', '', ...lines.slice(at)];
}

export function addBullet(text, section, bullet) {
  let lines = text.split('\n');
  let u = findUnreleased(lines);
  if (!u) { lines = insertUnreleased(lines); u = findUnreleased(lines); }
  const s = splitSections(lines.slice(u.start + 1, u.end));
  const item = '- ' + bullet.trim().split('\n').map((l, i) => (i ? '  ' + l.trim() : l)).join('\n');
  let sec = s.sections.find((x) => x.name.toLowerCase() === section.toLowerCase());
  if (!sec) {
    sec = { name: section, lines: [] };
    const rank = ORDER.indexOf(section);
    const before = s.sections.findIndex((x) => ORDER.indexOf(x.name) > rank);
    s.sections.splice(before < 0 ? s.sections.length : before, 0, sec);
  }
  sec.lines.push(item);
  return [...lines.slice(0, u.start), ...renderUnreleased(lines[u.start], s), ...lines.slice(u.end)].join('\n');
}

const prefixOf = (ref) => (ref.match(/^(.*?)\d+\.\d+\.\d+/) || [, 'v'])[1];

export function cutRelease(text, version, date) {
  let lines = text.split('\n');
  const u = findUnreleased(lines);
  if (!u || readUnreleased(text).empty) return { error: 'nothing in [Unreleased]' };
  const esc = version.replace(/[.+]/g, '\\$&');
  if (lines.some((l) => new RegExp('^##\\s+\\[?' + esc + '\\]?(\\s|$)').test(l))) return { error: 'version ' + version + ' already in the changelog' };
  lines.splice(u.start, 1, '## [Unreleased]', '', '## [' + version + '] - ' + date);
  let links = 'no compare links';
  const ui = lines.findIndex((l) => /^\[unreleased\]:\s*\S+/i.test(l));
  const cmp = /^(.*\/)([^/]+?)\.\.\.([^/\s]+)\s*$/;
  if (ui >= 0) {
    const url = lines[ui].replace(/^\[unreleased\]:\s*/i, '');
    const m = url.match(cmp);
    if (m) {
      const tag = prefixOf(m[2]) + version;
      lines.splice(ui, 1, '[Unreleased]: ' + m[1] + tag + '...' + m[3], '[' + version + ']: ' + m[1] + m[2] + '...' + tag);
      links = 'compare links updated';
    } else links = 'unreleased link is not a compare link: unchanged';
  } else {
    const vi = lines.findIndex((l) => /^\[\d+\.\d+\.\d+[^\]]*\]:\s*\S+/.test(l));
    const m = vi >= 0 && lines[vi].replace(/^\[[^\]]+\]:\s*/, '').match(cmp);
    if (m) {
      const tag = prefixOf(m[3]) + version;
      lines.splice(vi, 0, '[' + version + ']: ' + m[1] + m[3] + '...' + tag);
      links = 'compare link added';
    }
  }
  return { text: lines.join('\n'), links };
}

function backup(file) { // keep <file>.bak unless git already holds this exact content
  try {
    const dir = path.dirname(path.resolve(file)), base = path.basename(file);
    execFileSync('git', ['-C', dir, 'ls-files', '--error-unmatch', base], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'diff', '--quiet', 'HEAD', '--', base], { stdio: 'ignore' });
    return null;
  } catch { fs.copyFileSync(file, file + '.bak'); return file + '.bak'; }
}

function save(file, text, existed) {
  const bak = existed ? backup(file) : null;
  fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n');
  if (bak) console.log('backup: ' + bak);
}

function today() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }

function main(argv) {
  const opt = { file: 'CHANGELOG.md', args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--file', '--type', '--bullet', '--date'].includes(a)) { if (argv[i + 1] === undefined) fail(2, a + ' needs a value'); opt[a.slice(2)] = argv[++i]; }
    else if (a === '--json') opt.json = true;
    else if (a === '-h' || a === '--help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); return 0; }
    else if (a.startsWith('--')) fail(2, 'unknown option ' + a);
    else opt.args.push(a);
  }
  const [cmd, arg] = opt.args;
  const existed = fs.existsSync(opt.file);
  const text = existed ? fs.readFileSync(opt.file, 'utf8') : '';
  if (cmd === 'init') {
    if (existed && findUnreleased(text.split('\n'))) { console.log('changelog: ' + opt.file + ' already has [Unreleased]'); return 0; }
    save(opt.file, existed ? insertUnreleased(text.replace(/\n+$/, '').split('\n')).join('\n') : HEADER + '\n## [Unreleased]\n', existed);
    console.log('changelog: ' + (existed ? 'added [Unreleased] to ' : 'created ') + opt.file); return 0;
  }
  if (cmd === 'add') {
    const sec = opt.type && (TYPES[opt.type.toLowerCase()] || ORDER.find((o) => o.toLowerCase() === opt.type.toLowerCase()));
    if (!sec) fail(2, 'add needs --type (' + Object.keys(TYPES).join('|') + ')');
    if (!opt.bullet || !opt.bullet.trim()) fail(2, 'add needs --bullet "<text>"');
    save(opt.file, addBullet(existed ? text : HEADER, sec, opt.bullet), existed);
    console.log('changelog: added to [Unreleased] ### ' + sec); return 0;
  }
  if (cmd === 'read-unreleased') {
    const r = readUnreleased(text);
    const counts = Object.entries(r.sections).map(([k, v]) => k + ' ' + v.length).concat(r.other.length ? ['other ' + r.other.length] : []).join(', ');
    const summary = !r.found ? 'missing' : r.empty ? 'empty' : r.bullets + ' bullets (' + counts + ')' + (r.breaking ? ', BREAKING' : '');
    if (opt.json) console.log(JSON.stringify({ ...r, summary }, null, 2));
    else { if (r.text) console.log(r.text); console.log('unreleased: ' + summary); }
    return r.empty ? 1 : 0;
  }
  if (cmd === 'cut') {
    if (!arg || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(arg)) fail(2, 'cut needs a semver version X.Y.Z');
    const date = opt.date || today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(2, '--date must be YYYY-MM-DD');
    const r = cutRelease(text, arg, date);
    if (r.error) { console.log('changelog: blocked — ' + r.error); return 1; }
    save(opt.file, r.text, existed);
    console.log('changelog: cut ' + arg + ' (' + date + '), ' + r.links); return 0;
  }
  fail(2, 'usage: changelog.mjs init | add --type <t> --bullet "<text>" | read-unreleased [--json] | cut <X.Y.Z> [--date D] | --self-check');
}

function selfCheck() {
  const me = fileURLToPath(import.meta.url);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-'));
  const run = (...a) => spawnSync(process.execPath, [me, ...a], { cwd: d, encoding: 'utf8' });
  const f = path.join(d, 'CHANGELOG.md'), read = () => fs.readFileSync(f, 'utf8');
  const ok = (c, m) => { if (!c) { console.log('self-check: FAIL — ' + m); process.exit(1); } };
  try {
    ok(run('read-unreleased').status === 1, 'missing file reads as empty (exit 1)');
    ok(run('init').status === 0 && /## \[Unreleased\]/.test(read()), 'init creates the file');
    ok(run('add', '--type', 'bugfix', '--bullet', 'fix a').status === 0, 'add fix');
    ok(run('add', '--type', 'feature', '--bullet', 'feat b').status === 0, 'add feature');
    ok(run('add', '--type', 'fix', '--bullet', 'fix c').status === 0, 'add second fix');
    ok(run('add', '--type', 'nope', '--bullet', 'x').status === 2, 'unknown type -> 2');
    let t = read();
    ok(t.indexOf('### Added') < t.indexOf('### Fixed') && /- fix a\n- fix c/.test(t), 'section order + append: ' + t);
    const j = JSON.parse(run('read-unreleased', '--json').stdout);
    ok(j.bullets === 3 && j.sections.Fixed.length === 2 && !j.breaking, 'read json');
    ok(run('cut', '1.0.0', '--date', '2026-01-02').status === 0, 'cut 1.0.0');
    t = read();
    ok(/## \[Unreleased\]\n\n## \[1\.0\.0\] - 2026-01-02\n\n### Added/.test(t), 'cut layout: ' + t);
    ok(run('cut', '1.0.1').status === 1, 'cut with empty [Unreleased] -> 1');
    // repo without [Unreleased], with compare links
    fs.writeFileSync(f, '# Changelog\n\n## [1.1.0] - 2026-01-01\n\n### Fixed\n\n- old\n\n[Unreleased]: https://h/o/r/compare/v1.1.0...HEAD\n[1.1.0]: https://h/o/r/compare/v1.0.0...v1.1.0\n');
    ok(run('read-unreleased').status === 1, 'no [Unreleased] -> 1');
    ok(run('add', '--type', 'Removed', '--bullet', 'BREAKING: drop x\nsecond line').status === 0, 'add without [Unreleased]');
    t = read();
    ok(/# Changelog\n\n## \[Unreleased\]\n\n### Removed\n\n- BREAKING: drop x\n  second line\n\n## \[1\.1\.0\]/.test(t), 'inserted [Unreleased]: ' + t);
    ok(fs.existsSync(f + '.bak'), 'untracked file keeps .bak');
    ok(JSON.parse(run('read-unreleased', '--json').stdout).breaking, 'BREAKING seen');
    ok(run('cut', '1.1.0').status === 1, 'existing version -> 1');
    ok(run('cut', '2.0.0', '--date', '2026-02-03').status === 0, 'cut 2.0.0');
    t = read();
    ok(t.includes('[Unreleased]: https://h/o/r/compare/v2.0.0...HEAD\n[2.0.0]: https://h/o/r/compare/v1.1.0...v2.0.0\n[1.1.0]'), 'compare links: ' + t);
    // only version links (no [Unreleased] link), GitLab style, no v prefix
    fs.writeFileSync(f, '# C\n\n## [Unreleased]\n- loose bullet\n\n## [0.1.0] - 2026-01-01\n- a\n\n[0.1.0]: https://g/o/r/-/compare/0.0.1...0.1.0\n');
    ok(JSON.parse(run('read-unreleased', '--json').stdout).other.length === 1, 'bullet outside a section counts');
    ok(run('add', '--type', 'chore', '--bullet', 'ci tweak').status === 0 && run('add', '--type', 'perf', '--bullet', 'faster').status === 0, 'add chore + perf');
    ok(/### Changed\n\n- faster\n\n### Internal\n\n- ci tweak/.test(read()), 'chore -> Internal (last), perf stays Changed: ' + read());
    ok(run('cut', '0.2.0', '--date', '2026-03-04').status === 0, 'cut 0.2.0');
    ok(read().includes('[0.2.0]: https://g/o/r/-/compare/0.1.0...0.2.0\n[0.1.0]'), 'version link added: ' + read());
    ok(run('cut', 'x.y').status === 2, 'bad version -> 2');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  console.log('self-check: ok (init, add order/append, read json, cut + empty/duplicate, missing [Unreleased], compare links GitHub/GitLab, Internal section)');
  return 0;
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) process.exit(process.argv[2] === '--self-check' ? selfCheck() : main(process.argv.slice(2)));
