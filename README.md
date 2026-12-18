<!-- 更新通报 / CHANGELOG（本地定制版）
     规则：每次功能更新都在本区块最上方新增一条通报，最新置顶，历史条目依次下移。
     每条必须写清：与主干的不同、新增功能、修复。
     禁止写入验证数据、测试结果、本地产物路径或安装包文件名等本地敏感信息。
     新条目统一插入在下方 INSERT 锚点的正下方。
     基线：上游 jackotom/hongguo-drama 的 main = 0c8cb07（9.9.2）。 -->

## 更新通报 · 本地定制版（相对上游 main）

> **通报规则**：与上游 README 一样，每次更新把通报放在最上边；最新的排最上面，旧的往下排。
> **内容边界**：只写与主干的差异、新增功能与修复，不写验证数据、本地产物路径、安装包文件名等本地敏感信息。
> **当前基线**：上游 `jackotom/hongguo-drama` `main` = `0c8cb07`（9.9.2 / `9.9.2`）；本地分支 `merge/9.9-smb-sources`，保留全部本地定制提交（含 v7.9、v8.2、v8.3、v8.5、v8.9、v9.9 六次上游合并）。所有上游提交均保留，可继续合并上游更新。
> **本 fork**：`https://github.com/xiaowangbb/hongguo-drama`

<!-- ▼ INSERT-NEW-ENTRY-HERE：新通报插入在此行正下方，保持最新置顶 -->

### 2026-12-18 · 分集落盘名统一为 SxxEyyy、Web 任务行改为显示集号

**与主干的不同**：主干按集标题给文件命名、Web 任务行显示集标题；本地定制版改为只保留季集编号与集号。

- 分季落盘文件统一为 `Season N/SxxEyyy.mp4`，不再在集号后拼接集标题。红果部分剧集把整段剧情简介当作分集标题返回，拼进文件名会产生超长且内容错误的名称。
- Docker Web 管理页的任务行由集标题改为「第 N 集」；保存位置直接显示 SxxEyyy 文件路径。
- 已下载的历史文件保持原命名不动，仍按集号兼容识别，不做批量改名。

### 2026-12-17 · 合并上游 9.9.2：收藏与上新重构、多节点取源、离线弹幕与并发下载

**与主干的不同**：上游本身不含本地定制的分季命名落盘、收藏夹自动下载机、官方收藏「查看分集抽屉 / 重新下载」按钮、第三方脚本来源（module 源）、SMB/NAS 容错与 Docker 常驻服务端；本次同步上游 8.9 → 9.9.2，并把这些本地能力重新移植到上游新架构上。

**上游同步内容**

- 账号页整合观看记录、收藏与上新、我的点赞、我的预约、我的消息；支持手机号短信登录与上行短信二次验证。
- 官方收藏夹升级：收藏夹新建/重命名/删除、移动、归并同剧不同季、筛选与排序、取消收藏。
- 取源体系改为 `app_race`（官方 App 多节点竞速）→ `app` → `web` 的顺序与可禁用开关；`sdk` / `openhongguo` 仅作为内部回退，不再出现在设置的可排序来源列表中。
- 在线播放 / 下载画质选项扩展为 自动、1080p、720p、540p、360p 五档；第三方来源仍只支持自动清晰度。
- 播放能力与体验：播放页关灯模式、按剧跳过片头片尾、观看进度同步、沉浸刷剧、播放页内嵌官方弹幕表情、双软件解码与诊断页、SQLite 本地数据库自愈。
- 下载与离线：离线分块并发下载与后处理流水线、下载完成后保存离线弹幕 / 评论、下载完成列表校验改为分批异步校验。
- 搜索：服务端官方搜索在 App 结果为空或失败时回落到签名 openhongguo 搜索，分页通道隔离并带取消信号。
- 桌面端：托盘、鼠标穿透、窗口透明度、竖屏贴合、小窗模式与快捷键等桌面体验更新。

**本地定制的保留与适配**

- 分季命名落盘（`/Season N/SxxEyyy` 与 NFO/海报）、临时目录归属、NAS / SMB 容错逻辑全部保留。
- 官方收藏页以上游新「收藏与上新 / OfficialFavorites」为底，重新移植：收藏行「查看」分集抽屉与批量下载、收藏行「重新下载」按钮、官方收藏夹自动下载机面板与主进程自动下载流程。
- 第三方来源设置入口（ModuleSources）保留；第三方脚本来源的搜索、取分集与取播放地址接入继续保留。
- 本地一次性关闭应用内更新的迁移逻辑保留；上游新增的播放 / 设置类 IPC 同步加入更新阻断白名单。
- 本地新增的第三方来源评分排序保留，与上游集数排序、口味偏好过滤叠加使用时评分排序优先生效。
- Docker 端保留本地账号、收藏自动下载、分季命名、任务批量管理等定制能力，并吸收上游的保存失败临时文件清理与官方搜索回落逻辑。

**修复**

- 修复保存失败时残留 `.tmp` 临时文件的问题。
- 修复收藏行操作按钮样式适配新收藏列表结构，避免窄屏下标题被挤压。
- 适配新取源顺序下网页缓存策略变化后的性能检查用例。

### 2026-12-16 · 桌面端与 Docker 端统一分季规范化落盘

**与主干的不同**：上游下载按「剧名_剧集ID/」+ UUID 命名，无分季目录概念。本地此前下载到平铺的「剧名-哈希/」目录，文件名为「集数 标题」或「剧名 集数」，仍需 NAS 上的 season-merger 后期整理成媒体库结构。

**新增功能**：
- 桌面端与 Docker 端统一产出 season-merger 规范结构：`剧根/Season N/SxxEyyy.mp4`，并写入 `season.nfo` 与 `seasonNN-poster.jpg`。单季剧下载完即为飞牛影视可识别结构，无需 season-merger 后期处理；多季剧仍需 season-merger 做跨目录合并。
- 季号从剧名解析（`第二季` / `第2季` / `Season 2` / `S2`，解析不到默认为第 1 季），与 season-merger 的识别规则一致。
- Docker 端新增 `SEASON_NAMING` 开关（默认开启），设为 `0` 可退回原有 `NAME_FORMAT` 命名。
- 两端共用同一套纯函数命名模块，保证命名规则一致；已完成任务的旧路径仍保持兼容。

### 2026-12-16 · Docker 版下载任务按剧聚合与批量管理

**与主干的不同**：上游无常驻服务版；本地 Docker 版 Web 管理页的下载任务原先逐条平铺，任务一多就难以查看，且提供的是「合并已选分集」入口。

**新增功能**

- 下载任务按剧聚合为卡片，同剧的不同集收拢在同一卡片内，可展开查看每集进度、错误与保存位置，也可按剧折叠、全选本剧、只重试本剧失败集。
- 批量操作：一键全选、删除所选、重试失败（可限定剧集）、清空所有任务；删除与清空只移除任务记录，不删除磁盘上已下载的文件。
- 批量操作均带二次确认与接口校验；单个分集仍可单独取消 / 重试。

**调整**

- 移除「合并已选分集」功能及其接口入口。
- 下载并发默认值从 2 降为 1，降低官方限流风险；仍可通过 `DOWNLOAD_CONCURRENCY` 调整。

