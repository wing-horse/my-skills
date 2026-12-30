#!/usr/bin/env node
/**
 * 从四色标注过的读书笔记里，抽出可用的「书上原文」，供选句做卡片。
 *
 * 笔记里的结构是：
 *   **【黄·P65】金句/原文** #书签/金句
 *   ```
 *   书上的原话……
 *   ```
 *
 * 用法：
 *   node extract.mjs <笔记.md>                 # 默认只取黄（金句/原文）
 *   node extract.mjs <笔记.md> --colors 黄,蓝   # 多色
 *   node extract.mjs <笔记.md> --json          # 输出 JSON，方便喂给 deck
 */
import { readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--'));
const flag = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : def;
};
const colors = String(flag('colors', '黄')).split(/[,，]/).map((s) => s.trim()).filter(Boolean);
const asJson = argv.includes('--json');

if (!file) {
  console.error('用法: node extract.mjs <笔记.md> [--colors 黄,蓝] [--json]');
  process.exit(1);
}

const lines = readFileSync(file, 'utf8').split('\n');
const items = [];

for (let i = 0; i < lines.length; i++) {
  const m = lines[i].match(/^\*\*【([^·】]+)·([^】]+)】([^*]+)\*\*/);
  if (!m) continue;
  const [, color, page, label] = m;
  if (!colors.includes(color)) continue;

  // 只在「下一条标注之前」找代码块，避免串到别人的引文
  let limit = lines.length;
  for (let n = i + 1; n < lines.length; n++) {
    if (/^\*\*【/.test(lines[n])) { limit = n; break; }
  }

  let j = i + 1;
  while (j < limit && !/^\s*```/.test(lines[j])) j++;
  if (j >= limit) continue;
  const start = j + 1;
  let k = start;
  while (k < limit && !/^\s*```/.test(lines[k])) k++;
  if (k >= limit) continue;

  const text = lines.slice(start, k).join('\n').trim();
  if (text) items.push({ color, page: page.trim(), label: label.trim(), text });
}

if (asJson) {
  console.log(JSON.stringify(items, null, 1));
} else {
  console.log(`${items.length} 条（颜色: ${colors.join('/')}）`);
  for (const it of items) {
    const one = it.text.replace(/\s+/g, ' ');
    console.log(`\n[${it.color} ${it.page}] ${one.slice(0, 120)}${one.length > 120 ? '…' : ''}`);
  }
}
