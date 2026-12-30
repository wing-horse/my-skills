---
name: xhs-book-cards
description: 把一本书的读书笔记（带四色书签标注的 md）做成小红书图文卡片：1080×1440、奶油纸底、小孩线稿虚影、宋体正文，输出 7 张左右 PNG + 文案（默认不出预览拼图）。用户说「把这本书做成小红书图文」「出一套书摘卡片」时使用。
whenToUse: 用户要把读书笔记/书摘转成小红书图文、要做书籍类图卡、或要沿用「疗愈你的内在小孩」那套奶油底样式出图时。
---

# 书摘 → 小红书图文卡片

一套固定视觉：**奶油纸底 + 手绘小孩线稿虚影 + 宋体正文 + 焦糖色点缀**。
换书只换文字，背景/字体/版式不变——这是用户明确要求的「同样的背景」。

## 视觉基调（不要改，除非用户要求）

| 项 | 值 |
|---|---|
| 画布 | 1080×1440（3:4），2 倍渲染后缩到 1x |
| 底色 | `#fdf8ef → #f8f0e3 → #f2e8d7` 竖向渐变 + 顶部暖光 `rgba(247,206,150,.45)` |
| 线稿 | `assets/child-line.png`（手绘单线小孩），内容页 11%，封面 16% |
| 正文 | Noto Serif SC（思源宋体），60px / 行高 1.9 / 字距 1.5px，色 `#33261f` |
| 点缀 | 焦糖 `rgba(176,106,74,.55)`：书名、页码、分隔线 |
| 纸颗粒 | 后处理加高斯噪声 σ=5 |

细节参数见 `references/design-system.md`。

## 流程

### 1. 抽句子

```powershell
node "S:\my-skills\xhs-book-cards\scripts\extract.mjs" "<笔记.md>"
node "...\extract.mjs" "<笔记.md>" --colors 黄,蓝 --json   # 要 JSON 时
```

只取「黄（金句/原文）」通常够；需要观点/行动再加颜色。

### 2. 选 5 句 + 写 deck.json

按 `graphic-content-creation` 的规矩：**3-7 张**，封面是钩子不是书名，每张只讲一件事，最后一张带 CTA。

```json
{
  "book": "疗愈你的内在小孩",
  "author": "施琪嘉",
  "cards": [
    { "kind": "cover", "hook": "你心里，住着一个\n没长大的孩子", "foot": "左滑 · 5 句话，说给那个没被好好爱过的小孩" },
    { "kind": "quote", "text": "内在小孩不会随着\n我们的年龄增长而消失。\n\n他会永远像一个孩子，\n躲在我们内心的角落里。", "page": "序言" },
    { "kind": "end", "title": "看见，就是爱。", "text": "孩子会在父母注视自己的喜悦眼光中\n看到自己。\n\n—— 爱利克·埃里克森", "cta": "收藏这篇，留给那个还没被好好爱过的小孩" }
  ]
}
```

**断行必须手写**（`\n`）：每行 ≤ 13 个汉字。中文自动折行会拆出「自/卑」这种孤字，很难看。
空白行（`\n\n`）用来分段。

选句红线：**只选书上的话**，不选用户自己的私事（感情、家人、咨询记录）。

### 3. 渲染

**输出目录固定用「主题 / 第 N 篇」两级结构**（vault 里已经这么放了）：

```
读书博主\主题：<主题名>\
└── 第N篇：<书名或篇名>-NN\
    ├── 小红书版\   ← 本 skill 输出
    │   ├── 01-cover.png … 07-end.png
    │   └── 第N篇：文案-小红书版.md
    └── 抖音版\     ← douyin-book-cards 输出
```

`NN` 是两位篇号（01、02…），和文件夹里的「第N篇」对应。每次先建好这一层的路径再渲染：

