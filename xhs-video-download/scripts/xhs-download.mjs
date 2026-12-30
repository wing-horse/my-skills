#!/usr/bin/env node
/**
 * xhs-download.mjs — 小红书笔记下载器（视频 → mp4，图文 → 图片）
 *
 * 零依赖，Node 18+。原理：带浏览器 UA 请求帖子页面，解析内嵌的 window.__INITIAL_STATE__，
 * 取出视频直链（或图片列表）后直接下载。公开笔记 + 带 xsec_token 的分享链接无需登录。
 *
 * 传输层刻意用 node:https 而不是全局 fetch：
 *   - 小红书 WAF 要求请求带 Accept-Encoding（浏览器一定有），没有就 302 去登录页；
 *   - undici 的 fetch 会强加 sec-fetch-mode: cors（且不可覆盖），WAF 把它当机器人。
 *  两点叠加，用 fetch 永远拿不到真实页面；用 https.request 带齐头就能过。
 *
 * 用法：
 *   node xhs-download.mjs info     <url> [--json]          只解析不下载
 *   node xhs-download.mjs download <url> [options]         首个参数是 URL 时可省略 download
 *   node xhs-download.mjs batch    <urls.txt> [options]    一行一个链接，# 开头为注释
 *
 * 选项：
 *   --out <dir>       输出目录（默认 D:\dsh-tmp，可用环境变量 DSH_TMP 换盘），不存在会自动创建
 *   --name <base>     指定文件名（不含扩展名），默认用笔记标题
 *   --codec <c>       视频编码偏好 h264|h265|h266|av1|any（默认 h264，取该编码里最高分辨率）
 *   --info            额外写一个 <name>.info.json（标题/简介/作者/标签/直链/流信息）
 *   --cookie <str>    可选，登录态 Cookie 原始字符串（可能解锁更高清晰度）
 *   --timeout <sec>   单次请求超时秒数（默认 600）
 *   --json            机器可读输出（单行 JSON；batch 为数组）
 *   --dry-run         只解析、打印将下载的文件，不落盘
 *
 * 退出码：0 成功；1 失败（batch 时任一条失败即为 1）；2 参数错误。
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
// 浏览器导航请求的头。Accept-Encoding 必须有，否则 WAF 直接送登录页。
const PAGE_HEADERS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'accept-encoding': 'gzip, deflate, br',
  referer: 'https://www.xiaohongshu.com/',
};
const MEDIA_HEADERS = {
  'user-agent': UA,
  accept: '*/*',
  'accept-language': 'zh-CN,zh;q=0.9',
  'accept-encoding': 'identity',
  referer: 'https://www.xiaohongshu.com/',
};
const CODEC_CHAIN = ['h264', 'h265', 'av1', 'h266'];
// 下载目录固定在 D 盘，不用系统盘；换盘用环境变量 DSH_TMP（与 huawei-cloud-notes 的约定一致）
const DEFAULT_OUT_DIR = process.env.DSH_TMP || 'D:\\dsh-tmp';
const MAX_REDIRECTS = 10;
const RESERVED_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

const USAGE = `用法：
  node xhs-download.mjs info     <url> [--json]          只解析不下载
  node xhs-download.mjs download <url> [options]         首个参数是 URL 时可省略 download
  node xhs-download.mjs batch    <urls.txt> [options]    一行一个链接，# 开头为注释

选项：
  --out <dir>       输出目录（默认 D:\\dsh-tmp）
  --name <base>     指定文件名（不含扩展名），默认用笔记标题
  --codec <c>       h264(默认)|h265|h266|av1|any
  --info            额外写 <name>.info.json
  --cookie <str>    可选登录态 Cookie
  --timeout <sec>   单次请求超时（默认 600）
  --json            机器可读输出
  --dry-run         只解析不下载`;

