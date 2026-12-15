# Docker Web / API（8.9 · NAS 常驻服务）

面向 fnOS / Linux x64 NAS 的无头服务：浏览器里可以扫码登录红果账号、浏览官方收藏夹、把收藏夹里新增的短剧自动下载到已挂载的 NAS 目录，同时保留搜索、选集下载、合并、来源开关与系统监控。不是桌面 VNC，不绕过锁定或上游拒绝。

- 镜像仅支持 `linux/amd64`（x86_64 NAS）。
- 目录与文件名对齐桌面 App 原生规则：`/downloads/红果短剧/<净化剧名>-<剧集ID哈希12位>/<集数 标题>.mp4`。
- 下载并发默认 **2**（`DOWNLOAD_CONCURRENCY`，范围 1–8）。
- 收藏夹自动下载基准、已处理记录、任务队列、账号会话全部落盘到 `/data`，容器重启后不丢、不重复下载。

## 功能模块（Web 管理页）

浏览器打开 `http://<NAS_IP>:3000`，输入访问令牌后进入左侧导航：

| 页面 | 作用 |
|---|---|
| 概览 | 服务版本、下载队列、磁盘剩余、红果账号状态、自动下载状态与快捷「立即检测收藏夹」 |
| 搜索下载 | 搜索红果短剧、查看分集与锁定状态、批量选集下载、选择画质 |
| 下载任务 | 查看排队/运行/完成/失败任务、进度、取消、重试、勾选已完成分集合并 |
| 红果账号 | 显示登录状态、扫码登录（二维码 + 轮询）、退出账号、官方收藏夹、观看记录 |
| 自动下载 | 启停收藏夹监听、立即检测、重置基准、状态与最近自动下载列表；收藏夹每行可「重新下载」 |
| 来源管理 | 红果官方 + 第三方来源脚本清单与启用开关（写回 `/data/app-data.json`） |
| 系统 / API | 运行环境、架构、内存、任务统计、接口速查表 |

令牌只保存在页面内存，刷新需重新输入；Web 与 API 使用同一 Bearer 验证，不要把令牌放进 URL。HTTP 只适用于可信局域网。

## 收藏夹自动下载

- 服务启动后默认自动开启监听（`FAVORITE_AUTO=1`），首次成功读到官方收藏夹时建立**基准**，基准内全部记为已处理，不下载。
- 每 `FAVORITE_POLL_MINUTES` 分钟（默认 10）比对一次；发现新短剧就整部拉分集并加入下载队列，只下 `locked !== true` 的分集。
- 基准、每部剧的收藏时间、上次检测时间、累计自动下载数写入 `/data/favorite-auto-state.json`；容器重启保留，停机期间新增的收藏会在下次启动检测时补齐。
- 在手机官方端把旧剧「移出收藏夹 → 几秒后再收藏」，官方会刷新收藏时间，比记录更新就会重新整部下载；Web 收藏夹行内也有「重新下载」。
- 未登录账号或接口失败不会建立空基准；连续失败 3 部会跳过本轮；退出账号或会话过期会清空基准并落盘，避免换账号后全部误判为已处理。
- 「重置基准」只清空处理记录，不删已下载文件；下次检测重新建立基准。

## 目录与命名

容器内下载根为 `/downloads`，服务端输出：

```
/downloads/红果短剧/<净化剧名>-<sha256(剧集ID) 前 12 位>/
├─ 001 第1集.mp4
├─ 002 第2集.mp4
├─ tvshow.nfo
├─ 简介.txt
└─ poster.jpg
```

- 默认 `NAME_FORMAT=集数 标题`（与桌面端设置一致）。设为 `剧名 集数` 输出 `安全剧名 001.mp4`；设为 `剧名` 输出 `安全剧名_第001集.mp4`。
- 单集文件名超过 255 字节会保留尾部并截断剧名部分；合并文件为 `<净化剧名>_合集.mp4`，重名自动加 ` (2)`。
- 元数据默认开启（`DOWNLOAD_METADATA=1`），自动下载与手动下载完成入队时异步写入 `tvshow.nfo` / `简介.txt` / `poster.<ext>`；关闭后不写。
- 第三方来源按 `SOURCE_FOLDERS` 或来源自身目录规则归入二级目录；未指定时官方来源目录固定为 `红果短剧`。

## 部署（NAS）

### 1. 准备镜像

在具备 Linux x64 媒体二进制（`build/ffmpeg/linux-x64/` 下的 `ffmpeg`、`ffprobe`、`librempeg`）的环境构建：

```sh
docker build --platform linux/amd64 -t hongguo-drama:8.9 .
```

或将已构建镜像 `docker save hongguo-drama:8.9 | gzip > hongguo-drama-8.9-docker-amd64.tar.gz` 拷到 NAS 后导入：

```sh
docker load -i hongguo-drama-8.9-docker-amd64.tar.gz
```

### 2. compose 与 .env

仓库 `compose.yaml` 默认把 NAS 实际路径 `/vol2/1000/Resource_library/A-TV_series/0短剧` 挂到容器 `/downloads`，下载输出会落在该目录下的 `红果短剧/` 子目录。路径不同可在 `.env` 覆盖。

