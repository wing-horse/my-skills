# 小红书页面数据参考

## 1. 页面获取

```
GET https://www.xiaohongshu.com/explore/<noteId>?xsec_token=...&xsec_source=...
```

必须带的请求头（缺一个就 302 到 `/login?redirectPath=...`）：

| 头 | 值 | 说明 |
|---|---|---|
| `User-Agent` | Chrome UA | 非浏览器 UA 直接送登录页 |
| `Accept-Encoding` | `gzip, deflate, br` | **浏览器一定有这个头，WAF 以此判真假**；curl 默认不带，所以 curl 也被拦 |
| `Referer` | `https://www.xiaohongshu.com/` | 保险起见带上 |

**不能带的头**：`sec-fetch-mode: cors`。undici 的 `fetch` 会强制加这个头（无法覆盖），WAF 把它当成机器人。所以脚本用 `node:https` 自己发请求。

对照实验（2026-12，本机）：

| 客户端 | 有 Accept-Encoding | 结果 |
|---|---|---|
| pwsh 7.7 `Invoke-WebRequest`（.NET 9） | 自动加 | ✓ 真实页面 |
| `node:https` 手写请求 | 手动加 | ✓ 真实页面 |
| Node 全局 `fetch`（undici） | 自动加，但带 `sec-fetch-mode: cors` | ✗ 登录页 |
| `curl.exe`（Schannel） | 默认不加 | ✗ 登录页 |
| Windows PowerShell 5.1 `WebClient` | 不加 | ✗ 登录页 |

系统代理（Clash 127.0.0.1:7897）对结果**没有影响**，直连和走代理结论一致。

缺 `xsec_token` 时：HTTP 200，页面能打开，但 `note.noteDetailMap` 是空对象。

## 2. 页面结构

响应是 SSR HTML，正文里有一段：

```html
<script>window.__INITIAL_STATE__={"global":{...},"user":{...},"note":{...},"feed":{...},...}</script>
```

这段**不是严格 JSON**：含 JavaScript 的 `undefined`。取 `=` 到 `</script>` 之间，去尾部 `;`，把**值位置**的 `undefined` 换成 `null` 后 `JSON.parse`：

```js
raw.replace(/(?<=[:,\[])\s*undefined(?=\s*[,\]}])/g, 'null')
```

只替换值位置，避免把正文里出现的 "undefined" 字样也换掉。

注意：**登录页也有自己的 `__INITIAL_STATE__`**（约 36 KB），不能只判断「有没有 `__INITIAL_STATE__`」，要看最终 URL 是否含 `/login`，或 `"noteDetailMap":{"<id>"` 是否存在。

## 3. 路径

```
state.note.noteDetailMap[<noteId>].note
```

`noteDetailMap` 的 key 就是 URL 里的 24 位笔记 id。只登录可见/已删除时为空对象。

## 4. note 字段

| 字段 | 说明 |
|---|---|
| `type` | `video` 视频笔记 / `normal` 图文笔记 |
| `noteId` | 笔记 id |
| `title` / `desc` | 标题（可为空）/ 正文 |
| `time` | 发布时间，毫秒时间戳 |
| `user.nickname` / `user.userId` | 作者 |
| `tagList[].name` | 话题标签 |
| `ipLocation` | IP 属地 |
| `video` | 仅 `type=video`，见下 |
| `imageList[]` | 仅 `type=normal`，见下 |

## 5. 视频：note.video

```
video.media.video      → { videoId, duration(秒), md5, drmType, hdrType, streamTypes }
video.media.stream     → { h264: [...], h265: [...], av1: [...], h266: [...] }
video.mediaV2          → JSON 字符串；里面有原始上传分辨率 width/height、raw_size_byte、loudnorm 等
video.capa.duration    → 时长（秒）
```

每个流对象（实测一条 720p 视频笔记）：

| 字段 | 实测值 | 说明 |
|---|---|---|
| `masterUrl` | `http://sns-video-v6.xhscdn.com/stream/79/110/258/01eae…_258.mp4?sign=…&t=…` | 主直链（http），带签名和过期 |
| `backupUrls[]` | `http://sns-bak-v1.xhscdn.com/stream/.../..._258.mp4` | 备用 CDN |
| `width` / `height` / `fps` | 1280 / 720 / 30 | |
| `size` | 37361895 | 字节数，用于校验下载完整性 |
| `videoBitrate` / `avgBitrate` | 2906662 / 2969147 | bps |
| `qualityType` | `HD` | |
| `streamType` | 258 | 普通点播 mp4 |
| `streamDesc` / `format` | `X264_MP4` / `mp4` | |

- 游客通常只有 `h264` 一档 720p；`h265/av1/h266` 数组为空很常见。
- 直链 CDN 不校验 Cookie，带 UA + Referer 即可下；http 可直接改 https。
- `drmType !== 0` 时没有可用直链。
- `t=` 是十六进制 Unix 秒（如 `6b18294e`），`sign` 是对应签名，过期后 CDN 返回 403。

## 6. 图文：note.imageList[]

| 字段 | 说明 |
|---|---|
| `urlDefault` | 原图直链（优先） |
| `urlPre` | 备用 |
| `width` / `height` | 尺寸 |
| `livePhoto` | Live Photo 时其「图片」地址实际是 mp4 |

扩展名按文件头判断：`FF D8 FF` jpg、`89 50 4E 47` png、`RIFF....WEBP` webp、`GIF8` gif、`....ftyp` mp4。

## 7. 短链

`http://xhslink.com/<code>` → HTTP 302 → `https://www.xiaohongshu.com/discovery/item/<id>?xsec_token=...&xsec_source=...`。
少数情况返回 JS 跳转页（`location.href = ...`），从正文正则抽第一个 `xiaohongshu.com` 链接。

## 8. 清晰度

`mediaV2.video.width/height` 是原始上传分辨率（实测 3840×2160，`raw_size_byte` 631 MB），但游客页面 `stream` 只给 720p。要更高清只能登录（`--cookie`）或走 App。
