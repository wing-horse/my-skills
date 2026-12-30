---
name: huawei-cloud-notes
description: 把华为云空间（cloud.huawei.com）某个备忘录文件夹里的笔记，连文字带图片导出，写进 Obsidian 仓库的同名文档，图片落到 attachments。用户给出 cloud.huawei.com 的备忘录链接、要求导出/迁移华为备忘录时使用。
whenToUse: 用户贴出 #/notepad/note/... 链接，或说「把华为备忘录导进 Obsidian / 导出这个文件夹的笔记」时。
---

# 华为云空间备忘录 → Obsidian

一条链接进来，一篇带图的笔记出去。本 skill 自带脚本，**不要**手动去抓 Cookie 或解密 Chrome 数据库。

## 前置条件

- Node 18+（本机 `node -v` 已是 v24）；脚本零依赖。
- 本机有 Chrome 或 Edge。
- 用户本人能扫码（华为账号登录只能扫码，别尝试用密码/接口登录）。
- **临时文件固定在 D 盘**：`D:\dsh-tmp\huawei-cloud-notes\`（Chrome 临时 profile、`chrome.pid`、`preview.md`）。不用系统盘，也不要改回 `%LOCALAPPDATA%`。要换盘用 `DSH_TMP=E:\dsh-tmp`。查看实际路径：

```powershell
node "S:\my-skills\huawei-cloud-notes\scripts\huawei-notes.mjs" paths
```

## 流程（严格按 5 步走）

### 1. 解析链接

链接形如：

```
https://cloud.huawei.com/home#/notepad/note/<笔记本uuid>/<kind>/<笔记guid>
```

脚本自动解析。注意 uuid 里是 `$` 不是 `-`（例：`d53cb826$51f3$4587$ab1d$49ad5b8268dc`），**原样**使用。

### 2. 起浏览器，让用户扫码

```powershell
node "S:\my-skills\huawei-cloud-notes\scripts\huawei-notes.mjs" login --url "<用户给的链接>"
```

- 会开一个**独立临时 profile** 的 Chrome 窗口（配置在 `D:\dsh-tmp\huawei-cloud-notes\chrome-profile`）并监听 9222 端口，阻塞等待登录（默认 300 秒）。
- 同时用 `ask_user_question` 或直接文字告诉用户：「请在刚弹出的 Chrome 窗口扫码登录，完成后告诉我」。
- 看到 `登录成功。` 即可进入下一步。窗口**不要关**，import 还要用它。

### 3. 确认文件夹内容

```powershell
node "...\huawei-notes.mjs" list --url "<链接>"
```

打印笔记本名、笔记条数、每条的 guid/日期/标题。核对条数与用户预期是否一致；不一致就停下来问，不要硬导。

### 4. 导出并写入仓库

```powershell
node "...\huawei-notes.mjs" import --url "<链接>" --vault "F:\Shimengjie-Obsidian\Shimengjie-Obsidian-Life"
```

行为：

| 项 | 规则 |
|---|---|
| 目标文档 | 仓库里**同名**文档（忽略开头的 emoji/符号）；找不到就在仓库根建 `<笔记本名>.md`。可用 `--doc` 指定。 |
| 文档正文 | 首行 `# 笔记本名`，每篇笔记一个 `## 章节名`（自动去掉标题里的笔记本名前缀），下面标 `> 记录于 YYYY-MM-DD`，正文与图片严格按原文顺序。 |
| 批注标签 | 每段用户批注前自动加一行加粗的 `**触动我的内容：**`（已有同款标签的不重复加）；页码行仍单独加粗，不加标签。 |
| frontmatter | 保留原文档已有字段，补 `module`（取文档所在顶层目录名）、`date`、`source`。 |
| 图片 | `<vault>\attachments\<笔记本名>-NN.jpg`，NN 按书内顺序连续编号；正文用 `![[文件名]]` 引用。 |
| 旧文档 | 若目标文档已有正文且不是上次导入的（没有 `华为云空间备忘录` 标记），先备份成 `.bak-<时间戳>.md` 再覆盖。 |
| 页码行 | `第 91 页，共鸣` 这类短行自动加粗，便于扫读。 |
| **四色整理** | 写完**自动调用 `book-note-four-color`** 把新内容转成 `**【黄·P91】金句/原文** #书签/金句`（幂等，已转过的不动）。加 `--no-four-color` 可关闭。 |
| **图片 OCR** | 紧接着**自动调用 `image-ocr-to-notes`**，在每张 `![[图]]` 下面插一个**围栏代码块**，语言标记是 `ocr`（三反引号 + ocr 开头那行）。**不是**折叠 callout——图片和识字结果都直接展开，顺序是 `![[图]]` → 空行 → `ocr` 代码块 → 空行 → 下一段。加 `--no-ocr` 关闭。 |

