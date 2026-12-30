#!/usr/bin/env node
/**
 * 读书笔记「四色书签」整理器
 *
 * 把语音/手写留下的零散标注行（位置 + 类型），合并成一条四色标记 + 标签：
 *
 *   **第 36 页至第 39 页**        →  **【黄·P36-39】金句/原文** #书签/金句
 *   金句共鸣
 *
 *   **第 88 页至第 91 页**        →  **【蓝·P88-91】观点** #书签/观点
 *   观点
 *
 * 幂等：已经转成 【…】 的行不会再被处理。
 * 只改「位置/类型」这类元数据行，正文一个字不动（跑完会自检）。
 *
 * 用法：
 *   node four-color.mjs <笔记.md>            # 预演（默认，不写盘）
 *   node four-color.mjs <笔记.md> --apply    # 落盘（先备份到 D 盘）
 *   node four-color.mjs <笔记.md> --apply --no-backup
 *   node four-color.mjs <笔记.md> --tmp E:\dsh-tmp
 *
 * 依赖：Node 18+，零第三方包。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';

// ---------------------------------------------------------------- 四色定义

const COLORS = [
  { color: '黄', label: '金句/原文', tag: '金句', words: ['金句共鸣', '京剧共鸣', '金句', '原文', '名句', '京剧'] },
  { color: '蓝', label: '观点', tag: '观点', words: ['观点', '新知', '洞见'] },
  { color: '粉', label: '疑问', tag: '疑问', words: ['疑问', '疑惑', '问题', '反对', '反驳'] },
  { color: '绿', label: '行动', tag: '行动', words: ['行动', '应用', '落地', '实践'] },
];

// 「共鸣」按用户口径视作「金句/原文」（历史上是手误），放在黄组最后匹配
const RESONANCE = { color: '黄', label: '金句/原文', tag: '金句', words: ['共鸣'] };

// ---------------------------------------------------------------- 工具

const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 百: 100 };

function cn2num(s) {
  if (/^\d+$/.test(s)) return Number(s);
  let section = 0, num = 0;
  for (const ch of s) {
    if (ch === '十' || ch === '百') {
      section += (num || 1) * CN[ch];
      num = 0;
    } else if (ch in CN) num = CN[ch];
  }
  return section + num;
}

const stripFmt = (l) => l.replace(/\*\*/g, '').trim();
const stripTail = (s) => s.replace(/[，,。；;：:？?！!\s]+$/, '');

/** 位置行？支持：位置/地址 + 第N节 + 序言 + 第N页 / 目录页 / 第N页至第M页 / 12 页 */
function isPosLine(line) {
  const s = stripTail(stripFmt(line));
  if (!s) return false;
  if (/^P\d{1,4}(?:\s*[-~/]\s*\d{1,4})?/i.test(s)) return s.length <= 40;
  if (/^(位置|地址|地点|页码)/.test(s)) return /页|目录/.test(s);
  if (/^目录页?$/.test(s)) return true;
  return /^(第\s*[0-9一二三四五六七八九十百]+\s*[节章])?\s*(序言)?\s*(第\s*)?[0-9一二三四五六七八九十百]+\s*页/.test(s);
}

/** 类型行？「类型…」「我的感受/反应」或单独一个类型词 */
function isTypeLine(line) {
  const s = stripTail(stripFmt(line));
  if (!s) return false;
  if (/^(类型|我的(感受|反应))/.test(s)) return true;
  return COLORS.some((c) => c.words.includes(s)) || RESONANCE.words.includes(s);
}

const isMeta = (l) => isPosLine(l) || isTypeLine(l);

/** 从文本里抽 P 标签 */
function parsePos(text) {
  let s = stripFmt(text);
  s = s.replace(/类型.*$/, '').replace(/我的(感受|反应).*$/, '');
  if (/目录/.test(s)) return '目录页';
  const already = s.match(/P\d{1,4}(?:\s*[-~/]\s*\d{1,4})?/i);
  if (already) return already[0].toUpperCase().replace(/\s+/g, '');
  const pages = [...s.matchAll(/(\d+|[一二三四五六七八九十百]+)\s*页/g)].map((m) => cn2num(m[1]));
  if (!pages.length) return null;
  const joiner = /[至到~～—–]/.test(s) ? '-' : '/';
  const label = pages.length === 1 ? `P${pages[0]}` : `P${pages[0]}${joiner}${pages[1]}`;
  return /序言/.test(s) ? `序言${label}` : label;
}

/** 从文本里抽类型（按出现顺序去重） */
function parseTypes(text) {
  const found = [];
  const push = (c) => { if (!found.some((f) => f.label === c.label)) found.push(c); };
  // 逐词扫描，记录首次出现位置，保证「共鸣，观点」顺序不乱
  const hits = [];
  for (const c of [...COLORS, RESONANCE]) {
    for (const w of c.words) {
      const at = text.indexOf(w);
      if (at >= 0) hits.push({ at, c });
    }
  }
  hits.sort((a, b) => a.at - b.at);
  for (const h of hits) push(h.c);
  return found;
}

function markerOf(pos, types) {
  const colors = [...new Set(types.map((t) => t.color))].join('+');
  const labels = types.map((t) => t.label).join(' + ');
  const tags = [...new Set(types.map((t) => `#书签/${t.tag}`))].join(' ');
  return `**【${colors}·${pos}】${labels}** ${tags}`;
}