在 compose 同目录新建 `.env`（仅本机保留，权限 `600`）：

```dotenv
# 用 openssl rand -hex 32 生成；至少 32 字符，同时用于 API 鉴权与账号会话加密
HONGGUO_TOKEN=填写至少32字符的随机令牌
# 容器任务库、账号会话、自动下载状态；默认 ./docker-data
HONGGUO_DATA=/vol2/1000/docker/hongguo-data
# 默认已指向本 NAS 实际路径，需要时覆盖
HONGGUO_DOWNLOADS=/vol2/1000/Resource_library/A-TV_series/0短剧
PUID=1000
PGID=1000
# 局域网访问；只允许本机访问时改回 127.0.0.1
BIND_ADDRESS=0.0.0.0
PORT=3000
DOWNLOAD_CONCURRENCY=2
FAVORITE_AUTO=1
FAVORITE_POLL_MINUTES=10
NAME_FORMAT=集数 标题
DOWNLOAD_METADATA=1
```

```sh
mkdir -p /vol2/1000/docker/hongguo-data
docker compose up -d --no-build
docker compose logs --tail=30
```

浏览器打开 `http://<NAS_IP>:3000`，输入 `HONGGUO_TOKEN` 后，到「红果账号」页点「扫码登录」，用红果手机官方端扫码确认。登录成功后账号会话以 AES-256-GCM 加密写入 `/data/account-session.bin`，密钥由 `HONGGUO_TOKEN` 经 scrypt 派生；**更换令牌后旧会话无法解密，需要重新扫码**。

### 3. 权限与安全边界