class XhsError extends Error {
  constructor(code, message, hint) {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

// ---------- 参数 ----------

function parseArgs(argv) {
  const a = {
    cmd: null,
    url: null,
    file: null,
    out: DEFAULT_OUT_DIR,
    name: null,
    codec: 'h264',
    info: false,
    cookie: '',
    timeout: 600,
    json: false,
    dryRun: false,
  };
  let help = false;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) usageExit(`选项 ${t} 缺少参数`);
      return argv[++i];
    };
    switch (t) {
      case '--out':
        a.out = path.resolve(next());
        break;
      case '--name':
        a.name = next();
        break;
      case '--codec':
        a.codec = next().toLowerCase();
        break;
      case '--cookie':
        a.cookie = next();
        break;
      case '--timeout':
        a.timeout = Number(next());
        break;
      case '--info':
        a.info = true;
        break;
      case '--json':
        a.json = true;
        break;
      case '--dry-run':
        a.dryRun = true;
        break;
      case '-h':
      case '--help':
        help = true;
        break;
      default:
        if (t.startsWith('-')) usageExit(`未知选项 ${t}`);
        positional.push(t);
    }
  }
  if (help) return { cmd: 'help' };
  if (!Number.isFinite(a.timeout) || a.timeout <= 0) usageExit('--timeout 必须是正数');

  const first = positional[0];
  if (first === 'info' || first === 'download' || first === 'batch') {
    a.cmd = first;
    const second = positional[1];
    if (!second) usageExit(`${first} 后面缺少${first === 'batch' ? '文件路径' : 'URL'}`);
    if (first === 'batch') a.file = second;
    else a.url = second;
  } else if (first) {
    a.cmd = 'download';
    a.url = first;
  } else {
    return { cmd: 'help' };
  }
  if (a.cmd !== 'batch' && !CODEC_CHAIN.includes(a.codec) && a.codec !== 'any') {
    usageExit(`--codec 只能是 ${CODEC_CHAIN.join('|')}|any`);
  }
  return a;
}

function usageExit(msg) {
  console.error(`错误: ${msg}\n`);
  console.error(USAGE);
  process.exit(2);
}

// ---------- 工具 ----------

function httpsUpgrade(u) {
  return String(u).replace(/^http:\/\//i, 'https://');
}

function sanitizeFilename(s, fallback = 'xhs-note') {
  let t = String(s ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  // 最多 80 个字符（按码点截断，避免切坏 emoji）
  t = Array.from(t).slice(0, 80).join('').trim();
  if (!t) return fallback;
  if (RESERVED_NAMES.test(t)) t = '_' + t;
  return t;
}

function firstLine(s) {
  return String(s ?? '').split(/\r?\n/).map((x) => x.trim()).find(Boolean) || '';
}

function noteIdFromUrl(u) {
  try {
    const p = new URL(u).pathname;
    const m = p.match(/\/(?:explore|discovery\/item|search_result|video)\/([0-9a-zA-Z]+)(?:\/|$)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function sniffExt(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return '.jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return '.png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (buf.subarray(0, 3).toString('latin1') === 'GIF') return '.gif';
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return '.mp4';
  return null;
}

// ---------- HTTP：基于 node:https 的最小客户端 ----------

function decodeBody(buf, enc) {
  switch (String(enc || '').toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.gunzipSync(buf);
    case 'deflate':
      try {
        return zlib.inflateSync(buf);
      } catch {
        return zlib.inflateRawSync(buf);
      }
    case 'br':
      return zlib.brotliDecompressSync(buf);
    default:
      return buf;
  }
}

function wrapNetworkError(e, what) {
  if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') {
    return new XhsError('TIMEOUT', `${what}超时`, '可加大 --timeout；网络慢时大文件尤其需要。');
  }
  if (e instanceof XhsError) return e;
  const detail = e?.code ? `${e.code} ${e.message}` : e?.message || String(e);
  return new XhsError('NETWORK', `${what}失败: ${detail}`, '检查网络；若是代理/防火墙拦截，换网络再试。');
}

function requestOnce(url, headers, timeout) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || undefined,
        path: u.pathname + u.search,
        method: 'GET',
        headers,
        agent: false,
        signal: AbortSignal.timeout(timeout * 1000),
      },
      resolve,
    );
    req.on('error', reject);
    req.end();
  });
}

/** 发请求并跟随 3xx，返回最终的 IncomingMessage（带 .url）。 */
async function request(url, { headers = PAGE_HEADERS, timeout = 600, redirects = true } = {}) {
  let current = url;
  for (let hop = 0; ; hop++) {
    let res;
    try {
      res = await requestOnce(current, headers, timeout);
    } catch (e) {
      throw wrapNetworkError(e, '请求');
    }
    const { statusCode, headers: h } = res;
    if (!redirects || ![301, 302, 303, 307, 308].includes(statusCode) || !h.location) {
      res.url = current;
      return res;
    }
    res.resume();
    if (hop >= MAX_REDIRECTS) throw new XhsError('TOO_MANY_REDIRECTS', '重定向次数过多');
    current = new URL(h.location, current).toString();
  }
}

