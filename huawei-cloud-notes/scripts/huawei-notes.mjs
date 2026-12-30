#!/usr/bin/env node
/**
 * 华为云空间备忘录 → Obsidian 导出器
 *
 * 通过 Chrome DevTools Protocol 复用「你自己登录过的浏览器会话」，
 * 调 cloud.huawei.com 的备忘录接口，把一个笔记本（文件夹）里的笔记
 * 导出成一篇 Markdown + 图片附件。
 *
 * 依赖：Node 18+（fetch）、Node 22+（全局 WebSocket）。无第三方包。
 *
 * 命令：
 *   login   [--url <笔记链接>] [--port 9222] [--timeout 300]
 *   list    [--url <笔记链接>] [--port 9222]
 *   import  --url <笔记链接> --vault <仓库根目录> [--doc <目标md>] [--attachments attachments]
 *           [--port 9222] [--dry-run] [--no-images] [--keep-session]
 *   cleanup [--port 9222]
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, dirname, basename, resolve, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// ---------------------------------------------------------------- 基础设施

// 临时文件统一放 D 盘（不用系统盘）：
//   D:\dsh-tmp\huawei-cloud-notes\{chrome-profile,chrome.pid,preview.md,staging}
// 可用环境变量 DSH_TMP 覆盖根目录，例如 DSH_TMP=E:\dsh-tmp
const TMP_ROOT = process.env.DSH_TMP || 'D:\\dsh-tmp';
const WORK = join(TMP_ROOT, 'huawei-cloud-notes');
const PROFILE = join(WORK, 'chrome-profile');
const PIDFILE = join(WORK, 'chrome.pid');

function ensureTmp() {
  try {
    mkdirSync(WORK, { recursive: true });
  } catch (e) {
    throw new Error(`无法创建临时目录 ${WORK}（${e.message}）。可用 DSH_TMP 指定别的盘符，例如 DSH_TMP=E:\\dsh-tmp`);
  }
  return WORK;
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { out[key] = next; i++; }
      else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

function chromePath() {
  const env = process.env;
  const candidates = [
    env.CHROME_PATH,
    `${env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
    `${env['PROGRAMFILES(X86)']}\\Google\\Chrome\\Application\\chrome.exe`,
    `${env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
    `${env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${env.PROGRAMFILES}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('找不到 Chrome/Edge，可用 CHROME_PATH 指定可执行文件路径');
}

const cdpBase = (port) => `http://127.0.0.1:${port}`;

async function endpointAlive(port) {
  try {
    const r = await fetch(`${cdpBase(port)}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch { return false; }
}

async function launchChrome(port, url) {
  ensureTmp();
  mkdirSync(PROFILE, { recursive: true });
  const exe = chromePath();
  const child = spawn(exe, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    url,
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  writeFileSync(PIDFILE, String(child.pid), 'utf8');
  for (let i = 0; i < 60; i++) {
    if (await endpointAlive(port)) return;
    await sleep(500);
  }
  throw new Error(`Chrome 已启动但调试端口 ${port} 未就绪`);
}

async function ensureChrome(port, url) {
  if (await endpointAlive(port)) return false;
  console.log('启动 Chrome（独立临时 profile）…');
  await launchChrome(port, url);
  return true;
}

class Client {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP 超时: ' + method)); }
      }, 180000);
    });
  }
}

async function connectPage(port) {
  let list = [];
  for (let i = 0; i < 20; i++) {
    list = await (await fetch(`${cdpBase(port)}/json/list`)).json();
    if (list.some((t) => t.type === 'page')) break;
    await sleep(500);
  }
  const page = list.find((t) => t.type === 'page' && /cloud\.huawei\.com/.test(t.url))
    || list.find((t) => t.type === 'page');
  if (!page) throw new Error('没有可用的页面标签');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', () => rej(new Error('无法连接页面调试通道')), { once: true });
  });
  const c = new Client(ws);
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  return c;
}

const traceId = () => `cli_02_${Date.now()}_${Math.floor(Math.random() * 1e8)}`;

async function apiPost(c, path, body) {
  const expr = `(async()=>{const r=await fetch(${JSON.stringify(path)},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)}),credentials:'include'});return await r.text();})()`;
  const r = await c.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

async function loggedIn(c) {
  try {
    const txt = await apiPost(c, '/notepad/simplenote/query', { index: 0, status: 0, guids: '', traceId: traceId() });
    return !!JSON.parse(txt).rspInfo;
  } catch { return false; }
}

// ---------------------------------------------------------------- 链接解析

export function parseNoteUrl(input) {
  const u = new URL(input);
  if (!/cloud\.huawei\.com$/.test(u.hostname)) throw new Error('不是 cloud.huawei.com 的链接');
  const seg = u.hash.replace(/^#/, '').split('/').filter(Boolean);
  // #/notepad/note/<notebookUuid>/<kind>/<noteGuid>
  const i = seg.indexOf('note');
  if (i < 0 || seg.length < i + 4) {
    throw new Error('链接格式不认识，期望 …#/notepad/note/<笔记本id>/<kind>/<笔记id>');
  }
  return { notebook: seg[i + 1], kind: seg[i + 2], note: seg[i + 3] };
}

// ---------------------------------------------------------------- 内容处理

function decodeEntities(s) {
  return s.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

function parseBlocks(xml) {
  const blocks = [];
  const re = /<element([^>]*)>([\s\S]*?)<\/element>/g;
  let m;
  while ((m = re.exec(xml))) {
    const type = (m[1].match(/type="([^"]*)"/) || [])[1] || 'Text';
    if (type === 'Attachment') {
      blocks.push({ type: 'image', name: m[2].trim().split('/').pop() });
    } else {
      const text = decodeEntities(m[2].replace(/<br\s*\/?>/gi, '\n'))
        .replace(/<\/?[a-zA-Z_][^>]*>/g, '')
        .replace(/\u00a0/g, ' ')
        .replace(/\n{3,}/g, '\n\n');
      blocks.push({ type, text });
    }
  }
  return blocks;
}

const boldPageMarker = (line) => {
  const t = line.trim();
  return /^(第\s*)?\d{1,4}\s*页/.test(t) && t.length <= 24 ? `**${t}**` : line;
};

/** 用户自己的批注统一加一个加粗的「触动我的内容：」小标题 */
const TOUCH_LABEL = '**触动我的内容：**';

