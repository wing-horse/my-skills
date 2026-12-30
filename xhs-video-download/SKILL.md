---
name: xhs-video-download
description: 下载小红书视频笔记的 mp4（也支持图文笔记的全部图片）。用自带脚本解析帖子页面内嵌的 __INITIAL_STATE__ 拿直链下载，无需登录、零依赖。用户给出 xiaohongshu.com 或 xhslink.com 的帖子链接并要求下载/保存视频或图片时使用；不负责小红书运营、文案、数据分析。
whenToUse: 用户贴出小红书帖子链接（带 xsec_token 的完整分享链接最好）并说「下载这个视频 / 保存下来 / 存到本地 / 批量下这几个」时。
---

# 小红书视频下载

一条链接进来，一个 mp4 出去。本 skill 自带脚本，**不要**用 `web_fetch` 抓页面（会被弹到登录页），**不要**把脚本改回全局 `fetch`（会被 WAF 拦，见「坑」），也不要去找第三方解析站。

## 前置条件

- Node 18+（本机 v24），脚本零依赖，只用 `node:https`。
- **下载目录固定为 `D:\dsh-tmp`**（脚本默认值，不存在会自动建）。不用系统盘，也不要改回当前目录；除非用户明确点名别的目录，**不要传 `--out`**。换盘用环境变量 `DSH_TMP=<其他盘>\dsh-tmp`。
- 链接最好带 `xsec_token` 参数（App 或网页「分享 → 复制链接」得到的完整地址）。没有它多半拿不到数据。
- 不需要登录。只有想解锁更高清晰度时才考虑 `--cookie`。
- 直连即可，不依赖系统代理（验证过走代理和直连结果一样）。

## 流程

### 1. 直接下载（默认）

```powershell
node "S:\my-skills\xhs-video-download\scripts\xhs-download.mjs" download "<帖子链接>"
```

- 文件落到 `D:\dsh-tmp\`：视频笔记 → `<标题>.mp4`；图文笔记 → `<标题>-01.jpg`、`-02.jpg`…（按文件头纠正扩展名，可能是 webp/png）。
- 文件名自动取笔记标题（去掉 Windows 非法字符、最长 80 字）；要指定用 `--name <名>`。
- 默认选 h264 里分辨率最高的一档（兼容性最好）；`--codec h265|av1|any` 可换。
- 成功时最后一行是 `OK <文件路径>`。大小与页面声明不一致会打「警告」但保留文件。
- 首参是 URL 时可省略 `download`。

### 2. 先看信息再决定

```powershell
node "...\xhs-download.mjs" info "<链接>"
```

只解析不下载，列出标题/作者/简介/标签和每个可用流（编码、分辨率、体积），最后一行标 `(dry-run，未下载)`。加 `--json` 给程序读。

### 3. 批量

```powershell
node "...\xhs-download.mjs" batch "D:\links.txt" --out "<目录>"
```

一行一个链接，`#` 开头是注释。逐条下载，失败的跳过并继续，最后汇总成功/失败数；有失败时退出码 1。

### 选项速查

| 选项 | 作用 |
|---|---|
| `--out <dir>` | 改输出目录。默认固定 `D:\dsh-tmp`，只有用户明确要求别的目录时才传 |
| `--name <base>` | 指定文件名（不含扩展名） |
| `--codec <c>` | `h264`(默认) / `h265` / `av1` / `h266` / `any`（任一编码里最高分辨率） |
| `--info` | 额外写 `<名>.info.json`：标题、简介、作者、标签、直链、流信息 |
| `--cookie <str>` | 登录态 Cookie 原始字符串（可选，可能解锁更高清晰度） |
| `--timeout <sec>` | 单次请求超时，默认 600 |
| `--json` | 机器可读输出（成功对象 / 失败对象；batch 是数组） |
| `--dry-run` | 只解析、打印将下载的文件，不落盘 |

### 4. 验收

- 最后一行 `OK` + 路径真实存在（dry-run 不算）；
- 下载字节数 == `info` 里该流的 `size`（不一致会有警告）；
- 视频文件头第 5-8 字节是 `ftyp`（脚本已校验，不是就当失败换备用 CDN）；
- 图文笔记：文件张数 == `图片: N 张`。