### 2026-12-16 · Docker 版媒体库旧命名兼容与短令牌支持

**与主干的不同**：上游无常驻服务版；本地 Docker 版把 NAS 上已有的媒体库风格分集（如 `Season 1/S01E003.mp4`）误判为「已完成视频不可用」，启动时批量重置为失败，表现为任务列表大量红色报错，实际文件并未丢失。

**修复**

- 完成态文件校验在桌面标准命名之外，新增对媒体库旧命名（`S01E###.mp4`，含 `Season N` 子目录、带标题变体）的识别，按集号精确匹配。
- 启动与任务列表读取时，自动把因命名不匹配被误判、但文件真实存在的任务恢复为已完成并写入当前指纹；真实下载失败与其他错误文案的任务不受影响。
- 新下载仍按桌面标准命名写入，兼容逻辑只用于校验与恢复，不改变写入规则。
- 访问令牌最小长度从 32 字符放宽到 8 字符，便于使用较短的自定义令牌；令牌仍是账号会话加密口令，更换后需重新扫码登录。

### 2026-12-15 · 下载期 CDN 重定向兜底

**与主干的不同**：上游无常驻服务版；本地 Docker 版下载期对官方片源执行 HTTPS CDN 域名白名单校验，官方 CDN 偶尔 302 到抖音镜像域时会被拦截，导致零星分集下载失败。

**修复**

- 官方 CDN 白名单补充 `idouyinvod.com`，覆盖 `*.free-lbv6.idouyinvod.com` 等镜像域。
- 官方片源初始地址仍严格要求命中白名单；重定向目标在白名单外时，放行 HTTPS 443 且解析到公网地址的 CDN 镜像，由公网地址校验继续拦截私网、非 HTTPS 与 DNS rebinding。

### 2026-12-15 · Docker 版取分集匿名设备档案修复

**与主干的不同**：上游无常驻服务版；本地 Docker 版以只读根文件系统运行，openhongguo 来源原先尝试写 `~/.config` 会失败，使该来源在容器内始终不可用。

**修复**

- 服务端启动时将 openhongguo 匿名设备档案目录指定到数据卷下的 `/data/config`，容器重启后匿名设备身份保留；配置目录不可写时自动退到临时目录，避免整个来源失效。
- 取分集失败日志补充分集剧号；匿名档案不可写时给出明确错误提示，不再笼统显示「暂不可用」。

### 2026-12-15 · 收藏夹布局修复、自动下载机开关与启停修正

**与主干的不同**：上游没有收藏夹自动下载机；本地版本原先靠临时启停按钮控制，重启后不会恢复，且收藏行在窄列里被操作按钮挤变形。

**新增功能**

| 能力 | 说明 |
|---|---|
| 自动下载机开关 | 面板右上角新增滑动开关，开关状态写入本地设置，重启应用后自动恢复监听；开启时立即检测一次并建立基准 |
| 登录后即时检测 | 开关开启状态下重新登录红果账号，会立刻触发一次检测，不用等下一轮 10 分钟 |

**修复**

- 官方收藏夹行改为两列网格（主内容 + 右侧竖向操作列），标题不再被长简介和按钮挤成竖排；简介最多显示两行。
- 启停状态改为复用状态机自己的定时器，`polling` 状态与界面「运行中 / 已停止 / 等待登录」保持一致，不再出现点启动后仍显示已停止的问题。
- 关闭开关会中止正在进行的检测，后续尚未入队的剧集不再继续下载；重置基准会提示重置结果而不是误报「暂无新收藏」。

### 2026-12-15 · NAS Docker 常驻服务：持久化自动下载 + 桌面命名 + Web 管理页

**与主干的不同**：上游 Docker 仍停留在无头搜索/下载接口，不登录账号、无自动下载、单任务队列，目录命名与桌面端也不一致。本地定制版把收藏夹自动下载流做成了可长期运行在 x86 NAS 上的服务。

**新增功能**

| 能力 | 说明 |
|---|---|
| 基准与已处理记录落盘 | 收藏夹基准、每部剧的收藏时间、上次检测、累计自动下载写入 `/data/favorite-auto-state.json`；容器重启不重下、停机期间新增收藏会补齐 |
| 服务端红果账号 | 扫码登录、退出账号；会话以令牌派生密钥 AES-256-GCM 加密保存，退出或会话过期自动清空并落盘自动下载基准 |
| 目录与文件名对齐桌面 | `红果短剧/<净化剧名>-<剧集ID哈希12位>/<集数 标题>.mp4`，合并为 `<剧名>_合集.mp4` 重名递增；可写 `tvshow.nfo`、`简介.txt`、`poster` |
| 并发下载队列 | 默认并发 2，可通过 `DOWNLOAD_CONCURRENCY` 在 1–8 间调整；下载任务启动间隔 1 秒 |
| Web 管理页 | 概览、搜索下载、下载任务、红果账号、自动下载、来源管理、系统 / API 七个视图，覆盖服务端全部模块 |
| 来源开关与系统信息 | 新增来源启停、账号合集、自动下载控制、系统与存储统计接口；第三方来源开关写回 `/data/app-data.json` |

**修复**

- 镜像构建上下文补齐 `src/store.js` 与 `vendor/source-modules/`，服务端设置与来源模块在容器内可用。
- 状态与系统接口返回实际挂载路径，不再硬编码容器默认值。
- Web 端合并提交与自动下载操作的冗余分支已清理。

### 2026-12-14 · 收藏夹自动下载机支持「移出再收藏」触发重下

**与主干的不同**：上游没有收藏夹自动下载机；本地下载机原先只按剧号判定，同一部剧移出收藏夹再收藏回来时剧号不变，会被一直当成「已处理」，永远无法重新下载。

**新增功能**

| 能力 | 说明 |
|---|---|
| 重新收藏识别 | 记住每部剧「已处理到哪一刻的收藏时间」；移出收藏夹、过一会儿再收藏回来，官方会刷新收藏时间，比记录更新就重新整部下载 |
| 手动重下按钮 | 账号页「官方收藏夹」每行新增「重新下载」，不想去手机上操作时可直接点 |
| 批量变化保护 | 一轮里收藏时间同时变新的剧超过 20 部时，按官方接口时间戳口径变化处理：只更新记录、不下载，避免整库被重复下一遍 |

**修复与边界**

- 重新收藏后拉分集失败的那部，不更新处理记录，下一轮继续重试，不会永久漏掉。
- 只有成功入队才推进收藏时间，同一收藏时间只下一次，多轮检测不会重复入队。
- 手动重下要求监听已启动；未建立基准时按钮提示先启动监听，不会静默失败。

### 2026-12-09 · 红果账号页新增「收藏夹自动下载机」

**与主干的不同**：上游账号页只能手动刷新收藏、逐部点开下载；想跟进官方收藏的新剧得自己盯着。本地加了一个常驻的自动下载机。

**新增功能**

