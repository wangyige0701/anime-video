# 服务端：Bangumi 封面下载与 apply 图集写入

## 背景

同步确认页的第 2 步要能「选图」：从条目的多档封面里挑若干张、排好序，随资料一起写入季图集（或系列主节点图集）。此前 `apply` 只能写资料与集标题，图片既没有下载入口，也没有引用写入通道。

## 改动

### 1. 封面下载 `POST /data/series/:seriesId/images/download`

- 入参只有 `subjectIds`（≤10）与 `sizes`（≤4）；图片地址由服务端按条目详情解析，**不接受前端传 URL**（否则白名单形同虚设）。
- 实现在 `server/src/integrations/bangumi/images.ts`：
    - 白名单：https + `bgm.tv` 子域；重定向 ≤3 跳且每跳复检。
    - 复用 Bangumi 的代理、UA 与超时（`resolveBangumiConfig()`）。
    - 体积上限 `server.imageMaxDownloadBytes`（收流过程中超限即中止）、像素上限 `server.imageMaxPixels`（`image-size` 读头部）。
    - `Content-Type` 必须与 magic bytes 一致；扩展名只由嗅探结果决定。
    - 文件名固定 `bgm-<subjectId>-<size>.<ext>`；已存在且校验通过 → `skipped`（不再发请求），损坏 → 重新下载。
    - 串行下载，单张失败不阻断其余，结果分 `created / skipped / failed`。
- `http.ts` 新增 `requestBinary()`：与 JSON 版本共用隧道与连接池，但**不跟随重定向**（每跳都要复检），并在收流过程中执行体积上限。

### 2. `apply` 支持图集

- `series.images` 与 `seasons[].images`：提供即覆盖，空数组 = 解绑/清空。
- 校验排在所有写入之前：每项必须是**该季所属系列** `.img/` 的直接子文件（成员季相对各自目录），任一无效整次拒绝。
- 写入用严格方法 `Series.replaceImages()`（新增）与 `Season.updateImages()`；不复用「过滤无效项」的普通设置入口。
- `ApplyResult.seasons[]` 增加 `images`（覆盖后的张数），`series` 字段列表可含 `images`。

### 3. 预览带上条目封面

- `PreviewResult.subjects`：本次涉及的全部条目及其 `large / common / medium / small` 地址（`grid` 丢掉，只用于列表缩略图）。
- `PreviewSeason.subjectIds`：该季有序绑定的条目，图片面板据此只列本季条目。
- 季级 `pickSeasonPreview()` 同步返回 `subjects`（只含本季条目）。

### 4. 配置项

`server.imageMaxDownloadBytes`（8388608）与 `server.imageMaxPixels`（36000000），三处同步：`config.yaml`、`shared/config.d.ts`、`docs/configuration.md`。配置解析器是「二级平铺」结构，因此用 `server.imageMax*` 而不是设计文档里的 `server.image.max*`。

### 5. 依赖

`pnpm --filter server add image-size`（纯 JS，只读图片头）。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 新增用例：
    - `test/server/bangumi-image-download.test.ts`（12 例）：域名白名单（含 `bgm.tv.evil.com` 伪装）、magic bytes、类型不一致、像素超限、入参归一化。
    - `test/server/bangumi-image-fetch.test.ts`（7 例，注入假上游）：成功入库、已存在跳过、损坏重下、跨域重定向拒绝、单张失败不影响同批、条目不存在。
    - `test/server/bangumi-season-scope.test.ts` 增加 5 例图集写入：顺序即最终顺序、空数组解绑、引用缺失整次拒绝且不写资料、主节点与季图集互不影响。
- 真机接口冒烟（dev 3020 + 页面 CSRF 令牌）：`sizes: ["grid"]` → 400、11 个条目 → 400，校验链生效；未做真实下载（会写用户真实库的 `.img` 并消耗上游流量）。

## 未包含

图片上传（本地文件入 `.img`）依赖 P8 的分片上传会话，本批不做；确认页的「上传」栏要等 P8 落地后接。