/**
 * 把一个正文块拆成 parts：
 *   「129 页观点」这种短行单独成段（加粗），剩下的批注前面挂「触动我的内容：」
 */
function textParts(raw) {
  const lines = String(raw).split('\n');
  const res = [];
  const first = (lines[0] || '').trim();
  let rest = lines;
  if (first && first.length <= 24 && /^(第\s*)?\d{1,4}\s*页/.test(first)) {
    res.push(`**${first}**`);
    rest = lines.slice(1);
  }
  const body = rest.map(boldPageMarker).join('\n').trim();
  if (body) {
    // 已经自带「触动我的内容/地方」的块不再加一次
    const hasLabel = /^\*{0,2}触动我的(内容|地方)\*{0,2}[：:]/.test(body);
    res.push(hasLabel ? body : `${TOUCH_LABEL}\n\n${body}`);
  }
  return res;
}

/** 去掉章节标题里的笔记本名前缀；容忍用户手打时的错别字（如「内心小孩」vs「内在小孩」）。 */
function chapterTitle(title, notebook) {
  const t = title.trim();
  const strip = (s) => s.replace(/^[\s，,、\-—:：·]+/, '').trim();
  if (notebook && t.startsWith(notebook)) return strip(t.slice(notebook.length)) || t;
  const n = notebook ? notebook.length : 0;
  if (n > 2 && t.length > n) {
    const head = t.slice(0, n);
    let same = 0;
    for (let i = 0; i < n; i++) if (head[i] === notebook[i]) same++;
    if (same / n >= 0.8) return strip(t.slice(n)) || t;
  }
  return t;
}