| 能力 | 说明 |
|---|---|
| 基准快照 | 以本次启动**首次成功读到**的官方收藏为基准，全部记为「已处理」，一部都不下载 |
| 定时比对 | 每 10 分钟自动比对一次；也可随时手动「立即检测」 |
| 自动入队 | 发现基准里没有的新短剧，整部拉分集并加入下载队列，只下未锁定的分集 |
| 稍后补下 | 离线期间新增的收藏，下次启动检测时一并补齐 |
| 状态面板 | 基准部数、已自动下载部数、上次检测时间、最近自动下载列表 |
| 启停与重置 | 可停止监听；可重置基准，下次检测重新建立（不删已下载的剧） |

**几个刻意的设计决定**

| 决定 | 原因 |
|---|---|
| 基准取「首次成功读到」而非「首次尝试」 | 账号未登录、接口失败、收藏夹为空都不能当基准。否则开屏那秒的空列表会让随后拉到的整个收藏夹（可能近千部）全被判成新增，一次性灌爆下载队列 |
| 基准只存内存，不落盘 | 本次运行有效，重启后重新建立，避免把上次运行的历史状态当成既定事实 |
| 比对只认 `series_id` | 标题、封面、集数都会变，剧号才是稳定身份 |
| 下载失败不标记为已处理 | 拉分集超时的那部下一轮 10 分钟会自动重试；标记了就永久漏掉 |
| 连续失败 3 部提前收工 | 接口整体故障时不让几百部挨个撞一遍 |
| 退出账号自动重置基准 | 换账号后旧基准没有意义，否则新账号的收藏会被全判成已处理、永不下载 |
| 定时器放主进程 | 切走账号页、组件卸载都不影响轮询 |

**实现说明**

主进程 `src/native/favorite-auto-download.js` 持有全部状态（基准、已处理集合、定时器），渲染进程只做展示与触发；每轮检测完主动推送状态事件，比前端轮询及时。账号控制器新增 `favorites()` 导出，复用与 IPC 相同的登录态、Cookie 清理和错误处理链路。

新增两个 IPC（`favorite-auto-download-check` / `-start`）加入更新期间的操作封锁名单，避免应用更新时改动下载队列。

---

### 2026-12-09 · 同步上游 8.9：自定义源导入导出、macOS 自替换更新、繁中语系

**与主干的不同**：上游连发 8.6–8.9 四个版本，本地一次性合并，同时保住全部定制。

**上游带来的能力**

| 版本 | 内容 |
|---|---|
| 8.6 | 社区贡献合并、封面预览修复、Linux Wayland 小窗修复、新增繁體中文（台灣）语系 |
| 8.7 | 剧评与收藏新增「查找上一季」 |
| 8.8 | macOS 未签名应用内自替换更新 |
| 8.9 | 自定义播放源批量导入导出、多格式兼容 |

**合并时处理的冲突**

| 文件 | 处理 |
|---|---|
| `package.json` | 双方各有一个 `asarUnpack`，直接取上游侧会产生**重复键**，后者静默覆盖前者，把本地 4 项（third-party 源模块、module-worker、parse5、entities）顶掉。已合并为单一数组，6 项全部保留 |
| `main.js` 下载入口 | 上游把该处拆成 HLS / 直链两条分支，本地在此加了 `allowFakeIp` 与请求头透传。以上游结构为骨架，两者都保留；`allowFakeIp` 只传给 HLS 分支——直链函数签名里没有该参数，Fake-IP 双栈本就是 HLS 专用路径 |
| `main.js` 剧集登记 | 上游的封面地址规范化与本地写入的剧情简介互不相干，两行都保留 |
| `src/i18n/en.json` | 双方各自追加词条，无重叠键 |

**顺带补全繁中翻译**：上游 8.6 新增繁中语系后，语言测试要求繁中词典覆盖全部英文键。本地此前新增的评分排序、自动下载机等 33 条词条从未补过繁中，本次一并补齐台湾用语。

**修复 · 应用内更新会覆盖定制版**

上游 8.8 的应用内自替换更新指向上游官方仓库，且默认开启——装了定制版后一旦上游发版，就会被静默替换成官方版，本地的第三方源、评分角标、自动下载机全部消失。

处理方式：**不改上游的默认值**（那个默认值有测试守着，是上游的产品行为契约），改为首次启动时做一次性迁移，把「应用内更新」关掉并打上标记；设置页仍可手动重新开启。

为此在存储层新增 `updateSettings()`：它只修改指定字段，不碰密钥字段。现成的 `saveSettings()` 会剥离并删除代理密码密文，用它做迁移会把用户已存的代理密码一起清掉。

---

### 2026-11-30 · 发现短剧页封面显示来源评分，支持按评分排序

**与主干的不同**：上游不对第三方来源的评分做展示，发现页只能按来源顺序浏览。

**新增功能**

| 能力 | 说明 |
|---|---|
| 评分角标 | 封面左上角显示来源评分（如 `9.6`），深底金字保证浅色封面上也能读 |
| 评分排序 | 「剧集状态」行末尾新增「按评分排序」，点一次按评分从高到低排列 |
| 与榜单角标共存 | 左上角同时可能有「榜单第 N 名」，评分自动下移一档垂直堆叠，不重叠 |

**几个设计细节**

| 细节 | 原因 |
|---|---|
| 评分放左上角 | 右上角已被「已下载 N/M」的绿色角标占用 |
| 无评分时整颗按钮不渲染 | 渲染成禁用态会让用户点不动又不知道原因 |
| 热播榜不提供评分排序 | 榜单本身有官方热度顺序，叠一层评分排序会让「榜单第 N 名」与展示顺序自相矛盾 |
| 无评分排最后 | 不当作 0 分混进中间；同分保持来源原顺序 |
| 排序只作用于展示链 | 不改动原始结果，切换排序不会污染数据 |

**实现说明**：角标、排序均落在发现页（`Browse.jsx`），与热播推荐页各自独立。

---

### 2026-11-27 · 修复无网或请求快速失败时整体挂死

**问题**：断网或接口快速失败时，应用整体卡住不响应，需要强杀重启。

**根因**：三处定时器 / 等待逻辑缺少 `unref()`，导致事件循环被挂住，进程无法正常退出或恢复。

**修复**：三处补上 `unref()`，让定时器不阻止事件循环收尾。无网状态下现在能正常报错并恢复，不再整体挂死。

---

### 2026-11-27 · 同步上游 8.5：全集分集恢复、双栈 Fake-IP、兼容模式修复

**与主干的不同**：合并上游 8.5 的三项修复，本地定制全部保留。

| 内容 | 说明 |
|---|---|
| 全集分集恢复 | 网页公开回退改用 `v1_` 剧集令牌，恢复完整分集列表 |
| 双栈 Fake-IP | 新增 IPv6 DoH 回退 |
| 兼容模式修复 | 修复兼容模式下反复重启解码的问题 |

**顺带修复**：收藏页的 i18n 改为占位符写法（原先字符串拼接在部分语言下错位）。


### 2026-11-26 · 官方收藏夹接入「查看」：分集选择与批量下载

**与主干的不同**：上游账号页的收藏夹只能点开播放（从第 1 集），想选集或批量下载得先回「发现短剧」页搜一遍。本地给收藏行补上与发现页一致的「查看」入口。

**新增功能**

