#!/usr/bin/env node
// c1-gate.mjs — cổng C1 (branch coverage ≥ 90%) trên các file nguồn đã đổi của task
// (dev-implement references/coverage.md §2). Đọc lcov.info, coverage-summary.json (Jest/Vitest/c8),
// coverage.json (coverage.py), jacoco.xml; định dạng khác ⇒ pending. Chỉ đọc.
//   c1-gate.mjs --base <sha> [--report <file>] [--dir <repo>] [--threshold 90] [--cmd "<lệnh đo>"]
//   c1-gate.mjs --self-check
// In: "COVERAGE: … branches h/t = n% on k changed files ✓|✗" | "C1: n/a (…)" | "C1: pending (…)",
// rồi nhánh chưa phủ (lcov) hoặc số theo file. Thoát 0 đạt / n/a · 1 dưới cổng / pending · 2 sai tham số.
import { existsSync, readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const SRC = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|py|java|kt|kts|scala|go|rs|cs|php|rb|c|cc|cpp|h|hpp|swift)$/;
const NOT_SRC = [
  /(^|\/)(__tests__|__mocks__|__fixtures__|fixtures?|testdata|src\/test)\//, /\.(test|spec)\.[^/]+$/,
  /(^|\/)test_[^/]+\.py$/, /_test\.(py|go)$/, /Tests?\.(java|kt|cs)$/, /_spec\.rb$/,
  /(^|\/)(vendor|node_modules|third_party|dist|build|target|coverage|generated|__generated__)\//,
  /\.d\.ts$/, /\.(gen|generated|pb)\.[^/]+$/, /(^|\/)[^/]*\.config\.[^/]+$/, /(^|\/)\.[^/]+rc\.[^/]+$/,
];
export const isSource = (f) => SRC.test(f) && !NOT_SRC.some((re) => re.test(f));

export function changedFiles(dir, base) {
  const tracked = git(dir, 'diff', '--name-only', '--diff-filter=d', base).split('\n');
  const fresh = git(dir, 'ls-files', '--others', '--exclude-standard').split('\n');
  return [...new Set([...tracked, ...fresh].filter(Boolean))];
}

// → [{path, hit, total, missed: [line…]}]; path như trong báo cáo.
export function parseReport(file) {
  const text = readFileSync(file, 'utf8'), out = [];
  if (/^(TN|SF):/m.test(text)) { // lcov
    let cur;
    for (const l of text.split('\n')) {
      if (l.startsWith('SF:')) out.push(cur = { path: l.slice(3).trim(), hit: 0, total: 0, missed: [] });
      else if (cur && l.startsWith('BRDA:')) {
        const [line, , , taken] = l.slice(5).split(',');
        cur.total++; if (taken !== '-' && Number(taken) > 0) cur.hit++; else cur.missed.push(Number(line));
      }
    }
    for (const f of out) f.missed = [...new Set(f.missed)];
    return out;
  }
  if (/^\s*</.test(text)) { // jacoco
    if (!/<report\b/.test(text)) return null;
    for (const pk of text.matchAll(/<package name="([^"]*)">([\s\S]*?)<\/package>/g))
      for (const sf of pk[2].matchAll(/<sourcefile name="([^"]*)">([\s\S]*?)<\/sourcefile>/g)) {
        const c = sf[2].match(/<counter type="BRANCH" missed="(\d+)" covered="(\d+)"\/>/);
        const [m, h] = c ? [Number(c[1]), Number(c[2])] : [0, 0];
        out.push({ path: (pk[1] ? pk[1] + '/' : '') + sf[1], hit: h, total: m + h, missed: [] });
      }
    return out;
  }
  let j; try { j = JSON.parse(text); } catch { return null; }
  if (j.files && j.meta) { // coverage.py
    for (const [p, v] of Object.entries(j.files)) out.push({ path: p, hit: v.summary.covered_branches || 0, total: v.summary.num_branches || 0, missed: (v.missing_branches || []).map((b) => b[0]) });
    return out;
  }
  if (j.total && j.total.branches) { // istanbul json-summary
    for (const [p, v] of Object.entries(j)) if (p !== 'total') out.push({ path: p, hit: v.branches.covered, total: v.branches.total, missed: [] });
    return out;
  }
  return null;
}

const REPORTS = ['coverage/lcov.info', 'lcov.info', 'coverage/coverage-summary.json', 'coverage.json',
  'target/site/jacoco/jacoco.xml', 'build/reports/jacoco/test/jacocoTestReport.xml'];

