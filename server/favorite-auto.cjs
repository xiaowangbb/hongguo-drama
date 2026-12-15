// 服务端收藏夹自动下载：把桌面端的状态机接到服务端进程。
//
// 与桌面端的差异：
//   - 状态机状态（基准/已处理/最近结果）持久化到 /data/favorite-auto-state.json，
//     容器重启后基准仍在，停机期间新加收藏也会被发现并下载；
//   - 入队直接写服务端任务库并唤醒调度器，不经过 HTTP；
//   - 账号服务由服务端进程内的 createAccountService 提供（扫码登录态）。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createFavoriteAutoDownloader } = require('../src/native/favorite-auto-download');
const { safeError, validSeriesId } = require('./storage.cjs');
const { ensureSeriesMetadata } = require('./naming.cjs');

function createAutoStateStore(filePath, log = () => {}) {
  let loaded = false;
  let state = null;
  return {
    load() {
      if (loaded) return state;
      loaded = true;
      try {
        if (!fs.existsSync(filePath)) return null;
        const stat = fs.lstatSync(filePath);
        if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('状态文件无效');
        state = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return state;
      } catch (error) {
        log(`[FavoriteAuto] 状态文件读取失败，已忽略：${safeError(error)}`);
        return null;
      }
    },
    save(next) {
      state = next;
      loaded = true;
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(next)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, filePath);
    },
  };
}

function makeDownloadTask(fields) {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), ...fields, status: 'queued', progress: 0, createdAt: now, updatedAt: now };
}

function createServerFavoriteAuto({
  storage,
  account,
  hongguo = require('../src/native/hongguo'),
  dataRoot,
  intervalMinutes = 10,
  quality = 'auto',
  metadata = true,
  drain = () => {},
  log = () => console.log,
}) {
  if (!['auto', '720p', '1080p'].includes(quality)) throw new Error('FAVORITE_QUALITY 只支持 auto / 720p / 1080p');
  const stateFile = path.join(dataRoot, 'favorite-auto-state.json');
  const persistence = createAutoStateStore(stateFile, log);
  const intervalMs = Math.max(1, Number(intervalMinutes) || 10) * 60 * 1000;

  /** 与桌面端 enqueueEpisodes 语义一致：去重、跳过已完成有效文件、唤醒调度。 */
  async function enqueue({ seriesId, seriesTitle, episodes, cover }) {
    storage.checkRoot();
    const title = String(seriesTitle || '未命名短剧');
    const list = Array.isArray(episodes) ? episodes : [];
    if (!list.length) throw new Error('没有可下载的分集');
    const added = [];
    const seen = new Set();
    for (const episode of list) {
      const vid = String(episode?.vid || '');
      const index = Number(episode?.vid_index);
      if (!validSeriesId(vid) || !Number.isSafeInteger(index) || index < 1) throw new Error('分集身份无效');
      if (seen.has(vid)) continue;
      seen.add(vid);
      let existing = storage.tasks.find(item => item.type === 'download' && item.seriesId === String(seriesId) && item.vid === vid
        && item.quality === quality && ['queued', 'running', 'completed'].includes(item.status));
      if (existing?.status === 'completed') {
        try { storage.artifact(existing); }
        catch (error) {
          if (error.code !== 'ARTIFACT_INVALID') throw error;
          storage.quarantineArtifact(existing);
          storage.update(existing, { status: 'queued', progress: 0, error: '', artifact: null });
        }
      }
      if (!existing) {
        existing = makeDownloadTask({
          type: 'download', seriesId: String(seriesId), seriesTitle: title, vid,
          episodeIndex: index, episodeTitle: String(episode.title || ''), quality,
        });
        added.push(existing);
      }
    }
    if (added.length) storage.add(added);
    if (metadata) {
      // 资料写入不阻塞入队与下载；失败只记录日志。
      ensureSeriesMetadata(storage, { seriesId: String(seriesId), seriesTitle: title, cover: cover || '' }, { log })
        .catch(error => log(`[Metadata] ${title} 资料写入失败：${safeError(error)}`));
    }
    if (added.length) { try { drain(); } catch (error) { log(`[FavoriteAuto] 唤醒下载队列失败：${safeError(error)}`); } }
    return { success: true, count: list.length, added: added.length };
  }

  const downloader = createFavoriteAutoDownloader({
    getController: () => ({
      favorites: async () => {
        try { return await account.favorites(); }
        catch (error) { return { success: false, error: safeError(error) }; }
      },
    }),
    fetchEpisodes: async seriesId => {
      try {
        const detail = await hongguo.fetchEpisodeList(String(seriesId), { deadline: Date.now() + 25000 });
        if (!detail || !Array.isArray(detail.episodes)) throw new Error('分集目录无效');
        return detail;
      } catch (error) {
        log(`[FavoriteAuto] 取分集失败 series=${seriesId}：${error?.message || error}`);
        throw error;
      }
    },
    enqueue,
    send: (channel, payload) => log(`[FavoriteAuto] ${channel} ${JSON.stringify({ ready: payload.ready, baselineCount: payload.baselineCount, totalAutoDownloaded: payload.totalAutoDownloaded, lastError: payload.lastError })}`),
    log,
    persistence,
    intervalMs,
  });

  return {
    check: options => downloader.check(options),
    start: () => downloader.start(),
    stop: () => downloader.stop(),
    reset: () => downloader.reset(),
    async redownload(seriesId) {
      const id = String(seriesId || '').trim();
      if (!/^\d{1,30}$/.test(id)) return { success: false, error: '剧号无效' };
      const marked = downloader.redownload(id);
      if (!marked.success) return marked;
      return downloader.check({ force: true, trigger: 'manual' });
    },
    snapshot: () => downloader.snapshot(),
    enqueue,
    isRunning: () => downloader.isRunning(),
    intervalMinutes: intervalMs / 60000,
  };
}

module.exports = { createServerFavoriteAuto, createAutoStateStore };