```powershell
$root = "F:\Shimengjie-Obsidian\Shimengjie-Obsidian-Life\读书博主\主题：<主题名>"
$ep   = "第1篇：<书名>-01"
$out  = Join-Path $root "$ep\小红书版"

node "S:\my-skills\xhs-book-cards\scripts\render.mjs" `
  --deck "D:\dsh-tmp\deck.json" `
  --out $out `
  --python "C:\Users\Mengj\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
```

python 路径用 `load_workspace_dependencies` 拿，要带 Pillow + numpy。
输出：`01-cover.png`、`02-<页码>.png`…、`07-end.png`，单张约 2 MB。**默认不生成预览拼图**；需要时给 render.mjs 加 `--preview`。

渲染是 2 倍尺寸截图，再由 `finish.py` 缩到 1080×1440、加纸颗粒（不拼预览）。

### 4. 写正文（这一步最容易做错）

**写「我这阶段的感受」，不是书评。**

用户明确否过一版：开头介绍书、列「为什么值得读」一二三、列「适合谁」四个 bullet、结尾说「这 7 张图是第一部分」——全部生硬，读者会被拽出情绪。

六段式：

1. 一个具体的生活切片（时间 + 场景 + 动作 + 脑子里那句话，要具体到「能拍出来」）
2. 「我一直以为这是××」——先给一个读者也有的自我误判
3. 书里那句话（只引 1 句，用「看到一句话，我停了很久」带出来）
4. 转折：「原来不是……是……」
5. 共鸣段：`看见什么？` 或 `如果你也——`，三个短句，句式对齐
6. 落点：一句情绪，不总结、不升华、不写「希望我们都能」

硬规则：

- 不提书的目录/结构/几堂课，不提「这几张图」；
- 不编用户没说过的事；细节优先取他自己笔记里的原话（那种别人抄不走）；
- 第三人姓名、感情经历、咨询内容一律不写；
- 标题 ≤20 字，口语，不用书名号开头。

完整骨架、自检清单和真实的反面/正面改写见 `references/copywriting.md`。

### 5. 交付

`小红书版\` 里放：`01-cover.png` … `0N-end.png`、`第N篇：文案-小红书版.md`。（不再放 `00-预览.png`）
文案 md 用「第N篇」前缀，和文件夹名对得上（例：`第1篇：文案-小红书版.md`）。

正文写完先过一遍 `references/copywriting.md` 的自检 8 条。

## 合集封面（可选）

做抖音/小红书**合集**的封面时，用 `kind: "collection"` 卡片，视觉与书摘卡同源：

```json
{
  "book": "普通人的心理学自救指南",
  "cards": [
    { "kind": "collection", "name": "合集封面", "label": "合集",
      "title": "普通人的\n心理学自救指南",
      "sub": "读给内耗、讨好、\n总在自责的你",
      "foot": "每期一本心理学书 · 更新中" }
  ]
}
```

- 标题 104px、两行，每行 ≤7 字；这是缩略图里唯一能看清的东西，别再塞第三行。
- 不显示左上角书眉（合集不需要书名）。
- **抖音合集封面上传尺寸 750×1000（3:4）**：先出 1080×1440，再等比缩到 750×1000，另存一份 JPG 更好传。
- 合集封面单独放 `主题：xxx\合集封面\`，不要混进 `第N篇` 目录。

## 平台变体

同一套图可以发两个平台，但参数和文案要分开出，分别落在 `小红书版\` 和 `抖音版\`：

| | 小红书 | 抖音图文 |
|---|---|---|
| 张数 | 7（封面 + 5 句 + 结尾） | 6（封面 + 4 句 + 结尾） |
| 字号 | 默认 60 | deck 里加 `"quoteSize": 72, "quoteLH": 1.86` |
| 封面 | 情绪式（你心里，住着一个没长大的孩子） | 结论式（我不是懒／是心里那个小孩／太累了） |
| 文案重心 | 有用、可收藏 | 情绪、像在说话 |
| 标题 | 20 字内 | **描述第一行**；别和封面重复，用正文第一句开场 |
| 话题 | 越多越好 | 5 个，且发布时从联想候选里点选 |
| 音乐 | 不需要 | 必须有，钢琴/氛围，音量压低 |

抖音侧细节、派生脚本见 `douyin-book-cards` skill；图片 3:4 不用改，不要带第三方水印，疗愈类内容不写「治疗/治愈」承诺。

## 坑（都踩过）

- **不要用 CSS 平铺噪点**：2 倍渲染时大图平铺会让渲染进程崩溃（`Page.captureScreenshot` 卡死）。噪点放后处理。
- **不要用 SVG `feTurbulence` 做底纹**：同上，直接崩。
- **headless 截图要用 `Page.setDocumentContent`**，别用超长 data URL 导航。
- **字体**：本机有 `Noto Serif SC`（`C:\Windows\Fonts\NotoSerifSC-VF.ttf`），没有就退回 STSong/SimSun，版式不变但气质差一截。
- **文字溢出**：模板里自带自动缩字号（60→32px），长句优先自己断行，别指望它。

## 换风格（整套配色可以按书换，版式不动）

**优先用 deck 字段 / CLI 参数，不要直接改 CSS**（`render.mjs` 已参数化，默认值仍是奶油纸）：

| deck 字段 / 参数 | 作用 | 默认 |
|---|---|---|
| `art` / `--art <png>` | 线稿文件（1080×1440 透明 PNG） | `assets/child-line.png` |
| `accent` / `--accent R,G,B` | 点缀色：书眉、页码、分隔线、合集标签 | `176,106,74`（焦糖） |
| `paper0` `paper1` `paper2` / `--paper0…` | 纸底渐变上/中/下 | `#fdf8ef #f8f0e3 #f2e8d7` |
| `glow` / `--glow R,G,B` | 顶部暖光 | `247,206,150` |
| `text` / `--text #hex` | 正文色 | `#3a2b22` |
| `ink` / `--ink R,G,B` | 次要文字（作者行、页脚、外框） | `58,43,34` |
| `vignette` / `--vignette R,G,B` | 四周暗角 | `122,84,52` |

