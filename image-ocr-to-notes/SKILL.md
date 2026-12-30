---
name: image-ocr-to-notes
description: 给笔记里的图片补上机器识别出来的文字：在每张 ![[图]] 下面插入一个语言标记为 ocr 的围栏代码块。华为云笔记同步完之后自动跑，也可以单独用来把书页照片转成可搜索文字。
whenToUse: 笔记里有一堆书页/截图，文字搜不到；或 huawei-cloud-notes 刚导入了带图片的笔记，需要把图片里的字补进正文。
---

# 图片 OCR 回填到笔记

在每张 `![[图.jpg]]` 下面插一个语言标记为 `ocr` 的围栏代码块：

````markdown
![[第三章-01.jpg]]

```ocr
就会认为"我不配拥有最好的东西"。
除了父母和其他家庭成员对孩子的态度，社会价值观和民俗习惯也会造成……
```
````

**不是折叠 callout**：按普通代码块原样展开，等宽显示，和用户自己写的批注一眼就能分开，照样能搜索、能复制。也正因为用的是代码块，别把它改写成 `> [!quote]-`——`annotate.mjs` 靠围栏前缀判断是否已补过，改了重跑会重复插入。

## 两个 provider

| provider | 状态 | 说明 |
|---|---|---|
| **mineru**（默认） | ✅ | 调 MinerU **官方 API** `https://mineru.net/api/v4`，本地图片先申请上传地址、PUT 上去、轮询解析、下载 zip 取 `full.md`。识别质量接近原文，标点也准。 |
| **windows** | ✅ 备用 | 系统自带 `Windows.Media.Ocr`，离线、不联网，但错字多，只适合应急。 |

> ⚠️ **不要用 MCP 的 `parse_documents`**：那个 MCP 服务把请求打到
> `staging.mineru.org.cn/api/v1/agent/parse/url`，稳定 404；而且它只能吃公网 URL。
> 同一个 token 直接调 `mineru.net/api/v4` 是通的——所以这里绕过 MCP，直连官方 API。

## 用法

```powershell
# 默认 MinerU，先 dry-run 看会动哪些
node "S:\my-skills\image-ocr-to-notes\scripts\annotate.mjs" "<笔记.md>" --attachments "<vault>\attachments"

# 落盘
node "...\annotate.mjs" "<笔记.md>" --attachments "<vault>\attachments" --apply
```

| 参数 | 作用 |
|---|---|
| `--provider mineru\|windows` | 默认 mineru |
| `--limit N` | 只处理前 N 张（试水） |
| `--ocr-json map.json` | 用外部算好的 `{"图名": "文字"}`，只负责插入 |
| `--apply` | 真写盘 |

token 来源：环境变量 `MINERU_TOKEN`，或自动读 `~/.dsh/profiles/desktop/cordis.patch.yml` 里的 `Bearer sk-…`。

## 行为

- **幂等**：图片后 3 行内已有以 `ocr` 开头的围栏代码块（脚本常量 `MARK` 匹配这个前缀）就跳过。
- 只认独占一行的 `![[图]]`（带 `|300` 别名也认）。
- 清洗：去 HTML 注释、去 markdown 图片语法、去纯符号行、合并连续重复行。
- 单张失败不影响其它；最后报「写入 / 跳过 / 失败」。

## 速度

MinerU 每批 8 张、单张平均 20-40 秒。32 张大约 3-5 分钟，所以它是**同步之后自动跑的最后一步**，前面导出/四色都不受它影响。

## 接在华为云同步之后

`huawei-cloud-notes` 导出成功后会自动依次调用：

```
book-note-four-color（四色） → image-ocr-to-notes（图片 OCR）
```

`--no-ocr` 可单独关掉。

## 坑

- **`ocr-win.ps1` 必须 UTF-8 with BOM**：Windows PowerShell 5.1 读无 BOM 脚本会按 GBK 解，中文全乱、直接语法报错。
- **必须用 `powershell.exe`（5.1）** 跑 Windows OCR，`pwsh` 7 没有 WinRT 投影。
- **MinerU 上传的是原图**：书页照片会传到 MinerU 云端解析，介意的话加 `--provider windows` 走本地。
- **MinerU 免费额度有每日限制**，一次几十张没问题；如果报额度错误，第二天再跑，或用 `--limit` 分批。
