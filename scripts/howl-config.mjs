#!/usr/bin/env node
// howl-config.mjs — reads .howl/config.yaml (commands.*, envs.*, any key) with a tiny YAML subset, no dependency.
//   howl-config.mjs [--dir <repo>] get <dotted.key>    print the value (scalar as is, map/list as JSON); exit 1 when absent
//   howl-config.mjs [--dir <repo>] dump [--json]       print every leaf as "a.b.c = value" (or the whole tree as JSON)
//   howl-config.mjs --self-check
//   import { loadConfig, getKey } from '<lib>/howl-config.mjs'   loadConfig(dir) -> {file, config} (config {} when no file)
// --dir defaults to the current directory, then the git top level; --file <yaml> reads another file.
// YAML subset: block maps by indentation, "- scalar" lists, one-line flow maps/lists ({a: b, c: [1, 2]}), "…"/'…'
// scalars, true/false/null/numbers, | and > block scalars, # comments. Not supported (error with line number):
// lists of maps ("- key: v"), anchors/aliases, multi-line flow collections, several documents, tabs for indent.
// Exit 0 ok · 1 key absent / no config / parse error · 2 bad call. Last line of dump: "howl-config: <file>, <n> keys".
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

class YamlError extends Error {}
const err = (n, m) => new YamlError('line ' + (n + 1) + ': ' + m);