async function readBuffer(res) {
  const chunks = [];
  try {
    for await (const c of res) chunks.push(c);
  } catch (e) {
    throw wrapNetworkError(e, '读取响应');
  }
  return Buffer.concat(chunks);
}

async function readText(res) {
  return decodeBody(await readBuffer(res), res.headers['content-encoding']).toString('utf8');
}

function hintForStatus(status) {
  if (status === 461 || status === 404) return '多半是链接缺少 xsec_token，请从 App/网页「分享 → 复制链接」重新拿完整链接。';
  if (status === 403 || status === 471) return '被风控拦截，稍等几分钟再试，或换网络。';
  return null;
}

function ensureOutDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    throw new XhsError('OUT_DIR', `输出目录建不出来: ${dir}`, `${e.message}。D 盘不可用时用 --out <目录> 指定别处。`);
  }
}

// ---------- 页面抓取与解析 ----------

async function resolveUrl(rawUrl, opts) {
  let current = String(rawUrl).trim();
  if (!/^https?:\/\//i.test(current)) current = 'https://' + current;
  const u = new URL(current);
  if (!/(^|\.)xhslink\.com$/i.test(u.hostname)) return { url: current, resolved: false };

  // 短链：跟随 302；少数情况是 JS 跳转页，从正文里抽真实链接
  const res = await request(current, { timeout: opts.timeout });
  let final = res.url || current;
  if (/(^|\.)xhslink\.com$/i.test(new URL(final).hostname)) {
    const body = await readText(res);
    const m = body.match(/https?:\/\/(?:www\.)?xiaohongshu\.com\/[^"'\s<>\\]+/i);
    if (m) final = m[0].replace(/&amp;/g, '&');
  } else {
    res.resume();
  }
  return { url: final, resolved: true };
}

async function fetchPage(url, opts) {
  const headers = { ...PAGE_HEADERS };
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await request(url, { headers, timeout: opts.timeout });
  if (res.statusCode !== 200) {
    res.resume();
    throw new XhsError(`HTTP_${res.statusCode}`, `页面请求失败 HTTP ${res.statusCode}`, hintForStatus(res.statusCode));
  }
  const finalUrl = res.url || url;
  if (/xiaohongshu\.com\/login\b/i.test(finalUrl)) {
    res.resume();
    throw new XhsError(
      'LOGIN_REDIRECT',
      '页面被重定向到登录页',
      '链接缺少 xsec_token 或已失效。请从 App/网页「分享 → 复制链接」重新获取完整链接（带 xsec_token 参数）。',
    );
  }
  return { html: await readText(res), finalUrl };
}

function extractState(html) {
  const marker = 'window.__INITIAL_STATE__=';
  const i = html.indexOf(marker);
  if (i < 0) {
    throw new XhsError(
      'NO_STATE',
      '页面里没有 window.__INITIAL_STATE__',
      `可能是验证码/风控页或非笔记页。页面前 300 字符：${JSON.stringify(html.slice(0, 300))}`,
    );
  }
  const start = i + marker.length;
  const end = html.indexOf('</script>', start);
  if (end < 0) throw new XhsError('NO_STATE', '__INITIAL_STATE__ 没有闭合');
  let raw = html.slice(start, end).trim().replace(/;+\s*$/, '');
  // 不是严格 JSON：值位置上的 undefined 要换成 null（只换值位置，避免误伤正文里的同名词）
  raw = raw.replace(/new Set\(\[\]\)/g, '[]');
  raw = raw.replace(/(?<=[:,\[])\s*undefined(?=\s*[,\]}])/g, 'null');
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new XhsError('BAD_STATE', `__INITIAL_STATE__ 解析失败: ${e.message}`);
  }
}

function getNote(state, id) {
  const map = state?.note?.noteDetailMap;
  if (!map || typeof map !== 'object') throw new XhsError('NO_NOTE', '页面数据里没有 note.noteDetailMap');
  const keys = Object.keys(map);
  let entry = id ? map[id] : null;
  if (!entry && keys.length === 1) entry = map[keys[0]];
  if (!entry) {
    throw new XhsError(
      'NOTE_NOT_FOUND',
      `noteDetailMap 里没有笔记 ${id ?? '(未识别 id)'}`,
      `可用 key: ${keys.join(', ') || '(空)'}。笔记可能已删除、仅登录可见，或链接缺 xsec_token。`,
    );
  }
  const note = entry.note;
  if (!note) throw new XhsError('NOTE_NOT_FOUND', '笔记数据为空', `接口返回: ${JSON.stringify(entry).slice(0, 300)}`);
  return note;
}

function collectStreams(video) {
  const stream = video?.media?.stream || {};
  const out = [];
  for (const codec of Object.keys(stream)) {
    for (const s of stream[codec] || []) {
      if (s && (s.masterUrl || (Array.isArray(s.backupUrls) && s.backupUrls.length))) out.push({ codec, ...s });
    }
  }
  return out;
}

function bitrateOf(s) {
  return s.videoBitrate || s.avgBitrate || 0;
}

function byQuality(a, b) {
  return (b.height || 0) - (a.height || 0) || bitrateOf(b) - bitrateOf(a);
}

function pickStream(streams, codecOpt) {
  if (!streams.length) return null;
  if (codecOpt === 'any') return streams.slice().sort(byQuality)[0];
  const chain = [codecOpt, ...CODEC_CHAIN.filter((c) => c !== codecOpt)];
  for (const c of chain) {
    const s = streams.filter((x) => x.codec === c).sort(byQuality)[0];
    if (s) return s;
  }
  return streams.slice().sort(byQuality)[0];
}

function candidateUrls(stream) {
  const list = [];
  for (const u of [stream.masterUrl, ...(stream.backupUrls || [])]) {
    if (!u) continue;
    list.push(httpsUpgrade(u));
    if (/^http:\/\//i.test(u)) list.push(u);
  }
  return [...new Set(list)];
}

function summarizeStream(s) {
  return {
    codec: s.codec,
    qualityType: s.qualityType || null,
    width: s.width || null,
    height: s.height || null,
    fps: s.fps || null,
    size: s.size || null,
    videoBitrate: s.videoBitrate || null,
    format: s.format || null,
    streamDesc: s.streamDesc || null,
  };
}

function durationSec(stream, mediaVideo) {
  if (stream.duration) return Math.round(stream.duration / 1000);
  if (mediaVideo?.duration) return Math.round(mediaVideo.duration);
  return null;
}

// ---------- 下载 ----------

async function downloadTo(urls, outPath, opts) {
  const tmp = outPath + '.part';
  const errors = [];
  for (const u of urls) {
    let res;
    try {
      res = await request(u, { headers: opts.cookie ? { ...MEDIA_HEADERS, cookie: opts.cookie } : MEDIA_HEADERS, timeout: opts.timeout });
    } catch (e) {
      errors.push(`${u} → ${e.message}`);
      continue;
    }
    if (res.statusCode !== 200) {
      errors.push(`${u} → HTTP ${res.statusCode}`);
      res.resume();
      continue;
    }
    try {
      await pipeline(res, fs.createWriteStream(tmp));
      const size = fs.statSync(tmp).size;
      if (size === 0) {
        errors.push(`${u} → 空文件`);
        fs.unlinkSync(tmp);
        continue;
      }
      const head = Buffer.alloc(12);
      const fd = fs.openSync(tmp, 'r');
      fs.readSync(fd, head, 0, 12, 0);
      fs.closeSync(fd);
      if (head.toString('latin1', 4, 8) !== 'ftyp') {
        errors.push(`${u} → 不是 mp4（文件头 ${JSON.stringify(head.toString('latin1', 0, 12))}）`);
        fs.unlinkSync(tmp);
        continue;
      }
      fs.renameSync(tmp, outPath);
      return { url: u, bytes: size };
    } catch (e) {
      errors.push(`${u} → ${e.message}`);
      try {
        fs.unlinkSync(tmp);
      } catch {}
    }
  }
  throw new XhsError('DOWNLOAD_FAILED', '所有视频直链都下载失败', errors.join('\n'));
}

async function downloadBuffer(urls, opts) {
  const errors = [];
  for (const u of urls) {
    let res;
    try {
      res = await request(u, { headers: opts.cookie ? { ...MEDIA_HEADERS, cookie: opts.cookie } : MEDIA_HEADERS, timeout: opts.timeout });
    } catch (e) {
      errors.push(`${u} → ${e.message}`);
      continue;
    }
    if (res.statusCode !== 200) {
      errors.push(`${u} → HTTP ${res.statusCode}`);
      res.resume();
      continue;
    }
    try {
      return await readBuffer(res);
    } catch (e) {
      errors.push(`${u} → ${e.message}`);
    }
  }
  throw new XhsError('DOWNLOAD_FAILED', '图片下载失败', errors.join('\n'));
}

// ---------- 主流程 ----------

async function processUrl(rawUrl, opts) {
  const { url, resolved } = await resolveUrl(rawUrl, opts);
  const warnings = [];
  if (!/[?&]xsec_token=/.test(url)) {
    warnings.push('链接里没有 xsec_token，部分笔记会因此拒绝访问；建议用「分享 → 复制链接」的完整地址');
  }

  const { html, finalUrl } = await fetchPage(url, opts);
  const state = extractState(html);
  const id = noteIdFromUrl(url) || noteIdFromUrl(finalUrl);
  const note = getNote(state, id);

  const meta = {
    id: note.noteId || id || noteIdFromUrl(finalUrl) || null,
    type: note.type === 'video' ? 'video' : 'normal',
    title: note.title || '',
    desc: note.desc || '',
    author: note.user?.nickname || '',
    userId: note.user?.userId || '',
    time: note.time ? new Date(note.time).toISOString() : null,
    tags: (note.tagList || []).map((t) => t.name).filter(Boolean),
    url: finalUrl,
  };
  const base = sanitizeFilename(opts.name || note.title || firstLine(note.desc), `xhs-${meta.id ?? 'note'}`);
  const result = { ok: true, note: meta, base, warnings, resolved };

  if (meta.type === 'video') {
    const streams = collectStreams(note.video);
    if (!streams.length) {
      throw new XhsError(
        'NO_STREAM',
        '这是视频笔记，但页面没有下发任何视频流',
        '可能需要登录（试 --cookie）、视频已下架，或 DRM 加密（media.video.drmType 非 0）。',
      );
    }
    const stream = pickStream(streams, opts.codec);
    const mediaVideo = note.video?.media?.video || {};
    result.streams = streams.map(summarizeStream);
    result.stream = {
      ...summarizeStream(stream),
      durationSec: durationSec(stream, mediaVideo),
      masterUrl: stream.masterUrl || null,
      backupUrls: stream.backupUrls || [],
    };
    result.file = path.join(opts.out, base + '.mp4');
    if (!opts.dryRun) {
      ensureOutDir(opts.out);
      const dl = await downloadTo(candidateUrls(stream), result.file, opts);
      result.bytes = dl.bytes;
      result.sizeMatched = stream.size ? dl.bytes === stream.size : null;
      if (result.sizeMatched === false) {
        warnings.push(`下载字节数 ${dl.bytes} 与页面声明 ${stream.size} 不一致（文件已保留，建议检查能否播放）`);
      }
    }
  } else {
    const images = note.imageList || [];
    result.images = images.map((im, i) => ({
      index: i + 1,
      width: im.width || null,
      height: im.height || null,
      url: im.urlDefault || im.urlPre || null,
    }));
    result.files = [];
    if (!opts.dryRun) {
      ensureOutDir(opts.out);
      const pad = String(images.length).length;
      for (let i = 0; i < images.length; i++) {
        const urls = [...new Set([images[i].urlDefault, images[i].urlPre].filter(Boolean).map(httpsUpgrade))];
        if (!urls.length) {
          warnings.push(`第 ${i + 1} 张图片没有地址，跳过`);
          continue;
        }
        const buf = await downloadBuffer(urls, opts);
        const ext = sniffExt(buf) || '.jpg';
        const p = path.join(opts.out, `${base}-${String(i + 1).padStart(pad, '0')}${ext}`);
        fs.writeFileSync(p, buf);
        result.files.push({ path: p, bytes: buf.length, ext });
      }
    }
  }

  if (opts.info && !opts.dryRun) {
    const infoPath = path.join(opts.out, base + '.info.json');
    const { warnings: _w, resolved: _r, ok: _o, base: _b, ...rest } = result;
    fs.writeFileSync(infoPath, JSON.stringify(rest, null, 2));
    result.infoFile = infoPath;
  }
  return result;
}

function fmtBytes(n) {
  return `${(n / 1048576).toFixed(1)} MB`;
}

function printResult(r, opts) {
  if (opts.json) {
    console.log(JSON.stringify(r));
    return;
  }
  const n = r.note;
  console.log(`标题: ${n.title || '(无)'}`);
  console.log(`作者: ${n.author || '(未知)'}${n.time ? `   时间: ${n.time.slice(0, 10)}` : ''}`);
  const desc = firstLine(n.desc);
  if (desc && desc !== n.title) console.log(`简介: ${desc.slice(0, 200)}${desc.length > 200 ? '…' : ''}`);
  if (n.tags.length) console.log(`标签: ${n.tags.join(' / ')}`);
  console.log(`类型: ${n.type === 'video' ? '视频' : '图文'}   ID: ${n.id || '?'}`);
  if (r.resolved) console.log(`短链已解析: ${n.url}`);

  if (n.type === 'video') {
    for (const s of r.streams) {
      const picked = r.stream && s.codec === r.stream.codec && s.size === r.stream.size && s.height === r.stream.height;
      console.log(
        `流: [${s.codec}] ${s.width}x${s.height} ${s.fps ?? '?'}fps ${s.size ? fmtBytes(s.size) : '?'} ${s.qualityType || ''}${picked ? '  ← 选用' : ''}`,
      );
    }
    if (r.stream?.durationSec) console.log(`时长: ${r.stream.durationSec} 秒`);
    if (r.file) {
      if (r.bytes != null) {
        console.log(`已下载: ${r.file}   (${r.bytes} bytes，${r.sizeMatched === false ? '大小与声明不一致' : '大小一致'})`);
      } else {
        console.log(`将下载: ${r.file}   [${r.stream.codec} ${r.stream.width}x${r.stream.height}]`);
      }
    }
  } else {
    console.log(`图片: ${r.images.length} 张`);
    for (const f of r.files) console.log(`已下载: ${f.path}   (${f.bytes} bytes)`);
    if (opts.dryRun && r.images.length) console.log(`将下载到: ${path.join(opts.out, r.base + '-01…')}`);
  }
  if (r.infoFile) console.log(`元数据: ${r.infoFile}`);
  for (const w of r.warnings) console.log(`警告: ${w}`);
  if (r.file || r.files.length) {
    const target = r.file || r.files.map((f) => f.path).join(' | ');
    console.log(`OK ${target}${opts.dryRun ? '   (dry-run，未下载)' : ''}`);
  }
}

function printError(e, url, json) {
  if (json) {
    console.log(JSON.stringify({ ok: false, url, error: { code: e.code || 'ERROR', message: e.message, hint: e.hint || null } }));
    return;
  }
  console.error(`失败: ${e.message}`);
  if (e.hint) console.error(`提示: ${e.hint}`);
}

async function runBatch(file, opts) {
  if (!fs.existsSync(file)) throw new XhsError('NO_FILE', `找不到文件 ${file}`);
  const lines = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  if (!lines.length) throw new XhsError('EMPTY', '文件里没有链接');

  const results = [];
  let failed = 0;
  for (const [i, u] of lines.entries()) {
    if (!opts.json) console.log(`\n===== [${i + 1}/${lines.length}] ${u}`);
    try {
      const r = await processUrl(u, opts);
      results.push(r);
      if (!opts.json) printResult(r, opts);
    } catch (e) {
      failed++;
      results.push({ ok: false, url: u, error: { code: e.code || 'ERROR', message: e.message, hint: e.hint || null } });
      if (!opts.json) printError(e, u, false);
    }
  }
  if (opts.json) console.log(JSON.stringify(results));
  else console.log(`\n完成: ${lines.length - failed} 成功, ${failed} 失败`);
  if (failed) process.exitCode = 1;
}

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) {
    console.error(`需要 Node 18+（当前 ${process.versions.node}）`);
    process.exit(2);
  }
  const opts = parseArgs(process.argv.slice(2));
  if (opts.cmd === 'help') {
    console.log(USAGE);
    return;
  }
  if (opts.cmd === 'batch') {
    try {
      await runBatch(opts.file, opts);
    } catch (e) {
      printError(e, opts.file, opts.json);
      process.exit(1);
    }
    return;
  }
  const o = opts.cmd === 'info' ? { ...opts, dryRun: true } : opts;
  try {
    const r = await processUrl(opts.url, o);
    printResult(r, o);
  } catch (e) {
    printError(e, opts.url, o.json);
    process.exit(1);
  }
}

main();