| 能力 | 说明 |
|---|---|
| 「查看」按钮 | 每个收藏行右侧新增，点开分集抽屉 |
| 分集抽屉 | 显示总集数 / 已下载数 / 锁定集数；逐集勾选（已下载有角标、锁定置灰） |
| 区间快选 | 支持 `1-50`、`1,3,5` 两种写法，另有「前10集 / 前30集 / 全选 / 清空」 |
| 批量下载 | 只提交选中的未锁定分集，走 `hongguoDownloadBatch` |
| 立即播放 | 从首个可播集开始；双击任意集数可直接播放该集 |
| 分批渲染 | 收藏可能有近千部，先渲染 80 部，底部「再加载 80 部」继续；搜索时不分批 |

**实现说明**

新建独立组件 `SeriesDrawer`，只依赖三个与来源无关的通用 IPC：`searchResolve`（拉分集并写入剧集注册表）、`getSeriesEpisodes`（读本机下载状态）、`hongguoDownloadBatch`（批量入队）。因此红果官方收藏的数字剧号可直接使用。

**没有改动「发现短剧」页**：Browse.jsx 里那套抽屉约 900 行 JSX 与列表状态耦合，整体抽出风险大、回归面广。这里独立实现同一套交互，Browse 保持原样。

**性能**：实测 840 行的渲染耗时从 9.7ms 升到 10.9ms（+1.2ms）。真正的收益在分批渲染——全量渲染 840 行每次搜索输入都要重算约 10ms，限制到 80 行后降到 1ms 以内，输入更跟手。

**测试**：新增 `series-drawer.test.mjs` 5 项，覆盖 IPC 调用顺序、默认选集跳过已下载与锁定、批量下载只提交合法分集、区间解析不越界、解析失败时的错误态。

---

### 2026-11-26 · 修复「残留临时文件清不掉」：分类目录下扫不到

**问题**：界面提示「临时文件归属无法确认，已保留 N 个文件／目录及任务记录」，但清理按钮不出现，这些残留一直占着空间清不掉。

**根因**：两个函数的扫描范围不一致。

| 函数 | 扫描方式 | 结果 |
|---|---|---|
| `untrackedTemporaryDirectories` | 直接看任务所在剧集目录，与目录层级无关 | 能发现残留 → 产生提示 |
| `orphanedTemporaryDirectories` | 只按 `<root>/<来源>/<剧名>/` 固定深度扫 | 找不到 → 按钮不出现 |

如果下载目录先按分类归档，结构会变成 `<root>/<分类>/<来源>/<剧名>/`（例如 `A-TV_series/0短剧/第三方来源/剧名/`），比代码假设的多一层，于是永远扫不到。

**修复**：`orphanedTemporaryDirectories` 改为从下载根目录递归查找来源目录（深度上限 3 层），命中来源名后再按 `<剧名>/` 下探。既能覆盖分类归档，也兼容原本的扁平结构；深度上限避免在大型媒体库上开销失控。

**验证**：构造 `<root>/0短剧/<来源>/<剧名>/.hongguo-download-xxxxxx/` 三层结构对比，旧逻辑扫到 0 个，新逻辑扫到 2 个。

**说明**：按钮本身早已存在（播放页 → 缓存区「清理残留临时文件」），只是从未被激活。清理仍有保护：目录名须匹配、须含 `.hongguo-owner` 归属标记、目录内只允许本应用的临时文件名，否则一律保留并说明原因。

---

### 2026-11-26 · 修复 360P 的真正原因：SDK 播放执行文件未打包

**问题**：红果剧集下载普遍落到 360P，提示「已下载更低质量片源：360P（原选 1080P）」。官方 8.3 同样设置能拿到 1080P。

**根因**：`build/sdk-playback/<arch>/hongguo-sdk-playback` 这个二进制**没有被打进包**。

| 事实 | 说明 |
|---|---|
| 该目录被 `.gitignore` 排除 | 只有 `README.txt` 进版本库，二进制需单独构建 |
| 上游靠 CI 构建 | `.github/workflows/*.yml` 有独立的 SDK 构建步骤与缓存，`build:mac` 里不含这一步 |
| 本地合并后未构建 | 目录里只剩 README，打包自然带不进去 |
| 后果 | `sdk` / `app` 两个通道全部失效（`SDK 初始化失败：SDK 运行环境不可用`），取流只能落到官网公开源，也就是 360×640 预览 |

对照官方安装包可确认：`app.asar.unpacked/build/sdk-playback/darwin-arm64/hongguo-sdk-playback` 存在（约 25 MB），我们的包缺失。

**修复**

| 主题 | 修复内容 |
|---|---|
| 打包脚本 | `scripts/build-mac-local.sh` 新增 SDK 构建步骤（在 FFmpeg 之后、前端构建之前），已有对应架构产物则跳过 |
| 验证 | 直接用构建出的二进制取流，成功返回 1080p / 720p / 540p / 480p / 360p 全档位，`1920×1080` 主片源可用 |

**同时更正上一版通报的判断**：此前把 360P 归因为「红果服务端对匿名设备收紧策略」，并在该前提下调整了 `openhongguo` 传输解压与默认源顺序。那两条改动本身没错（`decompress: false` 加 `Content-Encoding: br` 确实会让 SDK 报 `unsupported content encoding`），但**不是 360P 的主因**。主因是 SDK 二进制缺失。默认源顺序保持 `app → sdk → web → openhongguo` 不变。

**本地打包注意**：`build:mac` 不含 SDK 构建，直接跑 `npm run build:mac` 会打出缺 SDK 的包。请用 `bash scripts/build-mac-local.sh`。

---

### 2026-11-26 · 修复 8.3 取流退化：openhongguo 传输解压 + 默认源顺序

**问题**：合并 8.3 后，红果剧集下载普遍落到 360P，并提示「已下载更低质量片源：360P（原选 1080P）」。

**根因**（两条，叠加导致）

| # | 问题 | 说明 |
|---|---|---|
| 1 | openhongguo 传输层不解压 | 服务端默认回 `Content-Encoding: br`，而传输层用 `decompress: false` 把压缩字节原样交给 SDK。SDK 的 WASM 只认 gzip/deflate，直接报 `transport failure: unsupported content encoding`，该源必然失败 |
| 2 | 默认源顺序把 openhongguo 排第一 | 上游 8.3 的默认顺序是 `openhongguo → sdk → app → web`。该源走匿名设备身份，服务端常返回空 body（`ANONYMOUS_LIMITED`），排首位只会先浪费一轮请求 |

两条叠加的结果：所有高清源失败 → 只剩官网公开源（仅 360×640 预览）→ 因 `allowLowerQuality` 在固定清晰度下放行降级 → 静默落成 360P。

**修复**

| 主题 | 修复内容 |
|---|---|
| 传输解压 | 传输层显式请求 `accept-encoding: gzip, deflate`，并按响应头用 zlib 还原（br / gzip / deflate / zstd），解压后删除 `content-encoding` 与 `content-length` 头，避免 SDK 二次解压 |
| 默认源顺序 | 默认改回 `app → sdk → web → openhongguo`，与 8.2 的有效顺序一致；`SOURCE_IDS` 仍保留全部四个源，用户设置不受影响 |
| 测试 | 更新 `source-order.test.cjs` 与 `openhongguo-source.test.cjs`。原测试断言「保留压缩体与 content-encoding 头」，正是缺陷本身，改为断言解压行为 |

