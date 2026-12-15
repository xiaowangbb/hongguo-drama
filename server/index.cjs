// Hongguo Drama 8.9: server entry (NAS 常驻服务定制版).
// 新增：红果账号（扫码登录 + 加密会话）、收藏夹自动下载、桌面端命名对齐、
// 并发下载队列、第三方来源开关与完整 Web 管理 API。
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Storage, fail, safeError, assertFields, numericId, seriesId, validSeriesId } = require('./storage.cjs');
const defaultMedia = require('./media.cjs');
const { search: searchHongguo } = require('./search.cjs');
const { createTokenSafeStorage } = require('./account-store.cjs');
const { createAccountService } = require('../src/native/account-session');
const { createServerFavoriteAuto } = require('./favorite-auto.cjs');
const { ensureSeriesMetadata } = require('./naming.cjs');
const PUBLIC = path.join(__dirname, 'public');

function makeTask(fields) {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), ...fields, status: 'queued', progress: 0, createdAt: now, updatedAt: now };
}
function pausesDownloads(error) {
  if ([403, 429].includes(Number(error?.response?.status))) return true;
  return ['BUSINESS_REJECTED', 'DEVICE_REGISTRATION_FAILED'].includes(error?.code)
    || error?.code === 'SOURCE_UNAVAILABLE' && error.sources?.some(item => item.source === 'app' && /^(?:BUSINESS_REJECTED|DEVICE_REGISTRATION_FAILED|HTTP_(?:403|429))$/.test(item.code));
}
async function body(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw fail('请求必须使用 application/json', 415);
  let bytes = 0, chunks = [];
  for await (const chunk of request) { bytes += chunk.length; if (bytes > 65536) throw fail('请求过大', 413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail('JSON 格式无效'); }
}
/**
 * 准备第三方来源脚本的运行环境。
 *
 * 两件事：
 *  1) 初始化 store —— module-source 用它存「已启用来源」与站点会话。
 *  2) 写入启用列表 —— 桌面端由设置界面勾选；服务端没有设置界面时
 *     用环境变量 MODULE_SOURCES（逗号分隔的源 id）。未指定时启用全部。
 *     Web 管理页的「来源管理」可随时开关，结果写回 app-data.json。
 */
function prepareModuleSources(dataRoot) {
  const store = require('../src/store');
  try { fs.mkdirSync(dataRoot, { recursive: true }); } catch (_) { /* 目录已存在 */ }
  store.init(path.join(dataRoot, 'app-data.json'));
  const wanted = String(process.env.MODULE_SOURCES || '').trim();
  const sources = require('../src/native/module-source');
  const settings = store.getSettings() || {};
  const enabled = { ...(settings.module_sources || {}) };
  if (wanted) {
    const ids = new Set(wanted.split(',').map(item => item.trim()).filter(Boolean));
    for (const source of sources.listSources()) enabled[source.id] = ids.has(source.id);
  } else if (!Object.keys(enabled).length) {
    // 首次没有历史开关时启用全部；之后尊重 Web 管理页的保存结果。
    for (const source of sources.listSources()) enabled[source.id] = true;
  }
  store.saveSettings({ ...settings, module_sources: enabled });
  return enabled;
}

function createApp({
  token, dataRoot, downloadRoot, media = defaultMedia, search = searchHongguo, autoStart = true,
  folderOverrides = '',
  concurrency = Number(process.env.DOWNLOAD_CONCURRENCY || 2),
  nameFormat = process.env.NAME_FORMAT || '',
  accountService = null,
  favoriteAuto = false,
  autoIntervalMinutes = Number(process.env.FAVORITE_POLL_MINUTES || 10),
  autoQuality = process.env.FAVORITE_QUALITY || process.env.DOWNLOAD_QUALITY || 'auto',
  metadata = process.env.DOWNLOAD_METADATA === '1',
  hongguo = null,
  log = (...args) => console.log(...args),
}) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 256 || /\s/.test(token)) throw fail('必须配置 32 至 256 字符的 HONGGUO_TOKEN，不得含空白');
  const digest = crypto.createHash('sha256').update(`Bearer ${token}`).digest();
  const store = new Storage(dataRoot, downloadRoot, { folderOverrides, nameFormat });
  const maxConcurrent = Math.max(1, Math.min(8, Number(concurrency) || 2));
  let stopped = false, reading = 0, shuttingDown, nextDownloadAt = 0, downloadTimer;
  const activeTasks = new Map(); // taskId -> { controller, promise }
  const controllerById = new Map();
  const authorized = request => crypto.timingSafeEqual(digest, crypto.createHash('sha256').update(String(request.headers.authorization || '')).digest());

  // ---- 红果账号服务（容器内用令牌派生密钥加密会话） ----
  let account = accountService;
  if (!account) {
    try {
      account = createAccountService({
        filePath: path.join(store.dataRoot, 'account-session.bin'),
        safeStorage: createTokenSafeStorage(token),
        onAccountExpired: () => {
          log('[Account] 登录态已过期，请到 Web 管理页重新扫码');
          try { auto?.reset?.(); } catch (_) { /* 自动下载机可能尚未创建 */ }
        },
      });
    } catch (error) {
      log(`[Account] 账号服务初始化失败：${safeError(error)}`);
    }
  }

  let auto = null;
  function drain() {
    if (stopped) return;
    if (activeTasks.size >= maxConcurrent) return;
    try { store.checkRoot(); } catch (error) {
      if (error.code !== 'MOUNT_CHANGED') return;
      try { store.interruptQueued('下载挂载已变化，已暂停剩余任务；请恢复原挂载后手动重试'); } catch { stopped = true; }
      return;
    }
    while (activeTasks.size < maxConcurrent) {
      const task = store.tasks.find(item => item.status === 'queued' && !activeTasks.has(item.id));
      if (!task) return;
      if (task.type === 'download' && nextDownloadAt > Date.now()) {
        clearTimeout(downloadTimer);
        downloadTimer = setTimeout(drain, nextDownloadAt - Date.now());
        return;
      }
      startTask(task);
      if (task.type === 'download') nextDownloadAt = Date.now() + 1000;
    }
  }
  function startTask(task) {
    const controller = new AbortController();
    controllerById.set(task.id, controller);
    try { store.update(task, { status: 'running', error: '', progress: 0 }); }
    catch { stopped = true; controllerById.delete(task.id); return; }
    let lastUpdate = 0, storageFailed = false;
    const update = progress => {
      if (task.status !== 'running' || Date.now() - lastUpdate < 1000 || storageFailed) return;
      lastUpdate = Date.now();
      try { store.update(task, { progress }); } catch { storageFailed = true; stopped = true; controller.abort(); }
    };
    const promise = (async () => {
      try {
        await media[task.type](task, store, controller.signal, update);
        if (task.status === 'running' && !storageFailed) store.complete(task);
      } catch (error) {
        if (task.status === 'running' && !storageFailed) store.update(task, { status: 'failed', error: safeError(error) });
        if (!storageFailed && error.code === 'MOUNT_CHANGED') store.interruptQueued('下载挂载已变化，已暂停剩余任务；请恢复原挂载后手动重试');
        else if (!storageFailed && pausesDownloads(error)) store.interruptQueued('来源拒绝请求，已暂停队列；请稍后手动重试');
      } finally {
        controllerById.delete(task.id);
        activeTasks.delete(task.id);
        if (!stopped) setImmediate(drain);
      }
    })().catch(() => { stopped = true; }).finally(() => { activeTasks.delete(task.id); });
    activeTasks.set(task.id, { controller, promise });
  }

  // ---- 收藏夹自动下载机（可选） ----
  if (favoriteAuto && typeof favoriteAuto === 'object') {
    auto = favoriteAuto;
  } else if (favoriteAuto && account) {
    try {
      auto = createServerFavoriteAuto({
        storage: store,
        account,
        hongguo: hongguo || require('../src/native/hongguo'),
        dataRoot: store.dataRoot,
        intervalMinutes: autoIntervalMinutes,
        quality: autoQuality,
        metadata,
        drain: () => drain(),
        log,
      });
    } catch (error) {
      log(`[FavoriteAuto] 初始化失败：${safeError(error)}`);
    }
  }

  function accountCall(run) {
    if (!account) throw fail('账号服务不可用', 503);
    return run(account);
  }

  const server = http.createServer(async (request, response) => {
    const send = (status, value) => { if (!response.headersSent) { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(value)); } };
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/health' && request.method === 'GET') return send(stopped ? 503 : 200, { status: stopped ? 'stopping' : 'ok' });
      if (!url.pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(request.method)) throw fail('方法不允许', 405);
        const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['styles.css', 'text/css; charset=utf-8'], '/styles.css': ['styles.css', 'text/css; charset=utf-8'] };
        const file = files[url.pathname]; if (!file || !fs.existsSync(path.join(PUBLIC, file[0]))) throw fail('页面不存在', 404);
        response.setHeader('Content-Type', file[1]); return response.end(request.method === 'HEAD' ? undefined : fs.readFileSync(path.join(PUBLIC, file[0])));
      }
      if (!authorized(request)) throw fail('访问令牌无效', 401);
      if (stopped) throw fail('服务正在停止或持久化失败，请检查存储后重启', 503);
      if (request.headers.origin) {
        let origin; try { origin = new URL(request.headers.origin); } catch { throw fail('来源无效', 403); }
        if (origin.host !== request.headers.host || !['http:', 'https:'].includes(origin.protocol)) throw fail('只允许同源请求', 403);
      }
      const route = url.pathname;
      if (request.method === 'GET' && route === '/api/status') {
        return send(200, {
          success: true, version: require('../package.json').version, downloadRoot: store.root, concurrency: maxConcurrent,
          nameFormat: store.nameFormat, metadataEnabled: metadata, favoriteAutoEnabled: Boolean(auto),
        });
      }
      if (request.method === 'GET' && route === '/api/system') {
        let storageInfo = null;
        try {
          const stat = fs.statfsSync(store.root);
          storageInfo = { freeBytes: Number(stat.bavail) * Number(stat.bsize), totalBytes: Number(stat.blocks) * Number(stat.bsize) };
        } catch (_) { /* 部分文件系统不支持 statfs */ }
        const memory = process.memoryUsage();
        let accountStatus = { signedIn: false };
        try { const status = await accountCall(current => current.status()); accountStatus = { signedIn: status.signedIn === true, account: status.account || null, error: status.error || '' }; } catch (_) { /* 账号状态查询失败不影响系统信息 */ }
        return send(200, {
          success: true,
          version: require('../package.json').version, node: process.version, platform: process.platform, arch: process.arch,
          uptimeSeconds: Math.floor(process.uptime()), pid: process.pid,
          concurrency: maxConcurrent, nameFormat: store.nameFormat, metadataEnabled: metadata,
          downloadRoot: store.root, dataRoot: store.dataRoot,
          storage: storageInfo,
          memory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal },
          tasks: {
            total: store.tasks.length,
            queued: store.tasks.filter(t => t.status === 'queued').length,
            running: activeTasks.size,
            completed: store.tasks.filter(t => t.status === 'completed').length,
            failed: store.tasks.filter(t => t.status === 'failed').length,
            interrupted: store.tasks.filter(t => t.status === 'interrupted').length,
            cancelled: store.tasks.filter(t => t.status === 'cancelled').length,
          },
          favoriteAuto: auto ? { enabled: true, ...auto.snapshot() } : null,
          account: accountStatus,
        });
      }
      if (request.method === 'GET' && route === '/api/sources') {
        // 可用来源清单：红果官方 + 第三方来源脚本（含启用状态）。
        const list = [{ id: '', label: '红果短剧', kind: 'builtin', enabled: true }];
        try {
          const moduleSource = require('../src/native/module-source');
          for (const source of moduleSource.listSources()) {
            list.push({ id: `module:${source.id}`, sourceId: source.id, label: source.label || source.id, kind: 'module', enabled: moduleSource.isEnabled(source.id) });
          }
        } catch (_) { /* 来源清单不可用时只返回红果官方 */ }
        return send(200, { success: true, sources: list });
      }
      if (request.method === 'GET' && route === '/api/tasks') {
        store.checkRoot(); store.reconcileCompleted();
        return send(200, { success: true, tasks: store.tasks.map(task => store.publicTask(task)).reverse() });
      }
      if (request.method === 'GET' && route === '/api/account/status') {
        const result = await accountCall(current => current.status());
        return send(200, result);
      }
      if (request.method === 'GET' && route === '/api/account/favorites') {
        const result = await accountCall(current => current.favorites());
        return send(200, { ...result, results: Array.isArray(result.results) ? result.results : [] });
      }
      if (request.method === 'GET' && route === '/api/auto/status') {
        if (!auto) return send(200, { success: true, enabled: false });
        return send(200, { success: true, enabled: true, ...auto.snapshot() });
      }
      if (request.method === 'GET' && (route === '/api/search' || /^\/api\/series\/[^/]+$/.test(route))) {
        if (reading >= 2) throw fail('上游查询繁忙，请稍后重试', 429);
        reading++;
        try {
          if (route === '/api/search') {
            const q = (url.searchParams.get('q') || '').trim(), page = Number(url.searchParams.get('page') || 1);
            if (!q || q.length > 200 || !Number.isInteger(page) || page < 1 || page > 50) throw fail('搜索词或页码无效');
            const result = await search(q, { page, retries: 1, deadline: Date.now() + 20000, source: url.searchParams.get('source') || '' });
            const results = (result.results || []).filter(item => validSeriesId(item.series_id)).map(item => ({ series_id: String(item.series_id), series_title: String(item.series_title || ''), cover: String(item.cover || ''), total: item.total, source: String(item.source || '') }));
            return send(200, { success: true, results, page, hasMore: result.hasMore === true || result.has_more === true });
          }
          return send(200, { success: true, series: await media.series(seriesId(decodeURIComponent(route.split('/').pop()))) });
        } finally { reading--; }
      }
      const fileRoute = /^\/api\/files\/([a-f0-9-]{36})$/.exec(route);
      if (fileRoute && request.method === 'GET') {
        const task = store.get(fileRoute[1]); if (task.status !== 'completed') throw fail('文件尚未完成', 409);
        const file = store.artifact(task).file, fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW), stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size < 1) { fs.closeSync(fd); throw fail('文件不可用', 409, 'ARTIFACT_INVALID'); }
        response.setHeader('Content-Type', 'video/mp4'); response.setHeader('Content-Length', stat.size);
        response.setHeader('Content-Disposition', `attachment; filename="${task.id}.mp4"`);
        const stream = fs.createReadStream(file, { fd, autoClose: true });
        response.once('close', () => stream.destroy()); stream.on('error', () => response.destroy()); return stream.pipe(response);
      }
      if (request.method !== 'POST') throw fail('接口不存在', 404);
      const payload = await body(request);
      if (route === '/api/sources/toggle') {
        assertFields(payload, ['id', 'enabled']);
        if (typeof payload.id !== 'string' || typeof payload.enabled !== 'boolean') throw fail('来源开关参数无效');
        try {
          const moduleSource = require('../src/native/module-source');
          moduleSource.setEnabled(payload.id.replace(/^module:/, ''), payload.enabled);
        } catch (error) { throw fail(safeError(error), 400); }
        return send(200, { success: true });
      }
      if (route === '/api/account/login/start') {
        assertFields(payload, []);
        const result = await accountCall(current => current.startLogin());
        return send(200, result);
      }
      if (route === '/api/account/login/poll') {
        assertFields(payload, ['loginId']);
        if (typeof payload.loginId !== 'string' || !payload.loginId) throw fail('登录会话无效');
        let result;
        try { result = await accountCall(current => current.pollLogin(payload.loginId)); }
        catch (error) { throw fail(safeError(error), 400); }
        if (result.status === 'signed-in' && auto) auto.check({ trigger: 'login' }).catch(() => {});
        return send(200, result);
      }
      if (route === '/api/account/login/cancel') {
        assertFields(payload, ['loginId']);
        const result = await accountCall(current => current.cancelLogin(typeof payload.loginId === 'string' ? payload.loginId : ''));
        return send(200, result);
      }
      if (route === '/api/account/logout') {
        assertFields(payload, []);
        const result = await accountCall(current => current.logout());
        // 换账号后旧基准没有意义，清掉并落盘，避免新账号收藏被当成已处理。
        if (auto) { try { auto.reset(); } catch (_) { /* 忽略 */ } }
        return send(200, result);
      }
      if (route === '/api/account/history') {
        assertFields(payload, ['refresh']);
        const result = await accountCall(current => current.history({ refresh: payload.refresh === true }));
        return send(200, { ...result, results: Array.isArray(result.results) ? result.results : [] });
      }
      if (route === '/api/auto/check') {
        assertFields(payload, ['force']);
        if (!auto) throw fail('收藏夹自动下载未启用', 400);
        const result = await auto.check({ force: payload.force === true, trigger: 'manual' });
        return send(200, result);
      }
      if (route === '/api/auto/start') {
        assertFields(payload, []);
        if (!auto) throw fail('收藏夹自动下载未启用', 400);
        auto.start();
        auto.check({ trigger: 'start' }).catch(() => {});
        return send(200, { success: true, ...auto.snapshot() });
      }
      if (route === '/api/auto/stop') {
        assertFields(payload, []);
        if (!auto) throw fail('收藏夹自动下载未启用', 400);
        return send(200, { success: true, ...auto.stop() });
      }
      if (route === '/api/auto/reset') {
        assertFields(payload, []);
        if (!auto) throw fail('收藏夹自动下载未启用', 400);
        return send(200, { success: true, ...auto.reset() });
      }
      if (route === '/api/auto/redownload') {
        assertFields(payload, ['seriesId']);
        if (!auto) throw fail('收藏夹自动下载未启用', 400);
        if (typeof payload.seriesId !== 'string' || !/^\d{1,30}$/.test(payload.seriesId)) throw fail('剧号无效');
        const result = await auto.redownload(payload.seriesId);
        return send(200, result);
      }
      if (route === '/api/downloads') {
        assertFields(payload, ['seriesId', 'episodeIds', 'quality']); seriesId(payload.seriesId);
        store.checkRoot();
        if (!Array.isArray(payload.episodeIds) || !payload.episodeIds.length || payload.episodeIds.length > 1000 || payload.episodeIds.some(id => !validSeriesId(id)) || new Set(payload.episodeIds).size !== payload.episodeIds.length) throw fail('请选择有效且不重复的分集');
        const quality = payload.quality || 'auto'; if (!['auto', '720p', '1080p'].includes(quality)) throw fail('画质无效');
        if (reading >= 2) throw fail('上游查询繁忙，请稍后重试', 429);
        let detail; reading++; try { detail = await media.series(payload.seriesId); } finally { reading--; }
        const selected = detail.episodes.filter(item => payload.episodeIds.includes(item.vid));
        if (selected.length !== payload.episodeIds.length) throw fail('选择包含不属于本剧的分集');
        // Resolve duplicates after the awaited catalogue so concurrent submissions remain idempotent.
        const tasks = [], added = [];
        for (const episode of selected) {
          let existing = store.tasks.find(item => item.type === 'download' && item.seriesId === payload.seriesId && item.vid === episode.vid && item.quality === quality && ['queued', 'running', 'completed'].includes(item.status));
          if (existing?.status === 'completed') {
            try { store.artifact(existing); } catch (error) {
              if (error.code !== 'ARTIFACT_INVALID') throw error;
              store.quarantineArtifact(existing);
              store.update(existing, { status: 'queued', progress: 0, error: '', artifact: null });
            }
          }
          const task = existing || makeTask({ type: 'download', seriesId: detail.series_id, seriesTitle: detail.series_title, vid: episode.vid, episodeIndex: episode.vid_index, episodeTitle: episode.title, quality });
          tasks.push(task); if (!existing) added.push(task);
        }
        if (added.length) store.add(added);
        if (metadata) {
          ensureSeriesMetadata(store, { seriesId: detail.series_id, seriesTitle: detail.series_title, cover: detail.cover || '' }, { log })
            .catch(error => log(`[Metadata] 写入失败：${safeError(error)}`));
        }
        send(202, { success: true, tasks: tasks.map(task => store.publicTask(task)) }); if (autoStart) drain(); return;
      }
      if (route === '/api/merge') {
        assertFields(payload, ['taskIds']);
        if (!Array.isArray(payload.taskIds) || payload.taskIds.length < 2 || payload.taskIds.length > 1000 || new Set(payload.taskIds).size !== payload.taskIds.length) throw fail('请至少选择两个不同的已完成分集');
        const inputs = payload.taskIds.map(id => store.get(id)).sort((a, b) => a.episodeIndex - b.episodeIndex), first = inputs[0];
        if (inputs.some(input => input.type !== 'download' || input.status !== 'completed' || input.seriesId !== first.seriesId) || new Set(inputs.map(input => input.episodeIndex)).size !== inputs.length) throw fail('只允许同剧且集号不重复的已完成分集合并');
        for (const input of inputs) {
          try { store.artifact(input); } catch (error) {
            if (error.code === 'MOUNT_CHANGED') throw error;
            if (error.code === 'ARTIFACT_INVALID') throw fail('分集文件不可用，请重新下载', 409, 'ARTIFACT_INVALID');
            throw error;
          }
        }
        const filename = store.uniqueMergeName(first.seriesId, first.seriesTitle);
        const task = makeTask({ type: 'merge', seriesId: first.seriesId, seriesTitle: first.seriesTitle, taskIds: inputs.map(input => input.id), filename });
        store.add([task]); send(202, { success: true, task: store.publicTask(task) }); if (autoStart) drain(); return;
      }
      const action = /^\/api\/tasks\/([a-f0-9-]{36})\/(retry|cancel)$/.exec(route);
      if (action) {
        assertFields(payload, []); const task = store.get(action[1]);
        if (action[2] === 'retry') {
          if (!['failed', 'cancelled', 'interrupted'].includes(task.status) || controllerById.has(task.id)) throw fail('当前任务不能重试，请等待停止完成', 409);
          if (task.type === 'download' && store.tasks.some(other => other.id !== task.id && other.type === 'download' && other.seriesId === task.seriesId && other.vid === task.vid && other.quality === task.quality && ['queued', 'running', 'completed'].includes(other.status))) throw fail('同集同画质已有有效任务，请使用现有任务', 409);
          store.update(task, { status: 'queued', progress: 0, error: '' });
        } else {
          if (!['queued', 'running'].includes(task.status)) throw fail('当前任务不能取消', 409);
          store.update(task, { status: 'cancelled', error: '已取消；已完成文件保留' }); controllerById.get(task.id)?.abort();
        }
        send(200, { success: true, task: store.publicTask(task) }); if (autoStart) drain(); return;
      }
      throw fail('接口不存在', 404);
    } catch (error) {
      if (error.code === 'MOUNT_CHANGED') {
        try { store.interruptQueued('下载挂载已变化，已暂停剩余任务；请恢复原挂载后手动重试'); } catch { stopped = true; }
        return send(409, { success: false, code: 'MOUNT_CHANGED', error: safeError(error) });
      }
      send(error.status || 500, { success: false, error: safeError(error) });
    }
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000; server.maxConnections = 64;
  if (autoStart) setImmediate(drain);
  async function close() {
    if (shuttingDown) return shuttingDown;
    stopped = true;
    clearTimeout(downloadTimer);
    if (auto) { try { auto.stop(); } catch (_) { /* 忽略 */ } }
    shuttingDown = (async () => {
      try {
        for (const task of store.tasks.filter(item => item.status === 'running')) store.update(task, { status: 'interrupted', error: '服务已停止，请手动重试' });
      } catch {} finally { for (const controller of controllerById.values()) controller.abort(); }
      const closed = new Promise(resolve => server.listening ? server.close(resolve) : resolve());
      server.closeIdleConnections();
      await Promise.allSettled([...activeTasks.values()].map(item => item.promise));
      await closed;
    })();
    return shuttingDown;
  }
  return { server, store, close, drain, account, auto };
}
if (require.main === module) {
  try {
    const dataRoot = process.env.DATA_DIR || '/data';
    // openhongguo 的匿名设备档案默认写到 ~/.config，只读根文件系统的容器里
    // 不可写会导致该来源永久失败。指定到 /data 下的持久化目录，重启后匿名
    // 设备身份也能沿用。
    if (!process.env.XDG_CONFIG_HOME) process.env.XDG_CONFIG_HOME = path.join(dataRoot, 'config');
    try { fs.mkdirSync(process.env.XDG_CONFIG_HOME, { recursive: true, mode: 0o700 }); } catch (_) { /* profilePath 会回退出到临时目录 */ }
    // 第三方来源脚本需要 store 提供「已启用来源」列表；桌面端由设置界面写入，
    // 服务端由 Web 管理页或环境变量 MODULE_SOURCES 控制。默认启用全部。
    prepareModuleSources(dataRoot);
    const autoEnabled = process.env.FAVORITE_AUTO !== '0';
    const app = createApp({
      token: process.env.HONGGUO_TOKEN,
      dataRoot,
      downloadRoot: process.env.DOWNLOAD_DIR || '/downloads',
      folderOverrides: process.env.SOURCE_FOLDERS || '',
      concurrency: Number(process.env.DOWNLOAD_CONCURRENCY || 2),
      nameFormat: process.env.NAME_FORMAT || '',
      favoriteAuto: autoEnabled,
      autoIntervalMinutes: Number(process.env.FAVORITE_POLL_MINUTES || 10),
      autoQuality: process.env.FAVORITE_QUALITY || 'auto',
      metadata: process.env.DOWNLOAD_METADATA !== '0',
    });
    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('端口无效');
    app.server.listen(port, process.env.HOST || '0.0.0.0', () => {
      console.log(`Hongguo Web listening on port ${port}`);
      if (app.auto && autoEnabled) {
        app.auto.start();
        app.auto.check({ trigger: 'start' }).catch(() => {});
      }
    });
    app.server.on('error', error => { console.error(`服务启动失败：${error.code || '未知'}`); process.exit(1); });
    for (const event of ['SIGTERM', 'SIGINT']) process.once(event, () => { app.close().then(() => process.exit(0), () => process.exit(1)); });
  } catch (error) { console.error(safeError(error)); process.exitCode = 1; }
}
module.exports = { createApp, makeTask, prepareModuleSources };
