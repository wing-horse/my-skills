# 渲染引擎协作与验收

## 按成品路由

| 成品 | 首选引擎 | 选择依据 |
|---|---|---|
| 要高度定制的视觉成品、发链接或导出 PDF | `huashu-design` deck | 三方向真实初稿、真实素材、逐屏截图打磨、设计体检；不局限于预置主题 |
| 小说、文学、传记、历史、人文现场演讲 | `guizang-ppt-skill` Style A + Huashu 视觉方向 | 保留双屏演讲者模式；视觉语法采用 Huashu 选定方向 |
| 人物/机制/证据并重的社科、科普、方法类 deck | `html-ppt` 的编辑/学术风格起步，重做为本书主题 | 比较、流程、步骤、时间线、引文和清单易复用 |
| 数据/框架密集、需要瑞士网格与强对比 | `guizang-ppt-skill` Style B；或 `html-ppt` | 主问题只影响一家，不混用运行时 |
| 普通文档的一页解释 | `answer-me-with-html` | 推理、概念、比较、报告、少量图表 |
| 架构、时序、状态、流程文档 | `archify` | 节点、连接、路径追踪和强校验 |

风格选择先于引擎选择。一本书是文学小说但可在事实/分析页使用清晰结构，不需要因此换一套引擎；用页面节奏解决。

## 已安装位置