**说明**：`app` 通道在当前网络下仍会返回空响应（`EMPTY_RESPONSE`，HTTP 200 但 body 为 0 字节）。经对照验证，**8.2 基线 `7a95e93` 与纯上游 8.3 的行为完全相同**，属红果服务端对匿名设备的策略收紧，不是合并引入，也不在本地可修范围内。本次修复的作用是把「必然失败的源」从首选位置移开、并修掉传输层缺陷，让取流尽快落到有效通道。

---

### 2026-11-25 · 同步上游 8.3：签名取源策略、播放源排序、openhongguo 源

**与主干的不同**：本次是**纯上游同步**，本地定制代码全部保留，不做削减。上游从 `7a95e93`（8.2）前进到 `0431675`（8.3），共 27 个提交。

**新增功能**（来自上游）

| 能力 | 说明 |
|---|---|
| 签名热更新取源策略 | `source-packs/` 下的签名包 + `source-pack.js` / `source-policy.js`，支持声明式配置取源并热更新；只允许声明式官方请求配置，不执行任意代码 |
| 播放源优先级排序 | `source-order.js`，可在设置里调整 `openhongguo` / `sdk` / `app` / `web` 的先后顺序，取流按此顺序尝试 |
| openhongguo 来源 | 新增可选来源，走 `openhongguo-source.js`；默认开启，匿名受限时自动降级 |
| 官方收藏夹 | 读取红果账号云端收藏（PR #194 已进主干）。本地此前已独立实现同一功能，合并后两套实现未产生冲突，功能保持一致 |
| 来源设置卡片 | 设置页新增「动态取源」卡片，可开关与手动检查更新 |

**修复**（来自上游）

| 主题 | 修复内容 |
|---|---|
| 空结果熔断 | 连续返回空的 V8 取源会短路，避免反复空转 |
| 匿名限流 | 默认走 openhongguo，并给匿名请求加冷却，减少被限流 |
| 清晰度选择 | 优先使用显式指定的清晰度，不再被自动降级覆盖 |
| 传输加固 | openhongguo 的传输与流选择加固 |

**合并冲突处理**

本次合并共 5 处冲突，性质都是「两边各加一项」，没有功能取舍：

| 文件 | 处理 |
|---|---|
| `package.json` / `package-lock.json` | 本地的 `parse5` 与上游的 `openhongguo` 都保留 |
| `src/components/Settings.jsx` | `ModuleSources` 与 `SourcePackSettings` 两个设置卡片并列 |
| `src/components/__tests__/player-behavior.test.mjs` | mock 正则同时放行两个组件名 |
| `src/native/app-source.js` | 保留本地更宽的账号接口白名单（比上游多 `bookshelf/video/list/v/`） |

**修复**（合并后暴露的问题）

| 主题 | 修复内容 |
|---|---|
| `asarUnpack` 重复键 | 本地与上游各自新增了一个 `asarUnpack` 字段，合并后同一对象里出现两个同名 key，后者会**静默覆盖**前者。若不处理，第三方来源脚本与 `parse5` 不会被打包解包，运行时找不到文件。已合并为单个数组，六项解包规则全部保留 |

`main.js`（本地改动 518 行）、`preload.js`、`src/native/hongguo.js` 等重头文件均自动合并成功，
第三方来源的 `module:` 分流点（`fetchEpisodeList` / `fetchPlayUrlSingle`）完整保留。

**说明**：`vendor/source-modules/` 下 15 个第三方来源脚本是本地纯新增，上游没有对应目录，合并不涉及。

---

### 2026-11-25 · NAS 容器版：服务端支持第三方来源，与桌面端对齐

**与主干的不同**：上游服务端把剧集 ID 写死成红果数字 ID（`/^\d{1,30}$/`），第三方来源的 `module:` 标识进不来，容器版只能下红果官方剧集。但底层取源（`src/native/hongguo.js`）本来就按前缀分流 `module:` / `dramabox:` / `reelshort:` / `custom:` / `hema:` / `xifan:`，能力是现成的，缺的只是服务端这一层。本地把这层补上。

**新增功能**

| 主题 | 说明 |
|---|---|
| 剧集标识 | 放行带前缀的外部来源标识，任务记录校验同步放宽 |
| 目录分层 | 与桌面端一致：红果官方剧集落在下载根目录，其余按来源名建子目录；目录名可用 `SOURCE_FOLDERS` 覆盖 |
| 目录命名 | 外部来源的标识带冒号不能进文件名，改用 sha256 前 12 位做后缀，与桌面端同一套做法 |
| 取流分流 | 按来源选择地址校验：红果官方保留固定 CDN 白名单，第三方来源改用通用公网校验（同样拒绝私网地址，但不限域名） |
| HLS 片源 | 第三方来源多返回 m3u8，新增 HLS 分支交给 ffmpeg 拉流转封装 |
| 来源搜索 | 搜索接口支持按来源分流，`module:` 走对应来源脚本 |
| 来源清单 | 新增 `/api/sources` 接口，前端搜索页加来源下拉框，结果标注来源名 |

**修复**

| 主题 | 修复内容 |
|---|---|
| 来源开关 | 桌面端由设置界面勾选启用哪些来源，服务端没有设置界面，改为用 `MODULE_SOURCES` 环境变量指定（留空表示全部启用） |
| 临时文件清理 | 只清理本程序命名规则下的剧集目录内的暂存目录，不按目录名乱猜，避免误删媒体库里其它内容 |

**说明**：官方收藏夹依赖 Electron 的账号会话与窗口体系，容器版没有对应形态，仍未纳入；下载与合并能力与桌面版一致。

---

### 2026-11-25 · 完善「黄果视频」发现页：扩展为九大栏目

**与主干的不同**：上游不含此源，本地版新增「黄果视频」源并对接 `huangguoai.com`。本条在此前版本基础上重做发现页：原先只有「AI 短剧／AI 漫剧／AI 换脸／AI 魔改」四个笼统分类，与官网实际栏目对不上，用户要翻好几层才能找到想看的内容；现按官网栏目重做为九个栏目。

**新增功能**

| 栏目 | 官网对应 |
|---|---|
| 黄国原创 · 全部原创 | `/original/` |
| 原创漫剧 | `/original/manju/` |
| 原创短剧 | `/original/duanju/` |
| 短剧 · 最近更新 / 当前热播 / 当前推荐 | `/ai-duanju/` 及子页 |
| 漫剧 · 最近更新 / 当前热播 / 精选推荐 | `/ai-manju/` 及子页 |

原有三个热播榜保留不变。

**修复**

| 主题 | 修复内容 |
|---|---|
| 分类映射 | 「全部原创」走不带分类的列表接口才会混合短剧与漫剧；限定分类后就只剩单一类型，与官网「全部原创」含义不符 |
| 排序参数 | 站点只认三种排序，传其它值会直接返回「请求参数无效」；已按站点实际支持的取值映射，避免栏目点开就报错 |
| 旧分类 id | 原来的四个分类 id 被官网栏目 id 取代，旧 id 不再被接受，避免命中已下线的分类接口 |