- 挂载目录必须预先存在；运行用户（`PUID:PGID`）要对 `/downloads` 与 `/data` 有读写权限，不要用 root 规避权限问题。
- 容器只读根文件系统（`read_only: true`），`/data`、`/downloads` 是仅有的可写卷，`/tmp` 为 128MB 内存盘。
- 服务不自动配置公网映射。暴露到公网需自行加 HTTPS 反向代理并限制访问范围；令牌泄露等同于账号与下载目录被控制。
- 只运行一个实例使用同一任务目录，不支持多副本共同写任务库；NAS 共享中断或目录替换时停止操作，恢复原挂载后重启。
- 第三方来源脚本来自外部，启用前请确认来源可用且合规；来源脚本解析的媒体 URL 仍受公网地址与域名校验约束。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `HONGGUO_TOKEN` | 必填 | 访问令牌，至少 32 字符；同时作为账号会话加密口令 |
| `DATA_DIR` | `/data` | 任务库、应用数据、账号会话、自动下载状态所在目录 |
| `DOWNLOAD_DIR` | `/downloads` | 下载根目录 |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DOWNLOAD_CONCURRENCY` | `2` | 并发下载数（1–8） |
| `NAME_FORMAT` | `集数 标题` | 桌面命名模板：`集数 标题` / `剧名 集数` / `剧名` |
| `DOWNLOAD_METADATA` | `1`（镜像内） | `0` 关闭 `tvshow.nfo` / `简介.txt` / `poster` 写入 |
| `FAVORITE_AUTO` | `1` | `0` 关闭收藏夹自动下载模块 |
| `FAVORITE_POLL_MINUTES` | `10` | 自动检测间隔（分钟） |
| `FAVORITE_QUALITY` | `auto` | 自动下载画质：`auto` / `720p` / `1080p` |
| `MODULE_SOURCES` | 全部启用 | 逗号分隔的第三方来源 id；设置后覆盖已保存开关 |
| `SOURCE_FOLDERS` | 空 | 来源二级目录覆盖（沿用桌面规则，如 `module:xxx=目录名`） |

## 数据文件（/data）

| 文件 | 内容 |
|---|---|
| `tasks.json` | 下载/合并任务库（version 1），原子写并落盘；损坏拒绝启动，请先备份 |
| `app-data.json` | 应用设置与来源开关（`module_sources`） |
| `account-session.bin` | 红果账号加密会话（`HGv1` + 12B IV + 16B tag + 密文，0600） |
| `favorite-auto-state.json` | 自动下载基准、已处理收藏时间、上次检测、累计数量（version 1） |
| `config/openhongguo/anonymous.json` | openhongguo 来源的匿名设备档案（0600；只读根文件系统下改存到 `/data/config`） |

停止服务后备份整个 `/data` 与下载目录。崩溃时可能残留 `.download-*` / `.merge-*` 临时目录，管理员核对后可清理；不要删除已完成 MP4。

## 行为与限制

- 下载、合并共用队列；并发由 `DOWNLOAD_CONCURRENCY` 控制，下载任务启动间隔 1 秒。固定 `720p` / `1080p` 严格校验实际尺寸，不满足即失败不降档；自动画质复用原取源规则。
- 取源、签名、解密、ByteVC2 转换及合并计划复用桌面模块；Linux ByteVC2 使用 Librempeg 软件解码/编码，不宣称 Mac 硬件编码提速。
- 单集输入与 ByteVC2 转换输出上限 1 GiB；下载校验长度、视频轨、尺寸与解码，合并校验总时长和解码后发布。
- 只允许剧集 ID、服务端目录中的分集 ID 和任务 ID；不接收任意媒体 URL、下载路径或自定义来源。媒体仅允许官方 HTTPS CDN，逐跳检查域名与公网 DNS，默认不使用环境代理。
- 重启后排队任务继续，原运行任务标记「中断」需手动重试；取消先保存状态再停止网络与子进程；上游明确拒绝会暂停队列等待手动重试。
- 不提供在线播放、自动删除、Android TV 功能；也不替代桌面端的本地播放与定制设置。

## API

除 `GET /health` 与静态页面外，全部请求需 `Authorization: Bearer <token>`。写请求为 `Content-Type: application/json`。成功 `{success:true,...}`，失败 `{success:false,error}`。不支持跨站请求。

| 接口 | 参数与结果 |
|---|---|
| `GET /api/status` | 版本、下载根、并发数、命名模板、元数据与自动下载开关 |
| `GET /api/system` | 版本、Node、平台/架构、运行时长、内存、存储空间、任务统计、账号与自动下载快照 |
| `GET /api/sources` | 官方与第三方来源列表及启用状态 |
| `POST /api/sources/toggle` | `{id, enabled}`；启用/停用第三方来源 |
| `GET /api/search?q=关键词&page=1&source=` | `results`、`page`、`hasMore`；页码 1–50 |
| `GET /api/series/:id` | `series` 含标题与 `episodes:[{vid,vid_index,title}]` |
| `POST /api/downloads` | `{seriesId, episodeIds:["分集ID"], quality:"auto"}`；返回 `tasks` |
| `POST /api/merge` | `{taskIds:[...]}`；同剧且集号不重复，按集号排序，自动分配合集文件名 |
| `GET /api/tasks` | `tasks`；状态 queued/running/completed/failed/cancelled/interrupted |
| `POST /api/tasks/:id/retry` | `{}`；仅失败、取消、中断且资源已释放的任务 |
| `POST /api/tasks/:id/cancel` | `{}`；仅排队、运行任务；保留完成文件 |
| `GET /api/files/:id` | 只读取已登记的完成文件；无任意路径入口 |
| `GET /api/account/status` | 账号登录状态与账号摘要 |
| `GET /api/account/favorites` | 官方收藏夹列表 |
| `POST /api/account/login/start` | 开始扫码登录，返回 `loginId` 与二维码 `data:` URL |
| `POST /api/account/login/poll` | `{loginId}`；轮询直到 `signed-in` / `expired` / `cancelled` |
| `POST /api/account/login/cancel` | `{loginId}`；取消当前扫码 |
| `POST /api/account/logout` | 退出账号并清空自动下载基准 |
| `POST /api/account/history` | `{refresh}`；官方观看记录 |
| `GET /api/auto/status` | 自动下载快照：`enabled`、`running`、`baselineCount`、`handledCount`、`lastCheckAt`、`lastAdded`、`totalAutoDownloaded` 等 |
| `POST /api/auto/check` | `{force}`；立即检测收藏夹 |
| `POST /api/auto/start` | `{}`；启动监听并立即检测 |
| `POST /api/auto/stop` | `{}`；停止监听（状态与基准保留） |
| `POST /api/auto/reset` | `{}`；清空基准与已处理记录并落盘（不删文件） |
| `POST /api/auto/redownload` | `{seriesId}`；把指定剧重新标记为待下载并触发检测 |

## 源码构建与验证

先准备并核对 `build/ffmpeg/linux-x64/ffmpeg`、`ffprobe`、`librempeg` 与许可证（由 Linux 发行流程或 AppImage 解包得到；Dockerfile 不使用发行版 FFmpeg 冒充 ByteVC2 支持）。构建脚本为 `scripts/build-ffmpeg-source-linux.sh` 与 `scripts/build-librempeg-source.sh`。

```sh
node --test server/*.test.cjs
node --test src/native/__tests__/favorite-auto-download.test.mjs
docker build --platform linux/amd64 -t hongguo-drama:8.9 .
```

容器冒烟：

```sh
docker run --rm --name hongguo-smoke --platform linux/amd64 \
  -e HONGGUO_TOKEN=$(openssl rand -hex 32) \
  -v "$PWD/smoke-data:/data" -v "$PWD/smoke-downloads:/downloads" \
  -p 127.0.0.1:3000:3000 hongguo-drama:8.9
```

检查 `/health`、`/api/status`、`/api/system` 与首页 `/`。真实素材下载/合并会联网并写入磁盘，只在独立测试挂载目录运行。

## 与上游 Docker 的差异

- 支持红果账号扫码登录与官方收藏夹、观看记录；上游 7.5 无账号能力。
- 新增收藏夹自动下载与磁盘持久化；上游无此模块。
- 下载目录/文件名对齐桌面 App（上游为 `剧名_剧集ID/` + UUID 命名）。
- 新增来源管理、系统信息、账号与自动下载 API 及 7 视图 Web 管理页。
- 并发默认 2，可通过 `DOWNLOAD_CONCURRENCY` 调整；上游固定单任务队列。
