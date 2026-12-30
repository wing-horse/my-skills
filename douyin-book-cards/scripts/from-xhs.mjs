#!/usr/bin/env node
/**
 * 从小红书版 deck 派生抖音版 deck：
 *   - 张数 7 → 6（默认丢掉最短的一句，通常是最抽象的那句）
 *   - 字号 60 → 72，行高 1.86
 *   - 封面换成结论式钩子（--hook "行1|行2|行3"）
 *   - 逐行检查宽度，超了直接报警（72px 每行 ≤ 11 个汉字）
 *
 * 用法：
 *   node from-xhs.mjs --deck <小红书deck.json> --out <抖音deck.json>
 *        [--drop "目录"] [--hook "我不是懒|是心里那个小孩|太累了"] [--size 72]
 *        [--caption <小红书文案.md>] [--out-caption <抖音文案.md>]
 */
import { readFileSync, writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : def;
};

const deckPath = arg('deck');
const outPath = arg('out');
if (!deckPath || !outPath) {
  console.error('用法: node from-xhs.mjs --deck <in.json> --out <out.json> [--drop 页码] [--hook "a|b|c"] [--size 72]');
  process.exit(1);
}

const size = Number(arg('size', 72));
const lh = Number(arg('lh', 1.86));
const deck = JSON.parse(readFileSync(deckPath, 'utf8'));
const cards = deck.cards || [];
const quotes = cards.filter((c) => c.kind === 'quote');
const cover = cards.find((c) => c.kind === 'cover');
const end = cards.find((c) => c.kind === 'end');

// --- 挑掉一句
const dropPage = arg('drop');
let kept = quotes;
if (dropPage) {
  kept = quotes.filter((q) => q.page !== dropPage);
  if (kept.length === quotes.length) console.warn(`⚠ 没找到 page=${dropPage} 的卡片，改为按长度自动丢`);
}
if (kept.length === quotes.length && quotes.length > 4) {
  const shortest = [...quotes].sort((a, b) => a.text.replace(/\s/g, '').length - b.text.replace(/\s/g, '').length)[0];
  kept = quotes.filter((q) => q !== shortest);
  console.log(`自动丢弃最短的一句: [${shortest.page}] ${shortest.text.replace(/\n/g, ' / ')}`);
}

// --- 封面钩子
const hookArg = arg('hook');
const newCover = { ...cover };
if (hookArg) {
  newCover.hook = hookArg.split('|').map((s) => s.trim()).join('\n');
  newCover.foot = `左滑 · ${kept.length} 句话，说给总在自责的你`;
} else {
  console.warn('⚠ 没给 --hook，封面还是小红书那版。抖音建议改成结论式（3 行，每行 ≤8 字）');
}

// --- 逐行宽度检查（1080 宽 - 左右各 132 内边距 = 816）
const usable = 816;
const letterSpacing = 1.5;
const maxPerLine = Math.floor((usable + letterSpacing) / (size + letterSpacing));
let bad = 0;
for (const q of kept) {
  for (const line of q.text.split('\n')) {
    const chars = [...line].length;
    if (!chars) continue;
    const width = chars * size + (chars - 1) * letterSpacing;
    if (width > usable) {
      bad++;
      console.warn(`⚠ 超宽 ${width.toFixed(0)}px > ${usable}px：[${q.page}] ${line}（${chars} 字，建议 ≤${maxPerLine}）`);
    }
  }
}
if (!bad) console.log(`✓ 行宽检查通过（${size}px，每行最多 ${maxPerLine} 字）`);

// --- 结尾 CTA：抖音是关注型，不是收藏型
const newEnd = { ...end };
const ctaArg = arg('cta');
if (ctaArg && newEnd) {
  newEnd.cta = ctaArg;
} else if (newEnd) {
  console.warn('⚠ 结尾 CTA 还是小红书那版（收藏…）。抖音建议改成关注型：--cta "关注我，第二部分讲……"');
}

const outDeck = {
  book: deck.book,
  author: deck.author,
  quoteSize: size,
  quoteLH: lh,
  cards: [newCover, ...kept, newEnd].filter(Boolean),
};
writeFileSync(outPath, JSON.stringify(outDeck, null, 2) + '\n', 'utf8');
console.log(`写出 ${outPath}：${outDeck.cards.length} 张（封面 1 + 引文 ${kept.length} + 结尾 1）`);

// --- 文案骨架
const capPath = arg('caption');
const outCap = arg('out-caption');
if (capPath && outCap) {
  const src = readFileSync(capPath, 'utf8');
  const m = src.match(/## 正文\s*\n([\s\S]*?)(?=\n## |\n?$)/);
  const body = m ? m[1].trim() : '';
  if (!body) console.warn('⚠ 没从原文案里找到「## 正文」段落，抖音文案只生成骨架');
  const today = new Date().toISOString().slice(0, 10);
  const md = `---
module: 读书博主
date: ${today}
---

# 抖音版 · 文案

> 配 ${outDeck.cards.length} 张图（3:4，${size}px 大字版）。
> 抖音没有独立标题，**描述的第一行就是标题**。

## 描述第一行（别和封面重复）

封面已经把结论说了，第一行改成"后来呢"——推荐直接用正文第一句：

- 这里填正文第一句（例：有很长一段时间，我下班回家想学点东西。）

更想吃搜索流量时，才把关键词放前面（代价：和封面重复一次）：

- 内在小孩 我不是懒，是心里那个小孩太累了

## 正文

${body}

## 话题（5 个，发布时从联想候选里点选）

#内在小孩 #心理学 #自我成长 #情绪内耗 #${deck.book}

## 配乐

钢琴 / 氛围类，慢速，音量压到 30% 以下。

## 发布提醒

- 首图已经是结论，描述第一行别重复封面原话。
- 不写「治疗」「治愈」这类承诺（疗愈类内容审核偏严）。
- 别传带第三方水印的图。
- 图文是脚本排版的原创图，不是 AI 生成图；文案若用 AI 辅助，按平台规范自行声明。
`;
  writeFileSync(outCap, md, 'utf8');
  console.log(`写出 ${outCap}（正文 ${body.length} 字，标题待改）`);
}