---

### 2026-11-25 · 修复第三方来源封面保存失败：被 CDN 拒绝时换完整浏览器 UA 重试

**与主干的不同**：上游取封面时固定使用简短的 `User-Agent: Mozilla/5.0`。部分来源站的图片 CDN 会对请求头做校验，对该 UA 直接返回 403，于是 NAS 导出提示「封面未能保存，可再次点击补齐」，剧集面板的封面也取不到；剧集简介与 nfo 却能正常写出，资料看起来「只差一张图」。

**修复**

| 主题 | 修复内容 |
|---|---|
| 封面请求被拒 | 取封面先按原样用简短 UA；被拒绝（403／406／429）时改用完整浏览器 UA 重试一次，覆盖黄果剧场等对 UA 敏感的来源站 |
| 重试边界 | 仅对「请求被拒」重试；网络故障、超时等换 UA 也无济于事的情况保留原始错误原因，不做多余请求 |
| 零额外开销 | 原本就能取到封面的来源（如红果官方图床）第一次即成功，不产生第二次请求 |

**说明**：封面地址解析与来源无关，黄果剧场的封面地址本身是正常的，问题只出在取图这一步。

---

### 2026-11-25 · 新增「官方收藏夹」：读取红果账号云端收藏

**与主干的不同**：上游账号页只读取「我的 → 观看记录」，收藏功能仅限「收藏到本机」——数据存在本机，与红果 App 里的收藏完全无关。本地新增官方收藏夹，直接读取账号云端书架，两者在同一页面并列呈现且互不干扰。

**新增功能**

| 功能 | 说明 |
|---|---|
| 官方收藏夹列表 | 账号页新增「官方收藏夹」分区，显示红果 App「我的 → 收藏」里的剧集，含剧名、封面、集数、简介与收藏时间；支持按剧名搜索 |
| 云端收藏读取 | 走账号接口 `bookshelf/video/info`，与观看历史共用同一套登录态与设备身份；官方新域与账号 host、aid 按账号接口规范取用 |
| 打开收藏剧集 | 点击收藏项即拉取该剧分集并进入播放页；本地无档案时自动补齐分集列表 |
| 刷新与登录联动 | 登录成功、退出账号、账号状态变化时同步刷新收藏列表；收藏为空时给出明确提示而不是空白页 |

**修复**

| 主题 | 修复内容 |
|---|---|
| 空书架与格式变化 | 官方用 `null` 表示空书架，属正常状态返回空列表；字段结构缺失或有条目却解析不出时如实报错，不伪装成「没有收藏」 |
| 字段兼容 | 剧号、剧名、封面、集数、简介按「外层优先、内层兜底」逐个字段尝试，兼容不同版本的返回差异 |
| 收藏时间口径 | 收藏时间有秒与毫秒两种单位，统一归一为毫秒，避免出现「收藏于几年后」的时间 |

**说明**：本次为只读实现，不会在红果账号侧增删收藏；收藏内容始终留在官方账号，本机不留副本。

---

### 2026-11-25 · 修复「临时文件归属无法确认」：删除记录时同步清理临时目录

**与主干的不同**：上游在「仅删除任务记录」时直接丢弃记录，而临时下载目录的归属凭证（回执）恰好就存在这条记录里——记录一删，磁盘上的临时目录就再也认不出来，只能一直挂在「临时文件归属无法确认」的提示里，既占空间又不计入可释放空间。上游没有提供任何回收这类遗留目录的入口。

**新增功能**

| 功能 | 说明 |
|---|---|
| 记录删除前清理临时目录 | 「仅删除记录」现在会先按回执清理该任务名下的临时目录，再移除记录；释放的字节计入返回结果 |
| 残留临时文件清理入口 | 存储面板新增「清理残留临时文件」，列出任务记录已丢失、但仍带本应用归属标记的目录，确认后统一清理 |
| 残留目录识别 | 扫描下载根目录下的各来源与剧集目录，即使任务记录已全部清空也能发现磁盘上的遗留临时目录 |

**修复**

| 主题 | 修复内容 |
|---|---|
| 回执随记录丢失 | 临时目录的归属凭证不再随任务记录一起被丢弃，杜绝新的孤儿目录产生 |
| 清理范围 | 只清理名称匹配、含本应用 v2 随机标记、且只含本应用临时文件名的目录；出现任何其它文件一律保留并说明原因 |
| 结果上报 | 存在保留项时清理结果不再返回成功，明确列出未清理目录及原因 |

---

### 2026-11-25 · 修复长标题下载报 ENAMETOOLONG（按字节截断文件名）

**与主干的不同**：上游按用户设置直接拼接文件名，只对目录名做了「80 个字符」截断；中文与 emoji 在 UTF-8 下每字占 3–4 字节，长分集标题很容易把单个名字推到 255 字节以上。在 SMB / NAS 等按字节限制的共享盘上，下载完成后的发布步骤 `copyFile` 会直接抛 `ENAMETOOLONG`，任务失败且无法通过重试自愈。

**新增功能**

| 功能 | 说明 |
|---|---|
| 按 UTF-8 字节收敛文件名 | 统一的截断函数按字节预算裁剪，按码位逐个累加，不会把 emoji / 代理对切成半个字符 |
| 尾部信息保留 | 截断只作用于可变的标题部分，「_第N集」、季集标识 `SxxEee`、同名冲突去重后缀等必须保留的尾部在截断之后拼接，不会被切掉 |
| 临时文件余量 | 预算中预留 `.enc.tmp` / `.enc.tmp.decoded` 等临时后缀的字节，避免最终文件合法但在解密临时文件上溢出 |

**修复**

| 主题 | 修复内容 |
|---|---|
| 分集文件名 | 下载文件名不再可能超过 255 字节；未超长时命名结果与原来完全一致 |
| NAS 分集文件名 | NAS 导出用的 `剧名 SxxEee.mp4` 同样按字节截断，季集标识完整保留 |
| 合集输出名 | 「剧名_合集」默认输出名限定在安全字节数内，为重名时追加的 `(2)` 等后缀留出空间 |
| 目录名 | 目录名由「80 字符」改为按字节上限收敛，长中文剧名的文件夹不再触及上限 |
| 已失败任务的迁移 | 旧版本已写进任务记录的超长 `savePath`，在重试前会被识别并重建为合法名字，无需手动删除任务 |
| NAS 名称校验 | 文件夹名称校验由「字符数」改为字节数，与实际文件系统限制一致 |

---

### 2026-11-25 · 新增独立「黄果剧场」源：官网五大排行榜进入发现短剧页

**与主干的不同**：上游不含任何第三方来源源，也不含「黄果视频」源。本地版新增 `module:` 第三方源架构，其中「黄果剧场」对接官网网页版（`huangguoai.fit` / `huangguo.video`）的短码剧集体系，与本地已有的「黄果视频」源（基于 `huangguoai.com` 数字 ID）数据、剧集 ID 与取流链路互不相通，因此以独立来源而不是同一标签下的分类实现。第三方源默认关闭，需在设置的来源开关中开启「黄果剧场」，再到发现短剧页的「来源」下拉选中它。

**新增功能**