先跑 `--dry-run` 看结构和字数，确认后再正式写。加 `--no-images` 只导文字。

### 4.5 只导一条笔记（不导整本）

用户只给了一条笔记的链接、又不想动整本时，用 `note` 子命令：

```powershell
node "...\huawei-notes.mjs" note `
  --url "<链接>" `
  --out "D:\dsh-tmp\hw-export\note.md" `
  --images-dir "F:\...\attachments" `
  --module 阅读输入
```

同样会在写完后自动跑四色整理。若要并进现有文档，导出后自己把正文（去掉 frontmatter 和 H1）追加进去，标题降一级用 `###`。

### 5. 清理

`import` 默认在成功后**自动关闭临时 Chrome 并删除临时目录**（`D:\dsh-tmp\huawei-cloud-notes`，空的 `D:\dsh-tmp` 根目录保留）。
需要留着会话再导下一本时加 `--keep-session`，用完再跑：

```powershell
node "...\huawei-notes.mjs" cleanup --port 9222
```

## 验收

写完后必须自查，别只看「写入成功」：

1. `![[...]]` 的数量 == 下载的图片数量；
2. 每个 `![[名字]]` 都能在 `attachments\` 里找到同名文件；
3. 抽查图片文件头是 `FFD8FF`（JPEG）——附件名常写 `.png`，实际是 JPEG，脚本已按文件头纠正扩展名；
4. 文档 `module` 与所在顶层目录一致；
5. 章节数 == `list` 给出的条数。

## 坑（都踩过）

- **`note/query` 的 `startCursor` 必填**，传空会返回 `{"Result":{"code":"202010005","desc":"params is null"}}`。必须先用 `simplenote/query` 拿 `startCursor`。
- **列表接口是全账号的**，不按文件夹过滤。用笔记 `data.tag_id === 笔记本uuid` 过滤，别把未分类的笔记一起导出。
- **不要试图解密 Chrome 的 Cookies 数据库**：新版 Chrome 独占锁 + App-Bound 加密。走 CDP 在页面里 `fetch` 或复用页面 Cookie 直连下载。
- **图片别在页面里 base64 搬运**：几十 MB 会卡死 CDP。用页面导出 Cookie，Node 直连 `/proxy/v1/download/...`。
- **附件 URL 路径要整段 encode**：`/v2/dataSync/callback/v1/1001/kind/<kind>/record/<noteGuid>/assets/<assetId>`。
- **9222 端口被占用**时先 `list` 试试能否复用；不行换 `--port 9223`。
- **D 盘不可写 / 想换盘**：`DSH_TMP=<新根目录>`，脚本会在其下建 `huawei-cloud-notes`；别退回到 C 盘的 `%LOCALAPPDATA%`。
- **附件下载偶发 403**（body: `OUTER_SERVICE_ERROR` / `settings ... is not found in the token service`）：先把页面导航到那条笔记（`Page.navigate` + 等几秒）让 token 刷新，再下载就好；也可以直接重试一次。不是 Cookie 的问题，别去折腾登录。
- **单条导出用 `note` 子命令**，不要用 `import`（那会把整本都导出来）。
- **导出后自动跑四色**：脚本会 `spawnSync` 调 `book-note-four-color`。找不到脚本只警告、不失败（可设 `FOUR_COLOR_SCRIPT` 指定路径）；四色整理本身失败也不影响已写好的文件。
- **四色是幂等的**，所以对整篇文件跑是安全的；但它只认「位置 + 类型」这种元数据行，纯散文不会被误改。
- **图片 OCR 也是幂等的**（图片后 3 行内已有语言标记为 `ocr` 的围栏代码块就跳过，脚本靠这个前缀判断；所以别把它改写成 callout，否则下次重跑会重复插入），但识别质量一般：Windows OCR 错字多，只适合当检索，不适合直接引用。OCR 默认走 MinerU 官方 API（不是 MCP，MCP 的 parse 接口稳定 404），单张 20-40 秒，32 张约 3-5 分钟，所以放在最后一步。
- **大图**：一本书几十张、上百 MB 很正常，先告知用户体积，再问要不要压缩。

## 安全

- 全部读写都发生在用户自己已登录的浏览器会话里，只涉及用户自己的账号。
- 不要把 Cookie 值打印到对话里、不要落盘到仓库；临时 profile 用完即删。
- 用户仓库里的个人内容（日记、心理记录）不主动扩散。

## 参考

接口字段、响应结构、正文 XML 格式见 `references/api.md`。