function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === q && !(q === '"' && line[i - 1] === '\\')) q = null; }
    else if (c === '"' || c === "'") { if (i === 0 || /[\s:\[{,-]/.test(line[i - 1])) q = c; }
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function unquote(s) {
  if (s.startsWith('"')) return JSON.parse(s.replace(/\\'/g, "'"));
  if (s.startsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

function plain(s) {
  s = s.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(s) || /^'(?:[^']|'')*'$/.test(s)) return unquote(s);
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  if (/^(null|~|)$/i.test(s)) return null;
  if (/^[-+]?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function flow(s, n) { // one-line {…} / […]
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const quoted = () => {
    const q = s[i]; let j = i + 1;
    for (; j < s.length; j++) { if (s[j] === q) { if (q === "'" && s[j + 1] === "'") { j++; continue; } break; } if (q === '"' && s[j] === '\\') j++; }
    if (j >= s.length) throw err(n, 'unterminated quote');
    const t = s.slice(i, j + 1); i = j + 1; return unquote(t);
  };
  const token = (stops) => { ws(); if (s[i] === '"' || s[i] === "'") return quoted(); const j = i; while (i < s.length && !stops.includes(s[i])) i++; return s.slice(j, i).trim(); };
  const value = (stops) => {
    ws();
    if (s[i] === '{') {
      i++; const o = {}; ws(); if (s[i] === '}') { i++; return o; }
      for (;;) {
        const k = token(':,}'); if (s[i] !== ':') throw err(n, 'expected ":" in flow map');
        i++; o[k] = value(',}'); ws();
        if (s[i] === ',') { i++; continue; } if (s[i] === '}') { i++; return o; }
        throw err(n, 'expected "," or "}" in flow map');
      }
    }
    if (s[i] === '[') {
      i++; const a = []; ws(); if (s[i] === ']') { i++; return a; }
      for (;;) {
        a.push(value(',]')); ws();
        if (s[i] === ',') { i++; continue; } if (s[i] === ']') { i++; return a; }
        throw err(n, 'expected "," or "]" in flow list');
      }
    }
    if (s[i] === '"' || s[i] === "'") return quoted();
    return plain(token(stops));
  };
  const v = value(''); ws();
  if (i < s.length) throw err(n, 'text after a flow collection');
  return v;
}

const scalar = (v, n) => (v.startsWith('{') || v.startsWith('[') ? flow(v, n) : plain(v));

export function parseYaml(text) {
  const lines = text.split(/\r?\n/);
  const root = {};
  const stack = [{ indent: -1, node: root }];
  for (let n = 0; n < lines.length; n++) {
    if (/^\s*\t/.test(lines[n])) throw err(n, 'tab indent');
    const line = stripComment(lines[n]);
    if (!line.trim() || /^(---|\.\.\.)\s*$/.test(line)) continue;
    const indent = line.match(/^ */)[0].length, body = line.trim();
    const item = body === '-' || body.startsWith('- ');
    for (;;) {
      const t = stack[stack.length - 1];
      const sameIndentList = item && indent === t.indent && t.key !== undefined && (t.node === undefined || Array.isArray(t.node));
      if (stack.length > 1 && indent <= t.indent && !sameIndentList) stack.pop(); else break;
    }
    const top = stack[stack.length - 1];
    if (top.node === undefined) { top.node = item ? [] : {}; top.owner[top.key] = top.node; }
    const node = top.node;
    if (item) {
      if (!Array.isArray(node)) throw err(n, 'list item where a map key was expected');
      const v = body.slice(1).trim();
      if (/^[^"'{\[][^:]*:(\s|$)/.test(v)) throw err(n, 'lists of maps are not supported');
      node.push(scalar(v, n));
      continue;
    }
    if (Array.isArray(node)) throw err(n, 'map key inside a list');
    const m = body.match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+?)\s*:(?:\s+(.*))?$/);
    if (!m) throw err(n, 'expected "key: value"');
    if (/^[&*!]/.test((m[2] || '').trim())) throw err(n, 'anchors, aliases and tags are not supported');
    const key = unquote(m[1]), v = (m[2] || '').trim();
    if (v === '') { node[key] = null; stack.push({ indent, owner: node, key, node: undefined }); continue; }
    const bs = v.match(/^([|>])([+-]?)$/);
    if (bs) {
      let j = n + 1;
      const block = [];
      while (j < lines.length && (!lines[j].trim() || lines[j].match(/^ */)[0].length > indent)) block.push(lines[j++]);
      const pad = Math.min(...block.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
      let out = block.map((l) => l.slice(pad));
      while (out.length && !out[out.length - 1].trim() && bs[2] !== '+') out.pop();
      let t = bs[1] === '|' ? out.join('\n') : out.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ');
      node[key] = bs[2] === '-' ? t : t + '\n';
      n = j - 1;
      continue;
    }
    node[key] = scalar(v, n);
  }
  return root;
}

function gitTop(dir) { try { return execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } }

export function loadConfig(dir = '.', file = null) {
  if (!file) {
    const cands = [dir, gitTop(dir)].filter(Boolean).map((d) => path.join(d, '.howl', 'config.yaml'));
    file = cands.find((f) => fs.existsSync(f)) || null;
  }
  if (!file || !fs.existsSync(file)) return { file: null, config: {} };
  try { return { file, config: parseYaml(fs.readFileSync(file, 'utf8')) }; }
  catch (e) { if (e instanceof YamlError) { e.message = file + ': ' + e.message; } throw e; }
}

export function getKey(config, dotted) {
  let v = config;
  for (const k of dotted.split('.')) { if (v === null || typeof v !== 'object' || !(k in v)) return undefined; v = v[k]; }
  return v;
}

function leaves(v, pre, out) {
  if (v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) for (const [k, x] of Object.entries(v)) leaves(x, pre ? pre + '.' + k : k, out);
  else out.push([pre, v]);
  return out;
}
const show = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

function main(argv) {
  const o = { args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir' || a === '--file') { if (!argv[i + 1]) { console.error('howl-config: ' + a + ' needs a value'); return 2; } o[a.slice(2)] = argv[++i]; }
    else if (a === '--json') o.json = true;
    else if (a === '-h' || a === '--help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); return 0; }
    else if (a.startsWith('--')) { console.error('howl-config: unknown option ' + a); return 2; }
    else o.args.push(a);
  }
  const [cmd, key] = o.args;
  if (!['get', 'dump'].includes(cmd) || (cmd === 'get' && !key)) { console.error('howl-config: usage: get <dotted.key> | dump [--json] | --self-check'); return 2; }
  let r;
  try { r = loadConfig(o.dir || '.', o.file || null); } catch (e) { console.error('howl-config: ' + e.message); return 1; }
  if (cmd === 'get') {
    const v = getKey(r.config, key);
    if (v === undefined || v === null) { console.error('howl-config: ' + key + ' not set' + (r.file ? ' in ' + r.file : ' (no .howl/config.yaml)')); return 1; }
    console.log(show(v)); return 0;
  }
  if (o.json) { console.log(JSON.stringify(r.config, null, 2)); return r.file ? 0 : 1; }
  const l = leaves(r.config, '', []).filter(([k]) => k);
  for (const [k, v] of l) console.log(k + ' = ' + show(v));
  console.log('howl-config: ' + (r.file || 'no .howl/config.yaml') + ', ' + l.length + ' keys');
  return r.file ? 0 : 1;
}

function selfCheck() {
  const ok = (c, m) => { if (!c) { console.log('self-check: FAIL — ' + m); process.exit(1); } };
  const y = [
    '# config', 'commands: {lint: npm run lint, test: "npm test -- --maxWorkers=4", build: make build}',
    'envs:', '  test: {deploy: "make deploy-test", url: "https://test.example", health: /health}',
    '  prod:', '    deploy: make deploy-prod   # comment', "    url: 'https://example#frag'", '    health: https://example/healthz',
    'flags:', '- a', '- "b: c"', 'n: 3', 'on: true', 'empty:', 'script: |', '  line 1', '  line 2', '', 'folded: >-', '  a', '  b', 'list2: [x, {k: v}]',
  ].join('\n');
  const c = parseYaml(y);
  ok(c.commands.test === 'npm test -- --maxWorkers=4' && c.commands.lint === 'npm run lint', 'flow map: ' + JSON.stringify(c.commands));
  ok(c.envs.test.health === '/health' && c.envs.prod.deploy === 'make deploy-prod', 'nested + comment: ' + JSON.stringify(c.envs));
  ok(c.envs.prod.url === 'https://example#frag', 'quoted # kept');
  ok(JSON.stringify(c.flags) === '["a","b: c"]' && c.n === 3 && c.on === true && c.empty === null, 'list/scalars: ' + JSON.stringify(c));
  ok(c.script === 'line 1\nline 2\n' && c.folded === 'a b', 'block scalars: ' + JSON.stringify([c.script, c.folded]));
  ok(JSON.stringify(c.list2) === '["x",{"k":"v"}]', 'nested flow');
  ok(getKey(c, 'envs.prod.url') === 'https://example#frag' && getKey(c, 'envs.qa.url') === undefined, 'getKey');
  for (const bad of ['a:\n  - k: v', 'a: {b: 1', 'a: &x 1', 'a:\n\tb: 1']) { let t = false; try { parseYaml(bad); } catch (e) { t = e instanceof YamlError; } ok(t, 'rejects ' + JSON.stringify(bad)); }
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-config-'));
  try {
    const me = fileURLToPath(import.meta.url);
    const run = (...a) => spawnSync(process.execPath, [me, ...a], { cwd: d, encoding: 'utf8' });
    ok(run('get', 'envs.test.url').status === 1, 'no config -> 1');
    fs.mkdirSync(path.join(d, '.howl')); fs.writeFileSync(path.join(d, '.howl', 'config.yaml'), y);
    let r = run('get', 'envs.test.url');
    ok(r.status === 0 && r.stdout.trim() === 'https://test.example', 'cli get: ' + r.stdout + r.stderr);
    ok(run('get', 'envs.qa.deploy').status === 1, 'absent key -> 1');
    r = run('dump');
    ok(r.status === 0 && r.stdout.includes('envs.prod.health = https://example/healthz') && /howl-config: .*, \d+ keys\n$/.test(r.stdout), 'dump: ' + r.stdout);
    ok(run('nope').status === 2, 'bad call -> 2');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  console.log('self-check: ok (flow/block maps, lists, quotes + comments, block scalars, unsupported forms rejected, CLI get/dump/exit codes)');
  return 0;
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) process.exit(process.argv[2] === '--self-check' ? selfCheck() : main(process.argv.slice(2)));