| 功能 | 说明 |
|---|---|
| 官网五大排行榜标签 | 热播榜 / 好评榜 / 飙升榜 / 下载榜 / 新剧榜，分别取官网 `/ranking`、`/ranking/good`、`/ranking/rising`、`/ranking/download`、`/ranking/new` 榜单页；解析名次、剧名、封面、集数与榜单指标（好评票数 / 热度 / 下载数 / 上架时间） |
| 搜索与详情 | `/search?q=` 卡片解析；`/series/{code}` 分集列表按集号正序；`/video/{code}` 单集详情与封面 / 简介 |
| HLS 播放 | 播放页 `data-hls` 指向 master.m3u8 时，解析 `EXT-X-STREAM-INF` 选最高清晰度子清单后再交给播放器；静态清单改走中性请求头 |
| 线路与凭证 | 官方新域优先、主域回退，识别 Cloudflare / 访问受限页；HTML 文档走浏览器头，年龄确认标记通过宿主 `credentials` 同源注入，避免脚本自塞 Cookie 被宿主过滤 |
| 源注册 | `vendor/source-modules/index.json` 登记 `huangguo-theater`，随包附带 manifest 与主脚本摘要 |

**修复**

| 主题 | 修复内容 |
|---|---|
| 相对清单地址 | 以 master 自身为基准解析 variant，避免把 `master.m3u8` 当成目录拼出不可用的子清单地址 |
| 分集顺序 | 官网剧集 chip 为倒序且锚文本只有裸集号；改为限定在剧集区块内，按 `title` / chip 集号正序并统一「第N集」标题，排除「开始观看」等非分集链接 |
| 失败可见性 | 所有线路被盾时抛出明确错误，避免宿主把空结果当成请求成功、发现页只显示空白 |

---

### 2026-11-25 · 首次汇总：SMB 网络盘、加密封面、15 个第三方源与上游 8.2 合并

**与主干的不同**：本地版 = 上游 v8.2 主线（V8-first 取源、SDK 会话复用与批量查询、创作者专辑 `content_type=1003`、Electron 44.11.5 / JIT entitlements）**＋ 22 个本地定制提交**。上游不含 SMB 网络盘专项优化、加密封面渲染、`module:` 第三方源架构，以及黄果 / 黄豆 / 剧果的协议修复。差异集中在 `main.js`、`preload.js`、`src/native/*`、`vendor/source-modules/*` 与新增的自测脚本。

> 本条是首次汇总时的快照，其中的提交数与源数量为当时的数字；后续追加的通报会在此基础上继续累加。

**新增功能**

| 功能 | 说明 |
|---|---|
| 15 个 `module:` 源 | `vendor/source-modules/index.json` 注册：笔盒、帝果、鬼片、Hanime1、韩小圈、黑桃、红果、黄果视频、黄豆视频、剧果、爱看机器人、禁果短剧、MissAV、青空、野果；带 manifest 与 sha256 校验 |
| 模块宿主与 worker | `src/native/module-host.js` / `module-worker.cjs` / `module-source.js`；worker 扩展 `bodyBase64`、`binaryResponse`、`hmacSha256`、`gzip`、`gunzip` |
| 黄豆二进制封包协议 | HMAC-SHA256 签名、AES-256-CBC、gzip、requestId 派生密钥、18 镜像回退 |
| 黄果直连 REST | `__cloudfrontCompat` / `directPublicGET`：浏览直连 GET、取流直连 POST，绕开已停用的 `/api/edge/request` |
| 加密封面渲染 | `hongguo-cover://` 自定义协议 + AES-128-CBC/PKCS7 解密，CSP 与本地库放行，含 NAS 导出解密 |
| NAS / SMB 专项 | `/sbin/mount` 最长前缀识别网络盘、6ms 时间切片校验、mtime 5s 容差、网络盘缓存 |
| 同源凭证注入 | `applyCredentialCookie()` 仅在同源时注入 CloudFront 签名 cookie，脚本不能自塞 Cookie |
| 创作者专辑兼容 | 合并冲突中同时保留 `module:` 路由与 `content_type=1003` 专辑路由 |

**关键修复**

| 主题 | 修复内容 |
|---|---|
| SMB / 下载 | 网络盘时间戳精度容差、时间切片校验去重、remux 后 `handle.sync()` 消除 ffprobe 竞态、第三方源允许低清晰度下载并携带简介 |
| 封面 | GIF 魔数按 4 字节判断、NAS 导出解密、app 内预览渲染、preload IPC 惰性透传兼容测试 mock |
| 黄果 | edge 网关漏 POST 导致 403、第 2 集起分集号解析 HTTP 400、ECDH 会话 400、封包网关 503（停用）→ 直连 GET/POST；移除重复的黄果AI |
| 剧果 | `performPlaylist` 未消费 `request.credentials.cookie` → 同源注入 CloudFront cookie，修复「来源返回 403」 |
| 黄豆 | requestId 派生 AES key 修正；VIP 集仅返回 10 秒试看 MP4，改为明确「付费/VIP 内容，仅提供试看」提示 |
| 播放凭证 | 签名 cookie 媒体凭证透传到播放器 |

---

<p align="center">
  <img src="build/icon.png" alt="Hongguo Drama Desktop Icon" width="112" height="112">
</p>

<h1 align="center">Hongguo Drama · Desktop</h1>

<p align="center"><strong>Discover, stream, track, download, and merge short dramas in one desktop app.</strong></p>

<p align="center">
  Unified browsing across Hongguo, Xifan, and Hema on macOS, Windows, and Linux.<br>
  Watch history, favorites, and download records are stored locally.
</p>

<p align="center">
  <a href="https://github.com/jackotom/hongguo-drama/releases/latest"><img alt="Latest Release" src="https://img.shields.io/github/v/release/jackotom/hongguo-drama?style=flat-square"></a>
  <img alt="macOS 13+" src="https://img.shields.io/badge/macOS-13%2B-555555?style=flat-square">
  <img alt="macOS arm64 / x64 · Windows x64 · Linux x64" src="https://img.shields.io/badge/platforms-Mac_arm64_%2F_x64_%C2%B7_Windows_x64_%C2%B7_Linux_x64-55746b?style=flat-square">
  <img alt="Local Storage" src="https://img.shields.io/badge/data-local_only-2f6f62?style=flat-square">
  <a href="LICENSE"><img alt="GPL-3.0 License" src="https://img.shields.io/badge/license-GPL--3.0-555555?style=flat-square"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README_ZH.md">简体中文</a>
</p>

<p align="center">
  <a href="#download--install"><strong>Download</strong></a> ·
  <a href="#core-features">Core Features</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#preview">Preview</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="https://github.com/jackotom/hongguo-drama/issues">Issues</a>
</p>

## Core Features

| Capability | What You Get |
|---|---|
| **Unified Discovery** | Search Hongguo, Xifan, and Hema in one place; browse categories, charts, share-link parsing, and full episode lists. |
| **Continuous Playback** | Shared progress across online and local playback with resume, auto-play next, 0.25x–4x speed, system Picture-in-Picture, and 2-episode prefetching. |
| **Download & Merge** | Episode selection, quality selection, retry failed tasks, concurrent downloads, local library management, and full-series MP4 merging. |
| **Flexible Windows** | Landscape/portrait layouts, always-on-top, stealth mini-window mode, and native Picture-in-Picture. |
| **Multi-Language UI** | Automatically follows your system locale (Chinese for `zh*` locales, English for all other locales), with manual switching in Settings (Simplified Chinese, Traditional Chinese, English). |