const safeName = (s) => s.replace(/[\\/:*?"<>|$#^]/g, '-').replace(/\s+/g, ' ').trim();

const sniffExt = (buf) => {
  if (buf[0] === 0xff && buf[1] === 0xd8) return '.jpg';
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return '.png';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return '.gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  return '.jpg';
};

async function cookieHeader(c) {
  const host = 'cloud.huawei.com';
  const r = await c.send('Network.getAllCookies');
  return r.cookies
    .filter((x) => { const d = (x.domain || '').replace(/^\./, ''); return host === d || host.endsWith('.' + d) || d.endsWith(host); })
    .map((x) => `${x.name}=${x.value}`).join('; ');
}

async function download(url, cookie, retries = 5) {
  let last;
  for (let i = 1; i <= retries; i++) {
    try {
      const r = await fetch(url, {
        headers: {
          cookie,
          referer: 'https://cloud.huawei.com/home',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(180000),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 1024) throw new Error('返回内容过小: ' + buf.length);
      return buf;
    } catch (e) {
      last = e;
      if (i < retries) await sleep(1200 * i);
    }
  }
  throw last;
}

// ---------------------------------------------------------------- 命令实现

async function cmdLogin(o) {
  const port = Number(o.port || 9222);
  const url = o.url || 'https://cloud.huawei.com/home';
  await ensureChrome(port, url);
  const c = await connectPage(port);
  if (await loggedIn(c)) {
    console.log('已登录，无需扫码。');
    return;
  }
  console.log('请在弹出的 Chrome 窗口用手机「华为账号 / 控制中心 › 扫一扫」登录。');
  console.log('登录页也可能需要点一下「扫码登录」标签。');
  const timeout = Number(o.timeout || 300) * 1000;
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    await sleep(2000);
    if (await loggedIn(c)) {
      console.log('登录成功。');
      return;
    }
  }
  throw new Error(`等待登录超时（${o.timeout || 300}s）`);
}

async function fetchNotebook(c, uuid) {
  const txt = await apiPost(c, '/notepad/notetag/query', { index: 0, traceId: traceId() });
  const j = JSON.parse(txt);
  for (const n of j.rspInfo?.noteList || []) {
    let d = {};
    try { d = JSON.parse(n.data); } catch { }
    if (d?.content?.uuid === uuid) return d.content.name;
  }
  return null;
}

async function listNotebookNotes(c, uuid) {
  const txt = await apiPost(c, '/notepad/simplenote/query', { index: 0, status: 0, guids: '', traceId: traceId() });
  const j = JSON.parse(txt);
  if (!j.rspInfo) throw new Error('读取笔记列表失败（可能未登录）');
  const cursor = j.startCursor;
  const notes = [];
  for (const n of j.rspInfo.noteList || []) {
    let d = {};
    try { d = JSON.parse(n.data); } catch { }
    if (d.tag_id !== uuid) continue;
    notes.push({
      guid: n.guid,
      kind: n.kind || 'newnote',
      title: (d.title || '').split('\n')[0],
      created: d.created || 0,
    });
  }
  notes.sort((a, b) => a.created - b.created);
  return { cursor, notes };
}

async function cmdList(o) {
  const port = Number(o.port || 9222);
  const c = await connectPage(port);
  if (!(await loggedIn(c))) throw new Error('未登录，先运行 login');
  const ref = parseNoteUrl(o.url);
  const name = await fetchNotebook(c, ref.notebook);
  const { notes } = await listNotebookNotes(c, ref.notebook);
  console.log(`笔记本：${name || '(未知)'}  uuid=${ref.notebook}`);
  console.log(`笔记 ${notes.length} 条（按记录时间）`);
  for (const n of notes) {
    console.log(`  ${new Date(n.created).toISOString().slice(0, 10)}  ${n.guid}  ${n.title}`);
  }
}

/** 单条笔记导出：只导出链接里那一条，不是整本 */
async function cmdNote(o) {
  if (!o.url || !o.out) throw new Error('用法: note --url <笔记链接> --out <文件.md> [--images-dir <目录>] [--no-images] [--module 阅读输入]');
  const port = Number(o.port || 9222);
  const c = await connectPage(port);
  if (!(await loggedIn(c))) throw new Error('未登录，先运行 login 扫码');

  const ref = parseNoteUrl(o.url);
  const notebook = (await fetchNotebook(c, ref.notebook)) || '';
  const { cursor } = await listNotebookNotes(c, ref.notebook);

  const txt = await apiPost(c, '/notepad/note/query', {
    ctagNoteInfo: '', startCursor: cursor, guid: ref.note, kind: ref.kind, traceId: traceId(),
  });
  const j = JSON.parse(txt);
  if (!j.rspInfo) throw new Error('读取笔记失败: ' + txt.slice(0, 200));

  const content = JSON.parse(j.rspInfo.data).content;
  const assetByName = new Map((j.rspInfo.attachments || []).map((a) => [a.usage, a.assetId]));
  const blocks = parseBlocks(content.html_content || '');
  const title = (content.title || '').split('\n')[0].trim() || '未命名笔记';

  if (blocks[0]?.type === 'Text') {
    const b0 = blocks[0].text.trim();
    if (b0.length >= 4 && (b0 === title || title.startsWith(b0) || b0.startsWith(title.slice(0, 10)))) blocks.shift();
  }

  const outPath = resolve(o.out);
  const dir = dirname(outPath);
  mkdirSync(dir, { recursive: true });
  const imgDir = o['images-dir'] ? resolve(o['images-dir']) : join(dir, 'attachments');
  const base = safeName(title) || 'note';
  const cookie = o['no-images'] ? '' : await cookieHeader(c);
  let n = 0;
  const parts = [];

  for (const b of blocks) {
    if (b.type === 'image') {
      if (o['no-images']) continue;
      const assetId = assetByName.get(b.name);
      if (!assetId) { console.warn('  跳过找不到元数据的附件: ' + b.name); continue; }
      n++;
      const buf = await download(
        'https://cloud.huawei.com/proxy/v1/download/' +
        encodeURIComponent(`/v2/dataSync/callback/v1/1001/kind/${ref.kind}/record/${ref.note}/assets/${assetId}`),
        cookie);
      const file = `${base}-${String(n).padStart(2, '0')}${sniffExt(buf)}`;
      mkdirSync(imgDir, { recursive: true });
      writeFileSync(join(imgDir, file), buf);
      parts.push(`![[${file}]]`);
      console.log(`  image ${String(n).padStart(2, '0')} → ${file} (${(buf.length / 1048576).toFixed(2)} MB)`);
    } else {
      for (const part of textParts(b.text)) parts.push(part);
    }
  }

  const created = new Date(content.created || 0);
  const stamp = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}`;
  const fm = ['---'];
  if (o.module) fm.push(`module: ${o.module}`);
  fm.push(`source: 华为云空间备忘录`, `notebook: ${notebook || '(未知)'}`, `noteId: ${ref.note}`, `created: ${stamp}`, '---');
  const body = `# ${title}\n\n> 记录于 ${stamp}\n\n${parts.join('\n\n')}`;
  writeFileSync(outPath, fm.join('\n') + '\n\n' + body + '\n', 'utf8');

  console.log(`\n写入 ${outPath}（${title}，${parts.length} 段，${n} 张图）`);
  if (!o['no-four-color']) runFourColor(outPath);
  if (!o['no-ocr'] && !o['no-images']) runOcr(outPath, imgDir);
  if (!o['keep-session']) {
    await cleanup(port);
  }
}

/** 找 book-note-four-color 的脚本：环境变量 > S:\my-skills > ~/.dsh/skills */
function fourColorScript() {
  const home = process.env.USERPROFILE || '';
  const candidates = [
    process.env.FOUR_COLOR_SCRIPT,
    'S:\\my-skills\\book-note-four-color\\scripts\\four-color.mjs',
    home ? join(home, '.dsh', 'skills', 'book-note-four-color', 'scripts', 'four-color.mjs') : '',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

/**
 * 导出完成后，自动调用 book-note-four-color 把新内容转成四色标记。
 * 这是幂等的：已经转过的行不会再动，所以对整篇文件跑是安全的。
 * 失败只警告，不影响已经写好的导出结果。
 */
function runFourColor(file) {
  const script = fourColorScript();
  if (!script) {
    console.warn('⚠ 没找到 book-note-four-color（可用 FOUR_COLOR_SCRIPT 指定），跳过四色整理');
    return;
  }
  console.log('\n→ 调用 book-note-four-color 整理四色标记…');
  const r = spawnSync(process.execPath, [script, file, '--apply'], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.warn('⚠ 四色整理没成功（exit ' + (r.status ?? 'null') + '），导出结果已保留，可稍后手动重跑');
  }
}

/** 找 image-ocr-to-notes 的脚本：环境变量 > S:\my-skills > ~/.dsh/skills */
function ocrScript() {
  const home = process.env.USERPROFILE || '';
  const candidates = [
    process.env.OCR_SCRIPT,
    'S:\\my-skills\\image-ocr-to-notes\\scripts\\annotate.mjs',
    home ? join(home, '.dsh', 'skills', 'image-ocr-to-notes', 'scripts', 'annotate.mjs') : '',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

/** 导出后给图片补 OCR 文字（幂等，已补过的跳过）；失败只警告 */
function runOcr(file, attachmentsDir) {
  const script = ocrScript();
  if (!script) {
    console.warn('⚠ 没找到 image-ocr-to-notes（可用 OCR_SCRIPT 指定），跳过图片 OCR');
    return;
  }
  console.log('\n→ 调用 image-ocr-to-notes 给图片补文字…');
  const r = spawnSync(process.execPath, [script, file, '--attachments', attachmentsDir, '--apply'], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.warn('⚠ 图片 OCR 没成功（exit ' + (r.status ?? 'null') + '），导出结果已保留，可稍后手动重跑');
  }
}

function findExistingDoc(vault, name) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'attachments' || e.name === 'node_modules') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile() && e.name.endsWith('.md')) {
        const stem = e.name.replace(/\.md$/, '').replace(/^[^\p{L}\p{N}]+/u, '');
        if (stem === name || stem.includes(name)) found.push(p);
      }
    }
  };
  walk(vault, 0);
  found.sort((a, b) => a.length - b.length);
  return found[0] || null;
}

function mergeFrontmatter(existing, { module, source }) {
  const today = new Date();
  const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const defaults = [];
  if (module) defaults.push(['module', module]);
  defaults.push(['date', stamp], ['source', source]);

  if (!existing) {
    return '---\n' + defaults.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n';
  }
  const m = existing.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return '---\n' + defaults.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n';
  const lines = m[1].split(/\r?\n/);
  const keys = new Set(lines.map((l) => (l.match(/^([A-Za-z0-9_-]+):/) || [])[1]).filter(Boolean));
  for (const [k, v] of defaults) if (!keys.has(k)) lines.push(`${k}: ${v}`);
  return '---\n' + lines.join('\n') + '\n---\n';
}

async function cmdImport(o) {
  if (!o.url || !o.vault) throw new Error('用法: import --url <笔记链接> --vault <仓库根目录>');
  const port = Number(o.port || 9222);
  const vault = resolve(o.vault);
  if (!existsSync(vault)) throw new Error('仓库目录不存在: ' + vault);
  ensureTmp();

  const ref = parseNoteUrl(o.url);
  await ensureChrome(port, o.url);
  const c = await connectPage(port);
  if (!(await loggedIn(c))) {
    throw new Error('未登录。请先运行 login 子命令，在弹出的窗口扫码登录后再执行 import');
  }

  const notebook = (await fetchNotebook(c, ref.notebook)) || '未命名笔记本';
  const { cursor, notes } = await listNotebookNotes(c, ref.notebook);
  if (!notes.length) throw new Error('这个笔记本里没有笔记');
  console.log(`笔记本「${notebook}」：${notes.length} 条笔记`);

  // 目标文档
  const attDir = join(vault, o.attachments || 'attachments');
  const docPath = o.doc ? resolve(o.doc) : (findExistingDoc(vault, notebook) || join(vault, `${safeName(notebook)}.md`));
  const rel = relative(vault, docPath).split(sep);
  const moduleName = rel.length > 1 ? rel[0] : '';
  console.log(`文字 → ${docPath}`);
  console.log(`图片 → ${attDir}`);

  const cookie = await cookieHeader(c);
  const prefix = safeName(notebook);
  const used = new Set();
  const sections = [];
  let imgNo = 0;
  const images = [];

  for (const note of notes) {
    const txt = await apiPost(c, '/notepad/note/query', {
      ctagNoteInfo: '', startCursor: cursor, guid: note.guid, kind: note.kind, traceId: traceId(),
    });
    const j = JSON.parse(txt);
    if (!j.rspInfo) throw new Error(`读取笔记失败 ${note.guid}: ${txt.slice(0, 160)}`);
    const content = JSON.parse(j.rspInfo.data).content;
    const assetByName = new Map((j.rspInfo.attachments || []).map((a) => [a.usage, a.assetId]));
    const blocks = parseBlocks(content.html_content || '');

    // 首个 Text 块是笔记标题，和章节标题重复
    if (blocks[0]?.type === 'Text') {
      const b0 = blocks[0].text.trim();
      const nt = note.title.trim();
      if (b0.length >= 4 && (b0 === nt || nt.startsWith(b0) || b0.startsWith(nt.slice(0, 12)))) blocks.shift();
    }

    const parts = [];
    for (const b of blocks) {
      if (b.type === 'image') {
        const assetId = assetByName.get(b.name);
        if (!assetId) { console.warn('  跳过找不到元数据的附件: ' + b.name); continue; }
        imgNo++;
        let file = `${prefix}-${String(imgNo).padStart(2, '0')}`;
        if (o['no-images']) {
          const ext = '.jpg';
          file += ext;
        } else {
          const buf = await download(
            'https://cloud.huawei.com/proxy/v1/download/' +
            encodeURIComponent(`/v2/dataSync/callback/v1/1001/kind/${note.kind}/record/${note.guid}/assets/${assetId}`),
            cookie);
          const ext = sniffExt(buf);
          let final = file + ext;
          let k = 1;
          while (used.has(final)) final = `${file}-${++k}${ext}`;
          used.add(final);
          if (!o['dry-run']) {
            mkdirSync(attDir, { recursive: true });
            writeFileSync(join(attDir, final), buf);
          }
          images.push({ file: final, bytes: buf.length });
          file = final;
          console.log(`  image ${String(imgNo).padStart(2, '0')} → ${final} (${(buf.length / 1048576).toFixed(2)} MB)`);
        }
        parts.push(`![[${file}]]`);
      } else {
        for (const part of textParts(b.text)) parts.push(part);
      }
    }

    const d = new Date(note.created);
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const chapter = chapterTitle(note.title, notebook);
    sections.push(`## ${chapter}\n\n> 记录于 ${stamp}\n\n${parts.join('\n\n')}`);
  }

  const first = new Date(notes[0].created).toISOString().slice(0, 10);
  const last = new Date(notes[notes.length - 1].created).toISOString().slice(0, 10);
  const body = `# ${notebook}\n\n> 来源：华为云空间 › 备忘录 ›「${notebook}」，共 ${notes.length} 条笔记（${first} ~ ${last}）。\n\n` +
    sections.join('\n\n---\n\n') + '\n';

  const previous = existsSync(docPath) ? readFileSync(docPath, 'utf8') : null;
  const front = mergeFrontmatter(previous, { module: moduleName, source: '华为云空间备忘录' });
  const output = front + '\n' + body;

  if (o['dry-run']) {
    const preview = join(ensureTmp(), 'preview.md');
    writeFileSync(preview, output, 'utf8');
    console.log(`\n[dry-run] 未写入仓库，预览：${preview}（${output.length} 字）`);
  } else {
    if (previous && previous.trim() && !previous.includes('华为云空间备忘录')) {
      const bak = docPath.replace(/\.md$/, `.bak-${Date.now()}.md`);
      writeFileSync(bak, previous, 'utf8');
      console.log(`已备份原文档 → ${bak}`);
    }
    mkdirSync(dirname(docPath), { recursive: true });
    writeFileSync(docPath, output, 'utf8');
    console.log(`\n写入 ${docPath}（${output.length} 字，${images.length} 张图）`);
    if (!o['no-four-color']) runFourColor(docPath);
    if (!o['no-ocr'] && !o['no-images']) runOcr(docPath, attDir);
  }

  if (!o['keep-session'] && !o['dry-run']) await cleanup(port);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function cleanup(port = 9222) {
  let killed = false;
  if (existsSync(PIDFILE)) {
    const pid = Number(readFileSync(PIDFILE, 'utf8').trim());
    if (pid) {
      try { process.kill(pid); killed = true; } catch { }
    }
    rmSync(PIDFILE, { force: true });
  }
  await sleep(killed ? 1500 : 200);
  for (let i = 0; i < 20 && existsSync(WORK); i++) {
    try { rmSync(WORK, { recursive: true, force: true }); } catch { }
    if (!existsSync(WORK)) break;
    await sleep(500);
  }
  console.log(killed ? '临时 Chrome 已关闭，临时文件已删除。' : '临时文件已删除（本次没有由脚本启动的 Chrome）。');
}

// ---------------------------------------------------------------- 入口

const USAGE = `华为云空间备忘录 → Obsidian

  login    --url <笔记链接> [--port 9222] [--timeout 300]   启动临时 Chrome 等用户扫码
  list     --url <笔记链接> [--port 9222]                    列出该笔记本里的笔记
  import   --url <笔记链接> --vault <仓库根目录> [--doc <目标md>] [--attachments attachments]
           [--port 9222] [--dry-run] [--no-images] [--keep-session] [--no-four-color] [--no-ocr]
  note     --url <笔记链接> --out <文件.md> [--module 阅读输入] [--images-dir <目录>]
           [--no-images] [--keep-session] [--no-four-color] [--no-ocr]  只导出链接里那一条笔记
  cleanup  [--port 9222]                                     关闭临时 Chrome 并清理临时文件
  paths                                                      显示临时文件位置

导出成功后会自动跑：book-note-four-color 整理四色 → image-ocr-to-notes 给图片补文字。
加 --no-four-color / --no-ocr 可分别关闭。

临时目录：${WORK}（根目录可用 DSH_TMP 覆盖，默认 ${TMP_ROOT}）`;

const [cmd, ...rest] = process.argv.slice(2);
const opts = parseArgs(rest);

try {
  if (cmd === 'login') await cmdLogin(opts);
  else if (cmd === 'list') await cmdList(opts);
  else if (cmd === 'import') await cmdImport(opts);
  else if (cmd === 'note') await cmdNote(opts);
  else if (cmd === 'cleanup') await cleanup(Number(opts.port || 9222));
  else if (cmd === 'paths') {
    console.log('临时根目录 : ' + TMP_ROOT + (process.env.DSH_TMP ? '（来自 DSH_TMP）' : '（默认）'));
    console.log('本次工作目录: ' + WORK);
    console.log('Chrome 配置 : ' + PROFILE);
    console.log('pid 文件    : ' + PIDFILE);
    console.log('dry-run 预览: ' + join(WORK, 'preview.md'));
    console.log('存在       : ' + existsSync(WORK));
    ensureTmp();
    console.log('已确保目录存在: ' + WORK);
  } else {
    console.log(USAGE);
    process.exit(cmd ? 1 : 0);
  }
} catch (e) {
  console.error('错误: ' + (e?.message || e));
  process.exit(1);
}
process.exit(0);
