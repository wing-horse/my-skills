// 小红书图文卡片：HTML/CSS 排版 → headless Chrome 2x 截图 → Pillow 加颗粒/缩放
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const SKILL_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = join(SKILL_ROOT, 'assets');
const WORK = process.env.XHS_CARDS_TMP || 'D:\\dsh-tmp\\xhs-cards';
const PROFILE = join(WORK, 'chrome-profile');
const RAW = join(WORK, 'raw');
const PORT = Number(process.env.XHS_CARDS_PORT || 9333);

const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : def; };
const deckPath = arg('deck');
const OUT = arg('out');
const PYTHON = arg('python', process.env.PYTHON || 'python');
if (!deckPath || !OUT) {
  console.error('用法: node render.mjs --deck <deck.json> --out <输出目录> [--python <python.exe>] [--art <线稿.png>] [--accent R,G,B] [--vignette R,G,B]');
  process.exit(1);
}
const deck = JSON.parse(readFileSync(deckPath, 'utf8'));
// 主题可换：线稿文件、点缀色（书名/页码/分隔线）、暗角色。默认仍是「奶油纸 + 小孩线稿 + 焦糖」
const ART_FILE = deck.art || arg('art', join(ASSETS, 'child-line.png'));
const ACCENT = deck.accent || arg('accent', '176,106,74');
const VIGNETTE = deck.vignette || arg('vignette', '122,84,52');
// 纸色（上/中/下）、顶部暖光、正文色、次要文字色（RGB 串）。默认仍是奶油纸
const PAPER0 = deck.paper0 || arg('paper0', '#fdf8ef');
const PAPER1 = deck.paper1 || arg('paper1', '#f8f0e3');
const PAPER2 = deck.paper2 || arg('paper2', '#f2e8d7');
const GLOW = deck.glow || arg('glow', '247,206,150');
const TEXT = deck.text || arg('text', '#3a2b22');
const INK = deck.ink || arg('ink', '58,43,34');
const ART = 'data:image/png;base64,' + readFileSync(ART_FILE).toString('base64');

