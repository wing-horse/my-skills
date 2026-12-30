#!/usr/bin/env node
/**
 * MinerU（官方 API）批量 OCR：本地图片 → 上传 → 解析 → Markdown → {"图名": "文字"}
 *
 * 注意：MCP 那条路（mcp__mineru__parse_documents）现在 404（它指向 staging 域名），
 * 所以这里直接调 https://mineru.net/api/v4，用 profile 配置里的 token。
 *
 * 用法：
 *   node mineru-ocr.mjs --images <图片目录> --names "a.jpg,b.jpg" --out map.json
 *   node mineru-ocr.mjs --images <目录> --all --out map.json
 *
 * token：环境变量 MINERU_TOKEN，或从 ~/.dsh/profiles/desktop/cordis.patch.yml 里读。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };

const IMG_DIR = arg('images');
const OUT = arg('out');
const NAMES = arg('names');
const ALL = argv.includes('--all');
const BATCH = Number(arg('batch', 8));
const POLL_MS = Number(arg('poll', 5000));
const TIMEOUT_MS = Number(arg('timeout', 900000));

if (!IMG_DIR || !OUT) {
  console.error('用法: node mineru-ocr.mjs --images <目录> (--names "a.jpg,b.jpg" | --all) --out map.json');
  process.exit(1);
}

function readToken() {
  if (process.env.MINERU_TOKEN) return process.env.MINERU_TOKEN;
  const home = process.env.USERPROFILE || '';
  const candidates = [
    join(home, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml'),
    join(home, '.dsh', 'cordis.patch.yml'),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    const m = readFileSync(p, 'utf8').match(/Bearer (sk-[A-Za-z0-9]+)/);
    if (m) return m[1];
  }
  return '';
}

const TOKEN = readToken();
if (!TOKEN) {
  console.error('没找到 MINERU_TOKEN（环境变量或 profile 配置）');
  process.exit(1);
}

const H = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' };
const API = 'https://mineru.net/api/v4';

const names = ALL
  ? readdirSync(IMG_DIR).filter((f) => /\.(jpe?g|png|webp|jfif)$/i.test(f))
  : String(NAMES || '').split(',').map((s) => s.trim()).filter(Boolean);

if (!names.length) { console.error('没有要处理的图片'); process.exit(1); }
console.log(`MinerU OCR：${names.length} 张，每批 ${BATCH} 张`);

const map = {};
let ok = 0, bad = 0;

async function runBatch(chunk) {
  const body = {
    enable_formula: false,
    language: 'ch',
    files: chunk.map((n) => ({ name: n, data_id: n })),
  };
  const r = await fetch(`${API}/file-urls/batch`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const j = await r.json();
  if (j.code !== 0) { console.error('  申请上传失败:', j.msg || JSON.stringify(j).slice(0, 200)); bad += chunk.length; return; }

  const { batch_id, file_urls } = j.data;
  await Promise.all(chunk.map(async (n, i) => {
    const buf = readFileSync(join(IMG_DIR, n));
    const up = await fetch(file_urls[i], { method: 'PUT', body: buf });
    if (!up.ok) console.error(`  上传失败 ${n}: ${up.status}`);
  }));

  const t0 = Date.now();
  let results = [];
  while (Date.now() - t0 < TIMEOUT_MS) {
    await sleep(POLL_MS);
    const pr = await fetch(`${API}/extract-results/batch/${batch_id}`, { headers: H });
    const pj = await pr.json();
    results = pj.data?.extract_result || [];
    const running = results.filter((x) => x.state === 'pending' || x.state === 'running').length;
    if (!running) break;
  }

  for (const item of results) {
    const name = item.data_id || item.file_name;
    if (item.state !== 'done' || !item.full_zip_url) {
      bad++;
      console.error(`  ✗ ${name}  ${item.state} ${item.err_msg || ''}`);
      continue;
    }
    const tmp = join(process.env.TEMP || '.', 'mineru-' + batch_id + '-' + Math.random().toString(36).slice(2, 8));
    mkdirSync(tmp, { recursive: true });
    try {
      const zr = await fetch(item.full_zip_url);
      const zp = join(tmp, 'r.zip');
      writeFileSync(zp, Buffer.from(await zr.arrayBuffer()));
      execFileSync('tar', ['-xf', zp, '-C', tmp], { stdio: 'ignore' });
      const mdPath = join(tmp, 'full.md');
      if (!existsSync(mdPath)) throw new Error('zip 里没有 full.md');
      map[name] = readFileSync(mdPath, 'utf8');
      ok++;
      console.log(`  ✓ ${name}  ${map[name].length} 字`);
    } catch (e) {
      bad++;
      console.error(`  ✗ ${name}  ${e.message}`);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}

for (let i = 0; i < names.length; i += BATCH) {
  const chunk = names.slice(i, i + BATCH);
  console.log(`\n批次 ${Math.floor(i / BATCH) + 1}：${chunk.length} 张`);
  await runBatch(chunk);
}

writeFileSync(OUT, JSON.stringify(map, null, 2), 'utf8');
console.log(`\n完成：成功 ${ok}，失败 ${bad} → ${OUT}`);
process.exit(bad && !ok ? 1 : 0);