**已有主题线稿**：
- `assets/child-line.png`：小孩，暖棕，配奶油纸（《疗愈你的内在小孩》系列）
- `assets/riverbank-line.png`：河岸（蹲坐的蛤蟆 + 芦苇 + 水波 + 蜻蜓），青绿 `rgb(36,112,78)`，配淡青绿纸 —— 由 `scripts/draw-riverbank.py` 生成，为《蛤蟆先生去看心理医生》做的（对齐原书封面的绿色）

淡青绿那套的完整参数（第五篇实测）：

```json
{
  "art": "S:\\my-skills\\xhs-book-cards\\assets\\riverbank-line.png",
  "accent": "24,94,66",
  "paper0": "#f7fbf5", "paper1": "#eef6ef", "paper2": "#e3f0e7",
  "glow": "198,230,210",
  "text": "#23342c", "ink": "38,62,48", "vignette": "72,102,86"
}
```

其它换法：

- 换线稿姿势：改 `scripts/draw-child.py`（或 `draw-riverbank.py`）里的坐标再跑一遍，会覆盖对应 assets。
- 深色版历史稿在 `D:\dsh-tmp\xhs-gen\backup-dark`，不推荐再用（用户明确要浅色）。

## 参考

- `references/design-system.md`：颜色、字号、间距、层级的完整参数
- `references/copywriting.md`：正文的六段式骨架、语言规则、自检 8 条、正反例
- `references/playbook.md`：**某本书的四期复盘**（多期怎么拆、选句标准、卡片死规矩、操作清单）。⚠️ 只是一本书的经验，参考不照抄
- 用户自备的小红书 skill（`S:\my-skills\xiaohongshu-skills\skills\01-内容创作`）：
  `graphic-content-creation`（3-7 张、封面钩子）、`cover-design`、`title-writing`（标题 ≤20 字）、`graphic-layout`
