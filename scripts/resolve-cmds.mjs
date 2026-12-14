#!/usr/bin/env node
// resolve-cmds.mjs — lệnh lint/typecheck/build/test/coverage của một repo, theo thứ tự tra của
// dev-review references/check.md §1: .howl/config.yaml → manifest. Caveat trong .howl/dev/project.md
// và lệnh nêu trong CLAUDE.md/AGENTS.md là phán đoán: in ra dưới "hint", không tự chọn.
//   resolve-cmds.mjs [dir] [--json]   dir mặc định cwd; chỉ đọc
//   resolve-cmds.mjs --self-check
// Giá trị: lệnh | "pending" (không tìm thấy) | "n/a (compile)" (build đã kiểm kiểu). Thoát 0 · 2 sai tham số.
import { existsSync, readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const STEPS = ['lint', 'typecheck', 'build', 'test', 'coverage'];
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

function gitRoot(dir) {
  try { return execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return dir; }
}

// .howl/config.yaml: chỉ khối "commands:" cấp 1, mỗi dòng "  key: value" (bỏ ngoặc, bỏ chú thích " #").
export function configCommands(text) {
  const out = {}; let on = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) { on = /^commands:\s*(#.*)?$/.test(line); continue; }
    const m = on && line.match(/^\s+([\w-]+):\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (/^["']/.test(v)) v = v.slice(1, v.indexOf(v[0], 1));
    else v = v.replace(/\s+#.*$/, '');
    if (v) out[m[1]] = v;
  }
  return out;
}

function nodeCmds(dir) {
  const pkg = JSON.parse(read(join(dir, 'package.json')) || '{}');
  const s = pkg.scripts || {}, deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const pm = existsSync(join(dir, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(dir, 'yarn.lock')) ? 'yarn'
    : existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb')) ? 'bun' : 'npm';
  const run = (n) => s[n] && (pm + ' run ' + n), bin = (b) => './node_modules/.bin/' + b;
  const tc = run('typecheck') || run('type-check') || (existsSync(join(dir, 'tsconfig.json')) && bin('tsc') + ' --noEmit');
  let cov;
  if (deps.vitest && (deps['@vitest/coverage-v8'] || deps['@vitest/coverage-istanbul']))
    cov = bin('vitest') + ' run --coverage --coverage.reporter=json-summary --coverage.reporter=lcov';
  else if (deps.jest) cov = bin('jest') + ' --coverage --coverageReporters=json-summary --coverageReporters=lcov';
  else if (deps.c8 && /node --test/.test(s.test || '')) cov = bin('c8') + ' --reporter=lcov --reporter=json-summary node --test';
  return { lint: run('lint'), typecheck: tc, build: run('build'), test: run('test'), coverage: cov };
}

function pyCmds(dir) {
  const t = read(join(dir, 'pyproject.toml')) + read(join(dir, 'setup.cfg')) + read(join(dir, 'tox.ini'));
  const pre = existsSync(join(dir, 'uv.lock')) ? 'uv run ' : existsSync(join(dir, 'poetry.lock')) ? 'poetry run ' : '';
  const has = (re) => re.test(t);
  return {
    lint: has(/\[tool\.ruff|\bruff\b/) ? pre + 'ruff check .' : (has(/\[flake8\]|\bflake8\b/) || existsSync(join(dir, '.flake8'))) ? pre + 'flake8' : undefined,
    typecheck: has(/\[tool\.mypy|\[mypy|\bmypy\b/) ? pre + 'mypy .' : (has(/\[tool\.pyright|\bpyright\b/) || existsSync(join(dir, 'pyrightconfig.json'))) ? pre + 'pyright' : undefined,
    test: pre + 'pytest',
    coverage: has(/pytest-cov/) ? pre + 'pytest --cov --cov-branch --cov-report=json' : undefined,
  };
}

function mavenCmds(dir) {
  const pom = read(join(dir, 'pom.xml')), mvn = existsSync(join(dir, 'mvnw')) ? './mvnw' : 'mvn';
  return {
    lint: /maven-checkstyle-plugin/.test(pom) ? mvn + ' -q checkstyle:check' : /spotless-maven-plugin/.test(pom) ? mvn + ' -q spotless:check' : undefined,
    typecheck: 'n/a (compile)', build: mvn + ' -q compile', test: mvn + ' -q test',
    coverage: /jacoco-maven-plugin/.test(pom) ? mvn + ' -q verify' : undefined,
  };
}

function gradleCmds(dir) {
  const f = read(join(dir, 'build.gradle')) + read(join(dir, 'build.gradle.kts')), g = existsSync(join(dir, 'gradlew')) ? './gradlew' : 'gradle';
  return {
    lint: /checkstyle/.test(f) ? g + ' checkstyleMain' : /spotless/.test(f) ? g + ' spotlessCheck' : undefined,
    typecheck: 'n/a (compile)', build: g + ' build -x test', test: g + ' test',
    coverage: /jacoco/.test(f) ? g + ' test jacocoTestReport' : undefined,
  };
}

function makeCmds(dir) {
  const mk = read(join(dir, 'Makefile')), has = (t) => new RegExp('^' + t + ':', 'm').test(mk) && 'make ' + t;
  return { lint: has('lint'), typecheck: has('typecheck'), build: has('build'), test: has('test'), coverage: has('coverage') };
}

const MANIFESTS = [ // thứ tự = bảng check.md §1; bước đã có thì manifest sau không ghi đè
  ['package.json', nodeCmds], [['pyproject.toml', 'setup.cfg'], pyCmds], ['pom.xml', mavenCmds],
  [['build.gradle', 'build.gradle.kts'], gradleCmds],
  ['go.mod', () => ({ lint: 'go vet ./...', typecheck: 'n/a (compile)', build: 'go build ./...', test: 'go test ./...', coverage: 'go test -coverprofile=cover.out ./...' })],
  ['Cargo.toml', () => ({ lint: 'cargo clippy', typecheck: 'n/a (compile)', build: 'cargo build', test: 'cargo test' })],
  ['Makefile', makeCmds],
];

// Gợi ý: dòng mục "Run & verify caveats" của project.md, lệnh trong backtick ở CLAUDE.md/AGENTS.md.
const CMD = /`((?:npm|pnpm|yarn|bun|npx|node|make|pytest|uv|poetry|go|cargo|mvn|\.\/mvnw|gradle|\.\/gradlew|tsc|jest|vitest)\b[^`]*)`/g;
function hints(dir, root) {
  const out = [], seen = new Set();
  const add = (file, n, text) => { const k = file + '|' + text; if (!seen.has(k)) { seen.add(k); out.push({ file, line: n, text: text.trim().slice(0, 160) }); } };
  let on = false;
  read(join(root, '.howl/dev/project.md')).split('\n').forEach((l, i) => {
    if (/^#+\s/.test(l)) on = /run\s*&\s*verify/i.test(l);
    else if (on && l.trim()) add('.howl/dev/project.md', i + 1, l);
  });
  for (const base of new Set([root, dir])) for (const f of ['CLAUDE.md', 'AGENTS.md']) {
    const rel = join(base, f).slice(root.length + 1) || f;
    read(join(base, f)).split('\n').forEach((l, i) => {
      for (const m of l.matchAll(CMD)) if (/\b(lint|typecheck|type-check|tsc|test|build|coverage)\b/.test(m[1])) add(rel, i + 1, m[1]);
    });
  }
  return out;
}

export function resolveCmds(dirArg = '.') {
  const dir = realpathSync(resolve(dirArg)), root = gitRoot(dir);
  const res = Object.fromEntries(STEPS.map((s) => [s, 'pending']));
  const source = {}, cwd = {};
  const cfg = configCommands(read(join(root, '.howl/config.yaml')));
  for (const s of STEPS) if (cfg[s]) { res[s] = cfg[s]; source[s] = '.howl/config.yaml'; cwd[s] = root; }
  for (const [files, fn] of MANIFESTS) {
    const hit = [].concat(files).find((f) => existsSync(join(dir, f)));
    if (!hit) continue;
    const c = fn(dir);
    for (const s of STEPS) if (res[s] === 'pending' && c[s]) { res[s] = c[s]; source[s] = hit; cwd[s] = dir; }
  }
  return { ...res, source, cwd, hints: hints(dir, root) };
}

function selfCheck() {
  const d = mkdtempSync(join(tmpdir(), 'resolve-cmds-'));
  const w = (p, t) => { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), t); };
  const eq = (a, b, m) => { if (a !== b) throw new Error(m + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); };
  try {
    w('.howl/config.yaml', 'envs:\n  test:\n    deploy: x\ncommands:   # c\n  test: "npm test -- --runInBand"  # q\n  lint: make lint # trailing\n');
    w('package.json', JSON.stringify({ scripts: { lint: 'eslint .', build: 'vite build', test: 'vitest' }, devDependencies: { vitest: '1', '@vitest/coverage-v8': '1' } }));
    w('pnpm-lock.yaml', ''); w('tsconfig.json', '{}');
    w('.howl/dev/project.md', '# Map\n## Run & verify caveats\n- `pnpm -C web test` — root test misses web\n## Conventions\n- x\n'.replaceAll('`', String.fromCharCode(96)));
    w('CLAUDE.md', 'Run `pnpm run lint` first; `git status` is no hint.\n'.replaceAll('`', String.fromCharCode(96)));
    let r = resolveCmds(d);
    eq(r.test, 'npm test -- --runInBand', 'config quoted'); eq(r.source.test, '.howl/config.yaml', 'config source');
    eq(r.lint, 'make lint', 'config comment'); eq(r.build, 'pnpm run build', 'pnpm build');
    eq(r.typecheck, './node_modules/.bin/tsc --noEmit', 'tsc fallback');
    eq(r.coverage, './node_modules/.bin/vitest run --coverage --coverage.reporter=json-summary --coverage.reporter=lcov', 'vitest cov');
    eq(r.hints.length, 2, 'hints'); eq(r.hints[0].line, 3, 'caveat line'); eq(r.hints[1].text, 'pnpm run lint', 'claude hint');
    rmSync(join(d, '.howl'), { recursive: true }); rmSync(join(d, 'package.json'));
    w('go.mod', 'module x\n'); w('Makefile', 'lint:\n\tgolangci-lint run\n');
    r = resolveCmds(d);
    eq(r.lint, 'go vet ./...', 'go before make'); eq(r.typecheck, 'n/a (compile)', 'go compile');
    rmSync(join(d, 'go.mod'));
    w('pyproject.toml', '[tool.ruff]\n[project]\ndependencies=["pytest-cov"]\n'); w('uv.lock', '');
    r = resolveCmds(d);
    eq(r.lint, 'uv run ruff check .', 'ruff'); eq(r.typecheck, 'pending', 'no mypy'); eq(r.build, 'pending', 'py build');
    eq(r.test, 'uv run pytest', 'pytest'); eq(r.coverage, 'uv run pytest --cov --cov-branch --cov-report=json', 'pytest-cov');
  } finally { rmSync(d, { recursive: true, force: true }); }
  console.log('resolve-cmds self-check: ok (config > manifest, pnpm/tsc/vitest, go > make, uv+ruff+pytest-cov, hints)');
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--self-check')) { selfCheck(); process.exit(0); }
  if (args.includes('-h') || args.includes('--help')) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 7).join('\n')); process.exit(0); }
  const bad = args.find((a) => a.startsWith('-') && a !== '--json');
  const dirs = args.filter((a) => !a.startsWith('-'));
  if (bad || dirs.length > 1 || (dirs[0] && !existsSync(dirs[0]))) { console.error('resolve-cmds: usage: resolve-cmds.mjs [dir] [--json]'); process.exit(2); }
  const r = resolveCmds(dirs[0]);
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    for (const s of STEPS) console.log(s.padEnd(10) + r[s] + (r.source[s] ? '   [' + r.source[s] + ']' : ''));
    for (const h of r.hints) console.log('hint      ' + h.file + ':' + h.line + ' — ' + h.text);
    const pend = STEPS.filter((s) => r[s] === 'pending');
    console.log('resolve-cmds: ' + (5 - pend.length) + ' found · ' + pend.length + ' pending' + (pend.length ? ' (' + pend.join(', ') + ')' : '') + ' · ' + r.hints.length + ' hints');
  }
}
