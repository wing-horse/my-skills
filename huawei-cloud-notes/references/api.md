# 华为云空间备忘录接口速查

Base: `https://cloud.huawei.com`，全部 POST JSON，需要登录态（Cookie），`traceId` 任意唯一串即可。

## 1. 笔记本 / 标签列表

```
POST /notepad/notetag/query
{"index":0,"traceId":"..."}
```

返回 `rspInfo.noteList[].data`（字符串，需再 `JSON.parse`）：

```json
{"content":{"uuid":"d53cb826$51f3$4587$ab1d$49ad5b8268dc","name":"疗愈你的内在小孩","type":2,...}}
```

`type:2` 是笔记本。没有笔记本归属的笔记，其 `tag_id` 是另一个 uuid（未分类），不在这个列表里。

## 2. 全量笔记列表

```
POST /notepad/simplenote/query
{"index":0,"status":0,"guids":"","traceId":"..."}
```

返回：

```json
{"startCursor":"18203","rspInfo":{"noteList":[{"guid":"FscjmOMA_...","kind":"newnote","data":"{...}"}]}}
```

- `startCursor` 是账号级游标，**下一步必须用**。
- 每条 `data` 再 `JSON.parse`，含 `title`（纯文本全文）、`tag_id`（所属笔记本 uuid）、`created`/`modified`（毫秒）、`has_attachment`。

## 3. 单条笔记详情

```
POST /notepad/note/query
{"ctagNoteInfo":"","startCursor":"18203","guid":"FscjmOMA_...","kind":"newnote","traceId":"..."}
```

- `startCursor` 空 → `{"Result":{"code":"202010005","desc":"params is null"}}`。
- 返回 `rspInfo.data`（字符串，再 `JSON.parse`）与 `rspInfo.attachments[]`。

## 4. 正文数据

`rspInfo.data` 解析后：

```json
{"guid":"...","fileList":[...],"content":{ ... }}
```

`content` 关键字段：

| 字段 | 说明 |
|---|---|
| `html_content` | 正文 XML（见下），**用它** |
| `title` | 纯文本全文，一行标题 + 正文，可用来兜底 |
| `data5` | 块列表 JSON（含图片 `mFilePath`、`attachment_uuid`） |
| `created` / `modified` | 毫秒时间戳 |
| `tag_id` | 所属笔记本 uuid |

`html_content` 结构：

```xml
<note>
  <element type="Text"><hw_font size ="1.0">标题</hw_font></element>
  <element type="Text">正文，<br>换行，实体是 &#31532; 这种十进制</element>
  <element type="Attachment">/data/data/com.example.android.notepad/images/xxx.png</element>
</note>
```

解析要点：按 `<element ...>` 顺序切块；`Text` 解 `&#NNNNN;` 实体、`<br>` 转换行、去掉 `<hw_font>` 标签；`Attachment` 取 basename，与 `attachments[].usage` 对齐拿 `assetId`。

## 5. 附件下载

`rspInfo.attachments[]`：

```json
{"assetId":"2073161062475310976","resourceLength":2320509,"resourceType":0,
 "usage":"b57234c0$9ed2$4129$bf53$5352ac8a4a2c_1200_1600_1793237146351.png",
 "versionId":"2073161062475310977"}
```

```
GET /proxy/v1/download/<encodeURIComponent("/v2/dataSync/callback/v1/1001/kind/newnote/record/<noteGuid>/assets/<assetId>")>
```

- 带 Cookie + `Referer: https://cloud.huawei.com/home` 即可，返回 `application/octet-stream`。
- **`usage` 写 `.png` 但内容常是 JPEG**（`FF D8 FF`），按文件头决定扩展名。
- 原图常见 3072×4096、2–3 MB 一张。

## 6. URL 路由

```
https://cloud.huawei.com/home#/notepad/note/<笔记本uuid>/<kind>/<笔记guid>
```

- 第一段是**笔记本**（文件夹）uuid，第二段是笔记 guid；`kind` 一般为 `newnote`。
- 游客打开只会看到登录页 —— 这不是分享链接。

## 7. 登录态

- Cookie：`isLogin`、`userId`、`SESSION`/`JSESSIONID`、`CASTGC` 等，多为 **session 级**，关浏览器即失效。
- 登录入口：`https://id1.cloud.huawei.com/CAS/...`，网页上的「扫码登录」。
- 脚本用独立临时 profile，不碰用户日常 Chrome 的配置目录。
