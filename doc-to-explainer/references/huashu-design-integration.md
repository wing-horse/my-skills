# Huashu Design 集成规范

## 安装状态与职责

已安装上游 `alchaincyf/huashu-design` v4.1.0，固定提交 `a2a4e94041c445cf87ff3d1d316c40c10178c305`，通用目录 `~/.agents/skills/huashu-design/`，本机为 `C:\Users\Mengj\.agents\skills\huashu-design\`。MIT，459 个文件。Node 依赖与 Python 的 Playwright、Pillow、python-pptx、pypdfium2 已安装。

本机没有下载 Playwright 自带 Chromium；安装副本的 `polish.py`、`design_lint.py` 已加最小兼容回退，依次使用 `HUASHU_CHROME`、系统 Chrome、系统 Edge。上游文件更新后若覆盖此回退，先确认脚本改用现有浏览器再运行。上游 Python 探测可能仍显示 `playwright(py) ✗`（它检查 bundled browser）；实测系统 Chrome 截图与体检可运行。

职责固定如下：

| 层 | 主责技能 | 决定什么 | 不决定什么 |
|---|---|---|---|
| 内容与叙事 | `doc-to-explainer`、`audit-rubric`、`reading-video-style-research` | 事实、逻辑、闭环、讲述原型、少字文案、页序、备注、诚信边界 | 不靠临时代码硬撑最终审美 |
| 视觉与打磨 | `huashu-design` | 三方向探索、真实素材、风格样张、字体/版式/层级、截图打磨、事实型设计体检 | 不改写书的观点，不编用户个人经历，不裁决最终技术运行时 |
| 现场运行时 | `guizang-ppt-skill` | 单文件横版翻页、双屏演讲者模式、计时、注释、观众屏同步 | 不承担多方向审美探索；沿用选定视觉语法实现页面 |

`huashu-design` 自己也能做最终 HTML deck、PDF 与可编辑 PPTX。它是视觉设计层的上游权威；一旦选用它的 deck 模块做最终稿，就按它的 `deck_index`／`deck-stage` 运行时完成，不再叠 Guizang runtime。

## 每次书籍 deck 的顺序

1. **内容先冻结**：完成审查、`brief.md`、讲述原型、中心主题、每页任务与口播预算。未完成前不做花哨视觉。
2. **读上游当前说明**：`~/.agents/skills/huashu-design/SKILL.md`、`references/modules/deck.md`，按需读 materials、typography、polish-loop、directions、steady-track。若上游版本已更新，以当前版本为准并把冲突记入项目。
3. **开工**：在目标项目目录执行本机命令：

```powershell
python "C:\Users\Mengj\.agents\skills\huashu-design\scripts\hd.py" start deck "<书名> 读书分享"
```

它读取本机偏好、外观账与素材能力；不把其中路径或私人偏好写进对外成品。输出目录默认仍为 `E:\AI-output\<书名>\`。

4. **做三方向真实初稿**：同一份内容做 3 个方向，每个先做封面 + 最难的代表页（或另一最能体现该书的设计页）。区别必须是骨架、气质、题材锚点，不是同一模板的三种颜色。可以使用 Huashu 的 92 个样张/`steady` 轨道作为起点；不能拿水彩风筝模板复制到其他书。
5. **体检三版**：

```powershell
python "C:\Users\Mengj\.agents\skills\huashu-design\scripts\hd.py" drafts "<a.html>" "<b.html>" "<c.html>" --kind deck
```

该命令生成逐页截图、接触表与设计体检。代理必须打开真实截图逐张看，修掉明显失败，再写 `polish-log.md` 看到的最伤三处。不要只把脚本警告当审美结论。

6. **停一次给用户选**：回复只展示三版的截图路径/预览和每版一句“这个设计里什么只属于这本书”。无结构化提问工具时用编号清单，结束当前回合等选择。未选、超时、只说继续都不算选定。
7. **豁免**：只有用户本次明确说“不用选方向／直接做完／一版就行”。把原话记进项目 `direction-approved.md`，内部比较多个候选后直接完成；不要虚构用户选择。
8. **选定后一次做完**：不再请用户确认每一页。按选择建立共享 token、网格、字体角色、母题与页面语法，完成整份 deck；每页一个主角、标题串起来就是整场论证。
9. **逐屏打磨**：用 Huashu `polish.py shot` 或所选引擎的等价逐页截图，人工查看，每轮只修最伤的结构问题再查手艺；把看过什么、改了什么写进 `polish-log.md`。用 `design_lint.py check` 查字号、对比、裂图、控制台错误、模板装饰事实。非视觉品味仍由用户偏好优先。
10. **收工**：Huashu 为最终引擎时运行 `hd.py finish ... --kind deck --project <书名>`；Guizang 为最终引擎时运行 Guizang presenter validator、浏览器逐页截图与可访问性检查，不把 Guizang 文件伪装成 Huashu deck 交付。

## 最终运行时选择

| 用户的主要目的 | 最终引擎 | 原因 |
|---|---|---|
| 现场演讲、要独立演讲者窗口/观众屏/计时/激光笔/圈选 | `guizang-ppt-skill` | 双屏演讲运行时更完整；把三方向选中的视觉语法转进 Guizang 模板，保留它自己的翻页与备注结构 |
| 要一份高度定制的视觉作品、发链接、导出 PDF，或之后还要可编辑 PPTX | `huashu-design` deck | 三方向与打磨直接落到最终多文件 HTML／1920×1080 deck；不局限于 Guizang 预置风格 |
| 实用书、框架和数据多，结构比展示个性重要 | `html-ppt` 或 Huashu deck | 仍先做主题方向判断；可复用比较/流程/时间线，避免把每个观点做成卡片 |

用户明确指定最终格式/引擎时从其指定。若视觉方向三稿选的是 Huashu deck，而用户最后要求现场双屏模式，视觉语法沿用，交付运行时改由 Guizang 承担；页面需要重新按 Guizang 16:9 viewport 实现并验证，不能把两套 CSS/JS 塞进同一文件。

## Huashu deck 与 Guizang 的页面契约差异

- Huashu 默认 `deck_index.html`：一页一个 HTML，1920×1080，px 定位，页面 CSS 隔离；适合每页差异大、精致排版、批量导出。
- Guizang Style A：一个 HTML 内多个 `<section class="slide" data-slide-id>`，使用它自己的响应式字体、翻页、演讲者 runtime 和 `SPEAKER_NOTES`。
- 只能选一个最终运行时。不要把 Huashu 的 `deck_index` iframe 外壳再包进 Guizang；也不要把 Guizang 的 section 当 Huashu deck 页面交去导出。

## 冲突优先级

1. 用户本次明确的格式、风格、是否跳过方向选择。
2. 内容事实、原文/引文边界和用户私人经历边界（不得由上游设计技能覆盖）。
3. 视觉过程采用 Huashu 当前 `SKILL.md`：三方向、真实资产、看图打磨、设计体检。
4. 最终页面的模板与运行时采用选定引擎自己的文档。

Huashu 的“只停两次”与本流程一致：一次内容/素材关键缺口，一次三方向选择；其余默认继续。材料缺失不编造，字体/数据/图片均要可回查。

## 本机验证记录

- `skill-creator quick_validate.py`：`Skill is valid!`
- npm 依赖：25 个包安装成功。
- Python 依赖：Playwright、Pillow、python-pptx、pypdfium2 安装成功。
- `polish.py shot <样张> --viewport 1440x900`：成功生成 round-1 PNG、接触表和 `polish-log.md`。
- `design_lint.py check <样张>`：成功返回字体、模板装饰等事实型提示。
- 本机默认 `python` 为 3.15；如某脚本依赖不兼容，先报告版本问题，不静默跳过本应完成的设计检查。
