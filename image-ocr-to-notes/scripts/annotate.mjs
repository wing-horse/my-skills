#!/usr/bin/env node
/**
 * 给 Markdown 里的图片补 OCR 文字：在 ![[图.jpg]] 下方插入一个语言标记为 ocr 的围栏代码块。
 *
 * 用法：
 *   node annotate.mjs <笔记.md> [--attachments <目录>] [--apply]
 *                    [--provider mineru|windows] [--limit N] [--ocr-json map.json]
 *
 * provider：
 *   mineru  —— 走 mineru-ocr.mjs（官方 API，上传本地图片解析，质量最好）
 *   windows —— 调本机 Windows OCR（离线，错字多）
 *   （--ocr-json 优先：外部算好的 {"图名": "文字"}，只负责插入）
 *
 * 幂等：图片后 3 行内已有以 ocr 开头的围栏代码块（MARK）就跳过。
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes('--' + n);

const here = dirname(fileURLToPath(import.meta.url));
const file = argv.find((a) => a && !a.startsWith('--') && /\.md$/i.test(a));
if (!file) {
  console.error('用法: node annotate.mjs <笔记.md> [--attachments <目录>] [--apply] [--provider mineru|windows] [--limit N] [--ocr-json map.json]');
  process.exit(1);
}

const mdPath = resolve(file);
const attachments = resolve(arg('attachments', join(dirname(mdPath), '..', '..', 'attachments')));
const apply = flag('apply');
const provider = String(arg('provider', 'mineru')).toLowerCase();
const limit = Number(arg('limit', 0)) || Infinity;
const ocrJsonPath = arg('ocr-json');

const MARK = '```ocr';
const IMG_RE = /^!\[\[([^\]|]+?)(?:\|[^\]]*)?\]\]\s*$/;

const lines = readFileSync(mdPath, 'utf8').split('\n');

/** 找出还没被 OCR 过的图片（按出现顺序，去重） */
function pendingImages() {
  const out = [];
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(IMG_RE);
    if (!m) continue;
    const name = m[1].trim();
    if (seen.has(name)) continue;
    const lookahead = lines.slice(i + 1, i + 6).join('\n');
    if (lines.slice(i + 1, i + 4).some((x) => x.trim().startsWith(MARK))) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

let jsonMap = ocrJsonPath ? JSON.parse(readFileSync(ocrJsonPath, 'utf8')) : null;

// provider=mineru：先把需要 OCR 的图片批量送上去，拿到 {图名: 文字}
if (!jsonMap && provider === 'mineru') {
  const todo = pendingImages().slice(0, limit === Infinity ? undefined : limit);
  if (!todo.length) { console.log('没有需要 OCR 的图片。'); process.exit(0); }
  const mapPath = join(tmpdir(), `ocr-map-${Date.now()}.json`);
  console.log(`→ MinerU：${todo.length} 张图片上传解析（这一步会花一两分钟）`);
  const r = spawnSync(process.execPath, [
    join(here, 'mineru-ocr.mjs'),
    '--images', attachments,
    '--names', todo.join(','),
    '--out', mapPath,
  ], { stdio: 'inherit' });
  if (!existsSync(mapPath)) {
    console.error('MinerU 没有产出结果，可改用 --provider windows');
    process.exit(1);
  }
  jsonMap = JSON.parse(readFileSync(mapPath, 'utf8'));
}

function ocrWithWindows(imgPath) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'ocr-win.ps1'), '-Path', imgPath], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
  if (r.status !== 0) return { text: '', error: (r.stderr || 'OCR 进程失败').trim().slice(0, 200) };
  return { text: r.stdout || '', error: null };
}

function tidy(raw) {
  const ls = String(raw)
    .replace(/\r/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/[ \t]+/g, ' ').trim())
    .filter((l) => l && !/^[\p{P}\p{S}\s]+$/u.test(l))
    .filter((l) => l.replace(/\s/g, '').length >= 2);
  const out = [];
  for (const l of ls) if (l !== out[out.length - 1]) out.push(l);
  return out;
}

const out = [];
let done = 0, skipped = 0, failed = 0, attempted = 0;
const report = [];

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const m = line.match(IMG_RE);
  if (!m) { out.push(line); continue; }

  const img = m[1].trim();
  if (lines.slice(i + 1, i + 4).some((x) => x.trim().startsWith(MARK))) { skipped++; out.push(line); continue; }
  if (attempted >= limit) { out.push(line); continue; }
  attempted++;

  let text = '', err = null;
  if (jsonMap) {
    text = jsonMap[img] || jsonMap[img.replace(/\.[^.]+$/, '')] || '';
    if (!text) err = '识别结果里没有这张';
  } else if (!existsSync(join(attachments, img))) {
    err = '图片文件不存在: ' + join(attachments, img);
  } else {
    const r = ocrWithWindows(join(attachments, img));
    text = r.text; err = r.error;
  }

  const clean = tidy(text);
  if (err || !clean.length) {
    failed++;
    report.push(`  ✗ ${img}  ${err || '没识别出文字'}`);
    out.push(line);
    continue;
  }

  done++;
  report.push(`  ✓ ${img}  ${clean.length} 行 / ${clean.join('').length} 字`);
  out.push(line);
  out.push('');
  out.push('\`\`\`ocr');
  for (const l of clean) out.push(l);
  out.push('\`\`\`');
}

console.log(`\n扫描 ${mdPath}`);
console.log(`  写入 ${done} 张 · 跳过 ${skipped} 张 · 失败 ${failed} 张`);
for (const r of report) console.log(r);

if (!apply) {
  if (done) console.log('\n[dry-run] 未写入，加 --apply 落盘。');
} else if (done) {
  writeFileSync(mdPath, out.join('\n'), 'utf8');
  console.log(`\n已写入 ${mdPath}`);
}