## 失败时怎么看

| 提示 | 原因 | 处理 |
|---|---|---|
| `页面被重定向到登录页` | 链接缺 `xsec_token` 或已失效 | 让用户从 App/网页「分享 → 复制链接」重新拿完整地址 |
| `noteDetailMap 里没有笔记`，可用 key 为空 | 同上，或笔记已删除/仅自己可见 | 同上；仍不行就是笔记不可公开访问 |
| `HTTP_461 / HTTP_404` | 同缺 token | 同上 |
| `HTTP_403 / HTTP_471` | 风控 | 等几分钟或换网络再试 |
| `这是视频笔记，但没有可用视频流` | 需登录、已下架或 DRM | 试 `--cookie`；`media.video.drmType` 非 0 就别折腾了 |
| `所有直链都下载失败` | 签名过期 / CDN 问题 | 重跑一次即可（每次重新解析拿新直链） |
| `输出目录建不出来` | D 盘不可用 | 用 `--out <目录>` 指到别的盘 |

## 坑（都踩过，别再试）

- **`web_fetch` 直接抓 → 302 登录页**。小红书 WAF 要求请求带浏览器 UA **和 `Accept-Encoding`**。`web_fetch` 两者都没有。
- **Node 全局 `fetch` 永远拿不到真实页面**。undici 会强加 `sec-fetch-mode: cors`（传 `navigate` 也会被覆盖，本地回显验证过），这种「像浏览器 fetch() 却没有 Origin/sec-fetch-site」的请求被 WAF 判成机器人。脚本的传输层是 `node:https` 手写请求：Chrome UA + Referer + `Accept-Encoding: gzip, deflate, br`，自己解压、自己跟 3xx。**别改回 fetch。**
- **`curl` 默认也不带 `Accept-Encoding`**，同样 302；要 `--compressed` 才行。PowerShell 7 的 `Invoke-WebRequest`（.NET 9）能用是因为 HttpClient 自动加了这个头；Windows PowerShell 5.1 的 WebClient 不行。
- **系统代理不是因素**。本机有 Clash（127.0.0.1:7897），验证过 `.NET 直连 ✓ / .NET 走代理 ✓ / curl 走代理 ✗ / Node 走代理 ✗`，所以别往代理上找原因，也别给脚本加代理逻辑。
- **`xsec_token` 是通行证**。`/explore/<id>` 去掉 token 时页面能打开但 `noteDetailMap` 是空的。`xhslink.com` 短链会自动跟随重定向拿到带 token 的真实地址。
- **`__INITIAL_STATE__` 不是合法 JSON**：里面混着 JavaScript 的 `undefined`，脚本只替换**值位置**的 `undefined`（`:`/`,`/`[` 之后），避免误伤正文里的同名词。
- **直链是 http 且带签名时效**（`sign=` + `t=` 十六进制过期时间戳，约几天）。脚本自动升级成 https，`masterUrl` 失败依次试 `backupUrls` 和原 http 地址。**别缓存直链**。
- **游客只有 720p**。页面 `mediaV2` 里 `width/height` 可能写着 3840×2160（原始上传），但 `stream` 里只下发 h264 720p；h265/av1 数组常为空。想要更高清需要登录 Cookie（`--cookie`）或走 App。
- **标题可能为空**，这时退回用简介第一行，再退回 `xhs-<笔记id>`。
- **图文笔记的图片 URL 后缀不可信**（叫 `.jpg` 实际常是 webp），脚本按文件头定扩展名；Live Photo 的「图片」实际是 mp4，也会按头识别。
- **CDN 不需要特殊处理**：`xhscdn.com` 直连可下，不校验 Cookie，Node 直接 GET 即可。只有 `www.xiaohongshu.com` 的页面有 WAF。

## 安全与边界

- 只处理**公开可访问**的笔记；不破解 DRM。
- 下载内容仅供个人存档/学习，别拿去二次发布或商用；用户要批量抓别人主页时提醒一下版权和平台条款。
- 不要把 `--cookie` 的值打印到对话里；`.info.json` 里不含 Cookie。
- 只处理用户给出的具体链接，不顺手爬用户主页/全站。

## 参考

页面数据结构、流字段含义、短链与签名细节见 `references/api.md`。