## Disclaimer

This project is an unofficial desktop client independently maintained by an individual developer for learning, research, and personal technical exchange. It is not affiliated with, sponsored by, endorsed by, or officially authorized by Hongguo Drama or its operators. Third-party names and trademarks are referenced solely to describe compatibility.

- **Third-Party APIs & Content**: Content is fetched from third-party interfaces controlled by their respective platforms. All copyrights to videos, images, and text belong to their respective owners. This project's open-source license applies only to its source code and grants no rights to third-party content, services, or accounts.
- **Usage Boundaries**: Users must comply with applicable laws, platform terms of service, and rights holders' requirements. Do not use this app to bypass paywalls, access controls, or DRM, or for unauthorized redistribution or commercial use.
- **Service & Account Risks**: Third-party endpoints may change, rate-limit, or stop working at any time. Availability and continuous maintenance are not guaranteed.
- **Limitation of Liability**: Provided "as is" without warranty of any kind, to the extent permitted by applicable law.
- **Rights Holder Feedback**: If you are a rights holder and believe this project infringes your rights, please open an [Issue](https://github.com/jackotom/hongguo-drama/issues) with details and proof of ownership. Do not post credentials or sensitive personal data publicly.

## Download & Install

**Current release: v9.8** (internal `9.8.0`, desktop build `9.8.1`).

Highlights in v9.8:

- **Official Hongguo danmaku emojis with Emoji fallback (PR #250 by [@whuib](https://github.com/whuib)):** timeline danmaku and episode comment danmaku now render the 53 official Hongguo CDN PNG emojis on demand (anonymous CORS, no referrer), falling back seamlessly to system Emoji before load or on failure with fixed width placeholders and accurate multi-emoji lane width calculation.
- **Completed missing emoji fallback mappings & input hardening:** added missing tokens such as `[KISS]`, `[求爆更]`, `[求关注]`, and `[马上有福]` (`🐎` fallback as official web CDN has no PNG for it), and hardened `danmakuLine` against empty or non-string inputs.
- Four-platform builds remain GitHub Actions-only (unsigned/unnotarized macOS arm64 & x64, Windows x64, Linux x64 AppImage); the Release does not actively include source archives.

| Platform | v9.8 Assets | Notes |
|---|---|---|
| **Apple Silicon Mac** (M1–M4, macOS 13+) | [DMG](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/Hongguo-9.8-mac-arm64.dmg) · [ZIP](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/hongguo-downloader-9.8-mac-arm64.zip) | Cloud build (unsigned/unnotarized); see First Launch below |
| **Intel Mac** (x64, macOS 13+) | [DMG](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/Hongguo-9.8-mac-x64.dmg) · [ZIP](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/hongguo-downloader-9.8-mac-x64.zip) | Cloud build (unsigned/unnotarized); see First Launch below |
| **Windows x64** | [Installer](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/hongguo-downloader-9.8-win-x64-setup.exe) · [Portable EXE](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/hongguo-downloader-9.8-win-x64.exe) · [Portable ZIP](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/hongguo-downloader-9.8-win-x64.zip) | Cloud build; unsigned EXE |
| **Linux x64** | [AppImage](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/hongguo-downloader-9.8-linux-x64.AppImage) | Cloud build; mark executable before running |

[v9.8 Release Page](https://github.com/jackotom/hongguo-drama/releases/tag/v9.8) · [SHA256](https://github.com/jackotom/hongguo-drama/releases/download/v9.8/SHA256SUMS.txt).

> **Android Phone APK / Android TV:** Please download from [N3urda/hongguoTV](https://github.com/N3urda/hongguoTV) (independently maintained).

### First Launch Tips

> [!WARNING]
> **macOS (v9.8 is unsigned / unnotarized)**
>
> macOS may report that the app is "damaged" or from an "unidentified developer" on first launch:
> 1. Open the `.dmg` and drag the app into **Applications**.
> 2. Run in Terminal:
>    ```sh
>    xattr -cr /Applications/红果短剧.app
>    ```
> 3. Open the app from Applications. If prompted again, allow it in **System Settings → Privacy & Security**.

| Platform | First Launch |
|---|---|
| **Windows** | If Microsoft Defender SmartScreen warns on the unsigned EXE, click **More info → Run anyway**. |
| **Linux** | Make the AppImage executable and run it: `chmod +x hongguo-downloader-9.8-linux-x64.AppImage && ./hongguo-downloader-9.8-linux-x64.AppImage` |

## Quick Start

1. Open **Settings** and choose your download folder.
2. Browse in **Discover**, or search by title, share link, or drama ID.
3. Open a drama's details to stream immediately or queue episodes for download.
4. Resume anytime from **My Library** or **Watch History**; manage retries and full-series MP4 merging in **Downloads**.

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `Space` | Play / Pause |
| `←` / `→` | Seek backward / forward 5 seconds |
| `↑` / `↓` | Previous / Next episode |
| `A` | Toggle auto-play next |
| `S` / `D` | Decrease / Increase playback speed (default step 0.25x) |
| `F` | Toggle fullscreen |
| `Esc` | Exit portrait fill-window mode or close menus/dialogs |

All shortcuts can be customized in **Settings → Playback Shortcuts**.

## Preview

![Hongguo Drama 9.9.1 discover view](docs/screenshots/macos-v9.9.1-discover.png)

## FAQ

- **Why are some episodes locked or unavailable?** Availability and resolution are determined by the upstream sources. The app does not bypass paywalls or unlock paid episodes.
- **Where are settings, history, and downloads stored?**
  - macOS: `~/Library/Application Support/hongguo-downloader/`
  - Windows Installer: `%APPDATA%\hongguo-downloader\`
  - Windows Portable: `data\` alongside the executable
  - Linux: `~/.config/hongguo-downloader/`
- **How do I switch interface language?** The app defaults to Chinese on Chinese system locales (`zh*`) and English on all other locales (reading `LC_ALL` / `LC_MESSAGES` / `LANG` on Linux). You can override this anytime in **Settings → Language**.
- **How do I report a bug?** Open an [Issue](https://github.com/jackotom/hongguo-drama/issues) with your app version, OS/architecture, source, reproduction steps, and error message (strip any personal paths or proxy credentials).

## Building from Source

Built with **Electron + React + Node.js** (requires Node.js 22.12+).

```sh
git clone https://github.com/jackotom/hongguo-drama.git
cd hongguo-drama
npm ci
npm run dev
```

For platform packaging, FFmpeg/x264 GPLv3 corresponding source packages, and release workflows, see [docs/RELEASING.md](docs/RELEASING.md) and the full Chinese documentation in [README_ZH.md](README_ZH.md).

## License & Acknowledgments

Licensed under **[GPL-3.0](LICENSE)**. See [NOTICE](NOTICE), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), and [CONTRIBUTORS.md](CONTRIBUTORS.md) for upstream attributions and contributor credits.