// ponytail: khớp đường dẫn bằng hậu tố theo đoạn; hai file cùng hậu tố ở hai gói khác nhau có thể nhầm.
function match(entries, root, f) {
  const abs = join(root, f);
  return entries.find((e) => {
    const p = e.path.replace(/^\.\//, '');
    return (isAbsolute(p) ? p === abs : (p === f || f.endsWith('/' + p) || p.endsWith('/' + f)));
  });
}

export function gate({ dir = '.', base, report, threshold = 90, cmd }) {
  const root = git(dir, 'rev-parse', '--show-toplevel').trim();
  git(root, 'rev-parse', '--verify', base + '^{commit}');
  const scope = changedFiles(root, base).filter(isSource);
  const lines = [];
  if (!scope.length) return { code: 0, lines: ['C1: n/a (no source in scope)'] };
  const rep = report ? resolve(report) : REPORTS.map((r) => join(resolve(dir), r)).find(existsSync) || REPORTS.map((r) => join(root, r)).find(existsSync);
  if (!rep || !existsSync(rep)) return { code: 1, lines: ['C1: pending (no coverage report — run the coverage command first)'] };
  const entries = parseReport(rep);
  if (!entries) return { code: 1, lines: ['C1: pending (unsupported report ' + relative(root, rep) + ')'] };
  let hit = 0, total = 0, k = 0; const absent = [], detail = [];
  for (const f of scope) {
    const e = match(entries, root, f);
    if (!e) { absent.push(f); continue; }
    if (!e.total) continue;
    k++; hit += e.hit; total += e.total;
    if (e.hit < e.total) detail.push(...(e.missed.length ? e.missed.map((n) => '  ' + f + ':' + n + ' — branch outcome never taken') : ['  ' + f + ' — ' + e.hit + '/' + e.total + ' branches']));
  }
  if (!total) {
    lines.push('C1: n/a (no branches in ' + (scope.length - absent.length) + ' changed source files)');
  } else {
    const pct = Math.floor((hit / total) * 1000) / 10, ok = pct >= threshold;
    lines.push('COVERAGE: ' + (cmd || relative(root, rep)) + ' · branches ' + hit + '/' + total + ' = ' + pct + '% on ' + k + ' changed files ' + (ok ? '✓' : '✗ (gate ' + threshold + '%)'));
    lines.push(...detail);
    if (!ok) { for (const f of absent) lines.push('  not in report: ' + f); return { code: 1, lines }; }
  }
  for (const f of absent) lines.push('  not in report: ' + f + ' (never loaded by a test?)');
  return { code: 0, lines };
}

function selfCheck() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'c1-gate-')));
  const w = (p, t) => { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), t); };
  const sh = (...a) => git(d, ...a);
  const eq = (a, b, m) => { if (a !== b) throw new Error(m + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); };
  try {
    sh('init', '-q'); sh('config', 'user.email', 'x@x'); sh('config', 'user.name', 'x');
    w('src/a.js', 'x'); w('README.md', 'x'); sh('add', '.'); sh('commit', '-qm', 'base');
    const base = sh('rev-parse', 'HEAD').trim();
    eq(gate({ dir: d, base }).lines[0], 'C1: n/a (no source in scope)', 'no change');
    w('src/a.js', 'y'); w('src/b.ts', 'y'); w('src/a.test.js', 'y'); w('jest.config.js', 'y'); w('src/new.py', 'y');
    eq(gate({ dir: d, base }).lines[0].startsWith('C1: pending (no coverage report'), true, 'no report');
    w('coverage/lcov.info', 'TN:\nSF:' + join(d, 'src/a.js') + '\nBRDA:3,0,0,1\nBRDA:3,0,1,0\nBRDA:7,1,0,-\nBRDA:7,1,1,2\nend_of_record\nSF:src/b.ts\nBRDA:1,0,0,1\nBRDA:1,0,1,1\nend_of_record\nSF:src/a.test.js\nBRDA:1,0,0,0\nend_of_record\n');
    let r = gate({ dir: d, base });
    eq(r.code, 1, 'lcov below'); eq(r.lines[0], 'COVERAGE: coverage/lcov.info · branches 4/6 = 66.6% on 2 changed files ✗ (gate 90%)', 'lcov line');
    eq(r.lines[1], '  src/a.js:3 — branch outcome never taken', 'missed 3'); eq(r.lines.at(-1), '  not in report: src/new.py', 'absent');
    w('cov.json', JSON.stringify({ meta: {}, files: { 'src/new.py': { summary: { covered_branches: 9, num_branches: 10 }, missing_branches: [[4, 6]] } } }));
    r = gate({ dir: d, base, report: join(d, 'cov.json'), cmd: 'pytest --cov' });
    eq(r.code, 0, 'py pass'); eq(r.lines[0], 'COVERAGE: pytest --cov · branches 9/10 = 90% on 1 changed files ✓', 'py line');
    w('s.json', JSON.stringify({ total: { branches: {} }, [join(d, 'src/b.ts')]: { branches: { total: 0, covered: 0 } } }));
    eq(gate({ dir: d, base, report: join(d, 's.json') }).lines[0].startsWith('C1: n/a (no branches'), true, 'summary 0 branches');
    w('j.xml', '<?xml version="1.0"?><report name="x"><package name="src"><sourcefile name="a.js"><counter type="BRANCH" missed="0" covered="4"/></sourcefile></package></report>');
    eq(gate({ dir: d, base, report: join(d, 'j.xml') }).code, 0, 'jacoco');
    w('cover.out', 'mode: set\n');
    eq(gate({ dir: d, base, report: join(d, 'cover.out') }).lines[0], 'C1: pending (unsupported report cover.out)', 'go pending');
  } finally { rmSync(d, { recursive: true, force: true }); }
  console.log('c1-gate self-check: ok (scope filter, lcov/coverage.py/json-summary/jacoco, n/a, pending, gate ✓/✗)');
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), opt = {};
  if (a.includes('--self-check')) { selfCheck(); process.exit(0); }
  if (a.includes('-h') || a.includes('--help')) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 9).join('\n')); process.exit(0); }
  for (let i = 0; i < a.length; i += 2) {
    const k = { '--base': 'base', '--report': 'report', '--dir': 'dir', '--threshold': 'threshold', '--cmd': 'cmd' }[a[i]];
    if (!k || a[i + 1] === undefined) { console.error('c1-gate: usage: c1-gate.mjs --base <sha> [--report <file>] [--dir <repo>] [--threshold 90] [--cmd "<cmd>"]'); process.exit(2); }
    opt[k] = k === 'threshold' ? Number(a[i + 1]) : a[i + 1];
  }
  if (!opt.base) { console.error('c1-gate: --base <sha> is required'); process.exit(2); }
  let r;
  try { r = gate(opt); } catch (e) { console.error('c1-gate: ' + (e.stderr || e.message).toString().trim()); process.exit(2); }
  console.log(r.lines.join('\n')); process.exit(r.code);
}
