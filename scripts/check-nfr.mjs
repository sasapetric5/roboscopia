// Static non-functional requirements gate: accessibility basics and payload budgets.
// Usage: node scripts/check-nfr.mjs [--root .]
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const root = resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : '.');
const skip = new Set(['.git', 'node_modules', '.wrangler', 'build', 'fixtures']);
const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const path = join(dir, name);
    const info = statSync(path);
    if (info.isDirectory()) walk(path);
    else if (info.isFile()) files.push(path);
  }
}
walk(root);
const issues = [];
const rel = (path) => relative(root, path).split('\\\\').join('/');
const read = (path) => readFileSync(path, 'utf8');
const add = (rule, path, detail) => issues.push({ rule, file: rel(path), detail });

for (const path of files.filter((p) => p.endsWith('.html'))) {
  const html = read(path);
  if (!/<html\\b[^>]*\\blang\\s*=/.test(html)) add('A11Y-LANG', path, 'missing html lang');
  if (!/<title>[^<]+<\\/title>/i.test(html)) add('A11Y-TITLE', path, 'missing non-empty title');
  if (!/name=["']viewport["']/i.test(html)) add('A11Y-VIEWPORT', path, 'missing viewport meta');
  if (!/<main\\b/i.test(html)) add('A11Y-MAIN', path, 'missing main landmark');
  const h1 = (html.match(/<h1\\b/gi) || []).length;
  if (h1 !== 1) add('A11Y-H1', path, 'expected exactly one h1, found ' + h1);
  let assets = 0;
  for (const match of html.matchAll(/<(?:script|link)\\b[^>]*(?:src|href)=["']([^"']+)["'][^>]*>/gi)) {
    const url = match[1];
    if (/^(?:https?:|data:|\\/\\/)/i.test(url) || !/\\.(?:js|css)(?:\\?|$)/i.test(url)) continue;
    const local = url.startsWith('/') ? join(root, url.slice(1)) : resolve(dirname(path), url);
    if (existsSync(local) && statSync(local).isFile()) assets += statSync(local).size;
  }
  if (assets > 100 * 1024) add('PERF-ASSET-BUDGET', path, 'local JS/CSS ' + assets + ' bytes exceeds 102400');
}

for (const path of files.filter((p) => /\\.(?:html|js)$/.test(p) && !rel(p).startsWith('scripts/'))) {
  const source = read(path);
  for (const match of source.matchAll(/<img\\b[^>]*>/gi)) {
    if (!/\\balt\\s*=/.test(match[0])) add('A11Y-IMG-ALT', path, match[0].slice(0, 80));
  }
  for (const match of source.matchAll(/<(input|select|textarea)\\b[^>]*>/gi)) {
    const tag = match[0];
    if (/type=["']?(?:hidden|submit|button)/i.test(tag)) continue;
    const id = (tag.match(/\\bid=["']([^"']+)["']/i) || [])[1];
    const before = source.slice(Math.max(0, match.index - 160), match.index);
    const labelled = /aria-label\\s*=|aria-labelledby\\s*=|\\btitle\\s*=/i.test(tag) ||
      (id && (source.includes('for="' + id + '"') || source.includes("for='" + id + "'"))) ||
      /<label\\b[^>]*>[^<]*$/i.test(before);
    if (!labelled) add('A11Y-LABEL', path, tag.slice(0, 80));
  }
  for (const match of source.matchAll(/<(div|span|li|td|tr)\\b[^>]*\\bonclick\\s*=/gi)) {
    add('A11Y-KEYBOARD', path, match[0].slice(0, 80));
  }
}

for (const path of files.filter((p) => /^data\\/.*\\.json$/.test(rel(p)))) {
  const bytes = statSync(path).size;
  if (/index\\.json$/.test(rel(path)) && bytes > 150 * 1024) add('PERF-INDEX', path, bytes + ' bytes exceeds 153600');
  if (bytes > 1024 * 1024) add('PERF-JSON', path, bytes + ' bytes exceeds 1048576');
}

if (issues.length) {
  console.error('NFR gate failed: ' + issues.length + ' finding(s)');
  for (const item of issues) console.error(item.rule + ' ' + item.file + ': ' + item.detail);
  process.exit(1);
}
console.log('NFR gate passed: ' + files.length + ' files scanned; no accessibility or payload-budget findings.');