默认通用目录为 `~/.agents/skills/`，本机为 `C:\Users\Mengj\.agents\skills\`：

- `huashu-design/SKILL.md`
- `guizang-ppt-skill/SKILL.md`
- `html-ppt/SKILL.md`
- `big-pics-little-words/SKILL.md`、`design-artifact/SKILL.md`、`html-diagram/SKILL.md`
- `answer-me-with-html/SKILL.md`
- `archify/SKILL.md`

每次读实际安装版本的上游说明；本文件只是本项目路由约定。

## Huashu Design（视觉设计总监）

所有新的书籍视觉设计先按 [Huashu Design 集成规范](huashu-design-integration.md) 执行。先冻结 `brief.md`，再运行 `hd.py start deck`；做三种骨架与气质不同的真实方向，跑 `hd.py drafts` 生成截图和体检，把三版给用户选择。只有用户本次明确豁免才跳过选择，并把原话写进 `direction-approved.md`。

选定方向后一次完成，逐屏打开截图修改并记录 `polish-log.md`。Huashu 是最终引擎时按它的 `deck_index` / `deck-stage` 契约和 `hd.py finish` 交付；Guizang 是最终引擎时只把选定视觉语法转进 Guizang，不混装两套运行时。Huashu 不决定书的论点、引文或个人经历。

## Guizang PPT Skill（现场演讲运行时）

1. 读 `~/.agents/skills/guizang-ppt-skill/SKILL.md`、`references/layouts.md`、`references/components.md`、`references/themes.md`、`references/presenter-mode.md`、`references/checklist.md`。叙事/人文默认 Style A，不用 Style B 的咨询风处理小说。
2. 按上游确认叙事弧、页数、主题与页面 ID。用户已给丰富书籍笔记/PPT 时可直接提案一套明确默认并制作，不必逐项追问。
3. 复制 `assets/template.html` 到 `E:\AI-output\<书名>\index.html`。选最接近的预设（文学怀旧常从 `kraft-paper` 起步）或用上游 `scripts/gz-theme.mjs brand` 根据书的主题色生成受约束主题。不要手改 `GZ:TOKENS` 源文件；项目专属的视觉层写进 deck 自己的 CSS，或放外部小样式文件再由交付方式决定是否内联。
4. 用上游布局/组件作起点，把 Huashu 选定方向的视觉语法（颜色角色、字体、母题、构图、节奏）转进 Guizang。Guizang 的排版、翻页与演讲者 runtime 保留；书的插画与内容由本书定义。未经三方向选择或豁免，不直接进最终稿。
5. 每个 `<section class="slide ..." data-slide-id="...">` 稳定 ID；在 `SPEAKER_NOTES` 按同 ID 写 purpose、talk、transition、minutes。正式演讲补齐备注，不猜未提供的现场动作。
6. 图片是页面素材，不要把标题/正文烘焙进图片。叙事 deck 的主图可满幅/大面积使用；避免把每段文案塞进卡片。
7. 运行上游校验：

```powershell
node "C:\Users\Mengj\.agents\skills\guizang-ppt-skill\scripts\validate-presenter-mode.mjs" "E:\AI-output\<书名>\index.html"
```

8. 用 Chrome/Edge 在 1600×900 实际逐页截图查看。上游 Playwright 不可用时仍可用浏览器 headless 截图；不能因校验器只做静态检查就省略目检。

注意：上游要求检查更新时，如果安装目录不是 git 仓库或网络不可用，按它的说明记录无法检查并继续。AGPL-3.0 上游的源码与模板保持原许可声明，不把其代码伪装成自有代码。

## html-ppt（结构化非虚构与备用 deck 引擎）

1. 读 `~/.agents/skills/html-ppt/SKILL.md` 及 `references/themes.md`、`layouts.md`、`presenter-mode.md`。
2. 从 `templates/deck.html` 或最接近的完整模板/单页布局起步，输出目录独立；保持其 `assets/` 相对依赖或把运行必需资源整理到输出目录，确保无需构建。
3. 36 个主题只作起点。为书项目写一个 `book-theme.css` 或在主题变量上覆盖有限 token，使配色符合本书 DNA；不要混搭 Guizang runtime。
4. 选择真正适合内容的页面组件：时间线、对比、步骤、引文、统计。每页仍只承担一个叙事任务，避免看到布局库就把每页做成不同信息图。
5. 演示者备注放对应 `aside.notes`，按上游 S 键演讲者模式规范。若使用其内置校验/渲染脚本则运行；至少做 runtime 语法检查与浏览器逐页截图。
6. 上游默认字体可能依赖 Google Fonts；离线演示必须提供本地/系统字体回退，不能因断网造成大标题换行裁切。

## 直接 HTML 还是先做 PPTX

默认直接做 HTML：

- 中文正文保持真实文本和响应式布局，不在图片转码/PDF 转换中失真。
- 翻页、总览、触屏、备注、计时和演讲者视图都能直接保留。
- 可编辑源仍是 HTML/CSS/JSON，Agent 可逐页修改和截图验证。

用户明确要 `.pptx` 时才走 Huashu Design 的原生 PPTX 模块或其他原生 PowerPoint 流程（`html-ppt` 不产 PPTX），不要用“先生成 PPT 再截屏转 HTML”作为默认链路，它会丢文本可选择性和交互。

## 内容门

- 对照 `brief.md` 核对结论、人物、事实、数字、引文及限定条件；页面不出现未经来源支持的新事实。
- `BLOCKER` 作为问题/冲突/待补明确呈现；`QUALIFY` 紧邻相关结论；`EDITORIAL` 在重排中解决。
- 区分原文引用、主题概述、AI 连接解释与开放讨论；不编用户私人经历。
- 无 TODO、模板占位、假图表数据、装饰 Lorem Ipsum、失效按钮。

## 书籍 deck 视觉门

- 首屏 2–5 秒能识别书名、核心画面和情绪；整套像一本书的视觉世界，不像换书名的模板。
- 每页一个主任务、一个视觉重心、少量必要文字；标题/正文正常可读；装饰不压关键物。
- 相邻页面有节奏变化；母题重复但含义/构图有进展；不同书不复用视觉符号。
- 1600×900 桌面与约 390px 窄屏无文字碰撞/主图关键内容裁切/异常溢出；触屏滑动可用；减少动态有效。
- 引文在页面与备注中都不超过原文；无法核实者改为摘要并标明。

## 文档 explainer 引擎（模式 B）

### Answer me with HTML

1. 读 `~/.agents/skills/answer-me-with-html/SKILL.md`，按格式把文案改成短 Markdown 稿。
2. 根据信息形状选 flow/state/sequence/ER/chart/steps/annot/ask 等组件；默认 `sheet`，确有层级时 `explorer`。
3. 本机入口：

```powershell
node "C:\Users\Mengj\.agents\skills\answer-me-with-html\scripts\am.mjs" render ".\draft.am.md" -o "E:\AI-output\<源文件名>\explainer.html" --no-open --style 80
```

4. 修订改 Markdown 源稿并重渲染；`am lint` 只查文案。不要手改压缩产物。

### Archify

1. 读 `~/.agents/skills/archify/SKILL.md`，先建真实节点、连接、状态、证据，再写类型化 JSON。
2. 用技能内 `bin/archify.mjs` 执行生成、校验与交付；遵循诊断修复，不用虚构拓扑或数据。
3. 只有帮助解释时启用故事、动效或 3D；保留可编辑源与通过证据。

## 交付摘要

- `index.html`（或 `explainer.html`）与 `brief.md` 的绝对路径；deck 说明图片目录。
- 引擎、主题名与一句设计概念。
- 闭环状态；关键 `BLOCKER` / `QUALIFY` 或“未发现明显问题”。
- 实际完成的校验与视觉检查，不声称没做过的检查。