// ---------------------------------------------------------------- 主流程

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const apply = args.includes('--apply');
const noBackup = args.includes('--no-backup');
const tmpArg = args.indexOf('--tmp');
const TMP_ROOT = tmpArg >= 0 ? args[tmpArg + 1] : (process.env.DSH_TMP || 'D:\\dsh-tmp');

if (!file) {
  console.log('用法: node four-color.mjs <笔记.md> [--apply] [--no-backup] [--tmp <目录>]');
  process.exit(1);
}
if (!existsSync(file)) {
  console.error('文件不存在: ' + file);
  process.exit(1);
}

const src = readFileSync(file, 'utf8');
const lines = src.split('\n');
const out = [];
const changes = [];
const skipped = [];

for (let i = 0; i < lines.length; i++) {
  if (!isMeta(lines[i])) { out.push(lines[i]); continue; }

  // 收集一个元数据块：最多 1 个位置行 + 1 组类型行（允许中间夹空行）
  const block = [i];
  let hasPos = isPosLine(lines[i]);
  let hasType = isTypeLine(lines[i]) && !hasPos;
  let j = i + 1;
  while (j < lines.length) {
    let k = j;
    if (lines[k].trim() === '') {
      while (k < lines.length && lines[k].trim() === '') k++;
      if (k >= lines.length) break;
    }
    if (!isMeta(lines[k])) break;
    const pos = isPosLine(lines[k]);
    const typ = isTypeLine(lines[k]) && !pos;
    if (pos && (hasPos || hasType)) break;
    if (typ && hasType) break;
    if (pos) hasPos = true;
    if (typ) hasType = true;
    for (let n = j; n <= k; n++) block.push(n); // 连同中间空行
    j = k + 1;
  }

  const joined = block.map((n) => stripTail(stripFmt(lines[n]))).join('，');
  const pos = parsePos(joined);
  const types = parseTypes(joined);

  if (!pos || !types.length) {
    skipped.push({ line: i + 1, text: stripFmt(lines[i]), why: !pos ? '没有页码' : '没有可识别的类型' });
    out.push(lines[i]);
    continue;
  }

  const marker = markerOf(pos, types);
  changes.push({
    lines: block.filter((n) => stripFmt(lines[n])).map((n) => n + 1),
    from: block.map((n) => stripFmt(lines[n])).filter(Boolean).join(' ／ '),
    rawFrom: block.map((n) => stripFmt(lines[n])).filter(Boolean),
    to: marker,
  });
  out.push(marker);
  i = block[block.length - 1]; // 吃掉同组其余元数据行及其间的空行
}

const result = out.join('\n');

console.log(`扫描 ${file}`);
console.log(`识别 ${changes.length} 个标注块`);
for (const c of changes) console.log(`  L${c.lines.join(',')}  ${c.from}\n        → ${c.to}`);
if (skipped.length) {
  console.log(`\n跳过 ${skipped.length} 行（需人工确认）：`);
  for (const s of skipped) console.log(`  L${s.line}  ${s.why}: ${s.text}`);
}

if (!changes.length) {
  console.log('\n没有需要转换的内容（可能已经整理过）。');
  process.exit(0);
}

if (!apply) {
  console.log('\n[dry-run] 未写入。确认无误后加 --apply 落盘。');
  process.exit(0);
}

// 备份到 D 盘
let backup = null;
if (!noBackup) {
  const dir = join(TMP_ROOT, 'book-note-four-color');
  mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  backup = join(dir, `${ts}-${basename(file)}`);
  writeFileSync(backup, src, 'utf8');
}

writeFileSync(file, result, 'utf8');

// ---------------------------------------------------------------- 自检
const after = readFileSync(file, 'utf8');
const problems = [];
const count = (s, re) => (s.match(re) || []).length;

if (count(after, /!\[\[/g) !== count(src, /!\[\[/g)) problems.push('图片引用数量变了');
if (count(after, /^---$/gm) !== count(src, /^---$/gm)) problems.push('分隔线数量变了');
if (count(after, /\*\*【/g) !== count(src, /\*\*【/g) + changes.length) problems.push('新增标记数量不对');

const norm = (l) => stripFmt(l);
const beforeNonEmpty = new Set(src.split('\n').map(norm).filter(Boolean));
const afterNonEmpty = new Set(after.split('\n').map(norm).filter(Boolean));
const lost = [...beforeNonEmpty].filter((l) => !afterNonEmpty.has(l));
const metaLost = new Set();
for (const c of changes) for (const part of c.rawFrom) metaLost.add(part);
const unexpected = lost.filter((l) => !metaLost.has(l));
if (unexpected.length) problems.push(`有 ${unexpected.length} 行非元数据内容消失`);

console.log(`\n已写入 ${file}（${lines.length} → ${after.split('\n').length} 行）`);
if (backup) console.log(`备份：${backup}`);
if (problems.length) {
  console.error('\n自检未通过：');
  for (const p of problems) console.error('  ! ' + p);
  if (unexpected.length) for (const l of unexpected.slice(0, 10)) console.error('    - ' + l);
  process.exit(2);
}
console.log('自检通过：图片、分隔线、正文均未丢失，只替换了元数据行。');