const CHROME = process.env.CHROME_PATH
  || (existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');

const BOOK = deck.book;
const AUTHOR = deck.author || '';
const CARDS = deck.cards || [];
if (!BOOK || !CARDS.length) { console.error('deck 需要 book 和 cards'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
mkdirSync(RAW, { recursive: true });


const css = `
  * { margin:0; padding:0; box-sizing:border-box; }
  html,body { width:1080px; height:1440px; overflow:hidden; }
  body {
    background:
      radial-gradient(1000px 720px at 50% 6%, rgba(${GLOW},.45), rgba(${GLOW},0) 62%),
      linear-gradient(180deg, ${PAPER0} 0%, ${PAPER1} 50%, ${PAPER2} 100%);
    font-family:"Noto Serif SC","Source Han Serif SC",STSong,SimSun,serif;
    color:${TEXT}; position:relative;
  }
  .art { position:absolute; inset:0; background-repeat:no-repeat; background-image:url("${ART}");
         background-size:cover; background-position:center; opacity:.13; }
  .art.strong { opacity:.16; }
  .art.soft { opacity:.11; background-size:cover; background-position:center 54%; }
  .vignette { position:absolute; inset:0; background:
      radial-gradient(120% 90% at 50% 45%, rgba(0,0,0,0) 56%, rgba(${VIGNETTE},.14) 100%); }
  .frame { position:absolute; inset:64px; border:1px solid rgba(${INK},.11); }
  .brand { position:absolute; top:96px; left:96px; font-size:22px; letter-spacing:8px; color:rgba(${ACCENT},.62); }
  .page  { position:absolute; bottom:96px; right:96px; font-size:20px; letter-spacing:3px; color:rgba(${ACCENT},.55); }

  .stage { position:absolute; inset:0; display:flex; flex-direction:column; justify-content:center; padding:0 132px; }

  .quote { font-size:${deck.quoteSize || 60}px; line-height:${deck.quoteLH || 1.9}; letter-spacing:1.5px; color:${TEXT};
           white-space:pre-line; text-shadow:0 1px 0 rgba(255,255,255,.7); }
  .rule  { width:56px; height:1px; background:rgba(${ACCENT},.55); margin:56px 0 0; }
  .src   { font-size:25px; letter-spacing:4px; color:rgba(${INK},.55); margin-top:44px; }

  .hook  { font-size:88px; line-height:1.62; letter-spacing:5px; white-space:pre-line;
           color:${TEXT}; text-shadow:0 1px 0 rgba(255,255,255,.55); }
  .cover-foot { position:absolute; bottom:118px; left:132px; font-size:26px; letter-spacing:4px; color:rgba(${INK},.48); }

  .end-title { font-size:80px; letter-spacing:10px; line-height:1.7; color:${TEXT}; }
  .end-text  { margin-top:64px; font-size:31px; line-height:2.05; letter-spacing:2px; color:rgba(${INK},.68); white-space:pre-line; }
  .end-cta   { position:absolute; bottom:132px; left:132px; right:132px; font-size:25px; letter-spacing:3px;
               color:rgba(${INK},.52); border-top:1px solid rgba(${INK},.14); padding-top:28px; }

  /* 合集封面：字要大，缩略图里只靠标题识别 */
  .coll-label { font-size:24px; letter-spacing:12px; color:rgba(${ACCENT},.78); margin-bottom:40px; }
  .coll-title { font-size:104px; line-height:1.48; letter-spacing:4px; color:#2d201a;
                white-space:pre-line; text-shadow:0 1px 0 rgba(255,255,255,.5); }
  .coll-sub   { margin-top:40px; font-size:31px; line-height:1.95; letter-spacing:2px;
                color:rgba(${INK},.66); white-space:pre-line; }
`;

function page(body, artClass = '', hideBrand = false) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${css}</style></head>
  <body>
    <div class="art ${artClass}"></div><div class="vignette"></div><div class="frame"></div>
    ${hideBrand ? '' : `<div class="brand">${BOOK}</div>`}
    ${body}
    <script>
      const q = document.getElementById('q');
      if (q) {
        let fs = parseFloat(getComputedStyle(q).fontSize);
        const max = 1440 - 2 * 200;
        while (q.scrollHeight > max && fs > 32) { fs -= 2; q.style.fontSize = fs + 'px'; }
      }
      document.fonts.ready.then(() => { document.body.dataset.ready = '1'; });
    </script>
  </body></html>`;
}

function html(card) {
  if (card.kind === 'collection') {
    return page(`
      <div class="stage" style="padding-bottom:16px">
        <div class="coll-label">${card.label || '合集'}</div>
        <div class="coll-title">${card.title}</div>
        <div class="rule"></div>
        <div class="coll-sub">${card.sub || ''}</div>
      </div>
      <div class="cover-foot">${card.foot || ''}</div>`, 'strong', true);
  }
  if (card.kind === 'cover') {
    return page(`
      <div class="stage" style="padding-bottom:24px">
        <div class="hook">${card.hook}</div>
        <div class="rule"></div>
        <div class="src">${AUTHOR} ·《${BOOK}》</div>
      </div>
      <div class="cover-foot">${card.foot}</div>`, 'strong');
  }
  if (card.kind === 'end') {
    return page(`
      <div class="stage">
        <div class="end-title">${card.title}</div>
        <div class="end-text">${card.text}</div>
      </div>
      <div class="end-cta">${card.cta}</div>`);
  }
  return page(`
    <div class="stage">
      <div class="quote" id="q">${card.text}</div>
      <div class="rule"></div>
      <div class="src">《${BOOK}》 · ${AUTHOR}</div>
    </div>
    <div class="page">${card.page}</div>`, 'soft');
}

// ---------------------------------------------------------------- CDP

async function ensureChrome() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1200) });
    if (r.ok) return;
  } catch { }
  const child = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
    '--font-render-hinting=none', 'about:blank',
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 60; i++) {
    await sleep(400);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1200) });
      if (r.ok) return;
    } catch { }
  }
  throw new Error('headless Chrome 启动失败');
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    });
    ws.addEventListener('close', () => { for (const p of pending.values()) p.reject(new Error('CDP 断开')); pending.clear(); });
    ws.addEventListener('open', () => resolve({
      ws,
      send: (method, params = {}, ms = 60000) => {
        const mid = ++id;
        return new Promise((res, rej) => {
          pending.set(mid, { resolve: res, reject: rej });
          ws.send(JSON.stringify({ id: mid, method, params }));
          setTimeout(() => { if (pending.has(mid)) { pending.delete(mid); rej(new Error('CDP 超时: ' + method)); } }, ms);
        });
      },
    }), { once: true });
    ws.addEventListener('error', () => reject(new Error('ws error')), { once: true });
  });
}

await ensureChrome();
const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
const c = await connect(tab.webSocketDebuggerUrl);
await c.send('Page.enable');
await c.send('Runtime.enable');
await c.send('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1440, deviceScaleFactor: 2, mobile: false });
const { frameTree } = await c.send('Page.getFrameTree');
const frameId = frameTree.frame.id;

for (let i = 0; i < CARDS.length; i++) {
  const card = CARDS[i];
  await c.send('Page.setDocumentContent', { frameId, html: html(card) });
  for (let k = 0; k < 150; k++) {
    await sleep(80);
    const r = await c.send('Runtime.evaluate', { expression: 'document.body?.dataset.ready||""', returnByValue: true });
    if (r.result.value === '1') break;
  }
  await sleep(250);
  const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, 90000);
  const tag = card.name || (card.kind === 'quote' ? card.page.replace(/[^\w\u4e00-\u9fa5]/g, '') : card.kind);
  const name = `${String(i + 1).padStart(2, '0')}-${tag}.png`;
  writeFileSync(join(RAW, name), Buffer.from(shot.data, 'base64'));
  console.log('rendered', name);
}
c.ws.close();
console.log('rendered ->', RAW);

const finArgs = [join(SKILL_ROOT, 'scripts', 'finish.py'), RAW, OUT];
if (argv.includes('--preview')) finArgs.push('--preview');   // 默认不出预览图
const fin = spawnSync(PYTHON, finArgs, { stdio: 'inherit' });
if (fin.error || fin.status !== 0) {
  console.error('\n[警告] 后处理(Pillow)没跑成功。原始 2x 图在: ' + RAW);
  console.error('      可用 --python 指定带 Pillow 的 python.exe 后重跑。');
  process.exit(fin.status || 1);
}
rmSync(RAW, { recursive: true, force: true });
console.log('done ->', OUT);
process.exit(0);



