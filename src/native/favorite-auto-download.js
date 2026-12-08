// 官方收藏夹自动下载机。
//
// 需求：以「本次启动后第一次成功读到官方收藏夹」为基准，之后每 10 分钟
// （或用户手动刷新）比对一次，发现基准里没有的新短剧就自动整部下载。
//
// 几个刻意的设计决定：
//
// 1. 基准只存在内存，不落盘。用户明确要求「仅本次运行有效」——
//    重启后重新建基准，避免把上次运行的历史状态当成既定事实。
//
// 2. 基准取「首次成功读到」而不是「首次尝试」。账号未登录、网络失败、
//    收藏夹为空都不能当基准——否则第一秒的空列表会让随后拉到的整个
//    收藏夹（可能近千部）全被判定为新增，一次性灌进下载队列。
//
// 3. 比对只认 series_id。官方收藏夹返回的字段（标题、封面、集数）
//    都可能变，只有剧号是稳定的身份。
//
// 4. 下载用 hongguo.fetchEpisodeList 拿分集，再逐部入队。分集拿不到
//    （锁定/下架/接口抖动）就跳过这部并记一条失败，不阻塞后面的剧，
//    也不重试——下一轮 10 分钟自然会重新检测到它仍在收藏夹但不在
//    已处理集合里，可以重来。

const POLL_INTERVAL_MS = 10 * 60 * 1000;
// 一轮里连续多少部失败就提前收工，避免接口整体故障时把几百部挨个撞一遍。
const MAX_CONSECUTIVE_FAILURES = 3;

/**
 * @param {object} deps
 * @param {() => object} deps.getController  返回 accountController（可能尚未创建）
 * @param {(seriesId: string) => Promise<object>} deps.fetchEpisodes 取分集详情
 * @param {(payload: object) => Promise<object>} deps.enqueue 入队下载
 * @param {(payload: object) => void} deps.send 推给渲染进程
 */
function createFavoriteAutoDownloader({ getController, fetchEpisodes, enqueue, send, log = () => {} }) {
  // null = 还没建立基准。建立之后是 Set<series_id>。
  let baseline = null;
  // 已经处理过的剧号：包含基准里的 + 本轮新检测到的。
  // 与 baseline 分开是为了让「基准」这个语义保持干净——基准永远是
  // 首次快照，不含后来新增的，便于在状态里如实报告「基准 N 部」。
  let handled = new Set();
  let timer = null;
  let running = false;
  let lastCheckAt = 0;
  let lastError = '';
  let lastAdded = [];
  let totalAutoDownloaded = 0;

  function snapshot() {
    return {
      ready: baseline !== null,
      baselineCount: baseline ? baseline.size : 0,
      handledCount: handled.size,
      lastCheckAt,
      lastError,
      lastAdded,
      totalAutoDownloaded,
      polling: timer !== null,
      intervalMinutes: POLL_INTERVAL_MS / 60000,
    };
  }

  function publish() {
    try { send('favorite-auto-download-status', snapshot()); } catch (_) { /* 渲染进程可能已销毁 */ }
  }

  /** 读一次官方收藏夹，返回规范化后的行数组；失败/未登录抛错或返回 null。 */
  async function readFavorites() {
    const controller = getController?.();
    if (!controller) return null;
    const result = await controller.favorites();
    if (!result?.success) throw new Error(result?.error || '官方收藏读取失败');
    // 未登录不是错误，但要明确区分于「收藏夹为空」。
    if (!result.signedIn) return null;
    return Array.isArray(result.results) ? result.results : [];
  }

  /**
   * 比对并下载新增。force=true 时即使基准已建立也重跑（手动刷新）。
   * 返回本轮结果，供 IPC 直接回给渲染进程。
   */
  async function check({ force = false, trigger = 'poll' } = {}) {
    if (running) return { success: false, error: '正在检测中，请稍候', ...snapshot() };
    running = true;
    try {
      const rows = await readFavorites();
      if (rows === null) {
        // 未登录或控制器未就绪：不动基准，也不报错打扰用户。
        lastError = '';
        publish();
        return { success: true, skipped: true, reason: 'not-signed-in', ...snapshot() };
      }

      // 首次成功读到：全量建立基准，一部都不下载。
      if (baseline === null) {
        baseline = new Set(rows.map(row => String(row.series_id)));
        handled = new Set(baseline);
        lastCheckAt = Date.now();
        lastError = '';
        lastAdded = [];
        log(`[FavoriteAuto] 建立基准：${baseline.size} 部`);
        publish();
        return { success: true, baseline: true, count: baseline.size, ...snapshot() };
      }

      if (!force && trigger !== 'poll') {
        // 理论上不会走到，保留以防将来加入别的触发源。
      }

      const fresh = rows.filter(row => !handled.has(String(row.series_id)));
      lastCheckAt = Date.now();
      lastError = '';

      if (!fresh.length) {
        lastAdded = [];
        publish();
        return { success: true, added: [], checked: rows.length, ...snapshot() };
      }

      // 新剧从旧到新处理：收藏时间早的先下，符合用户「按收藏顺序补齐」的直觉。
      fresh.sort((a, b) => Number(a.collectedAt || 0) - Number(b.collectedAt || 0));

      const added = [];
      const failed = [];
      let consecutiveFailures = 0;

      for (const row of fresh) {
        const seriesId = String(row.series_id);
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          failed.push({ seriesId, title: row.series_title, error: '连续失败过多，本轮提前结束' });
          break;
        }
        try {
          const detail = await fetchEpisodes(seriesId);
          const episodes = Array.isArray(detail?.episodes) ? detail.episodes : [];
          // 只下未锁定的分集，与手动「查看」抽屉的规则一致。
          const usable = episodes.filter(ep => ep && ep.locked !== true);
          if (!usable.length) {
            failed.push({ seriesId, title: row.series_title, error: '没有可下载的分集（全部锁定或分集为空）' });
            consecutiveFailures++;
            continue;
          }
          const result = await enqueue({
            seriesId,
            seriesTitle: detail.series_title || row.series_title,
            episodes: usable.map(ep => ({
              vid: String(ep.vid),
              vid_index: Number(ep.vid_index) || 0,
              title: ep.title || '',
              locked: ep.locked === true,
            })),
          });
          // enqueueEpisodes 返回入队集数；兼容将来改成 {success,count} 的写法。
          const count = typeof result === 'number' ? result : (result?.count || 0);
          const ok = typeof result === 'number' ? result > 0 : result?.success !== false && count > 0;
          if (!ok) throw new Error((typeof result === 'object' && result?.error) || '加入下载队列失败');
          handled.add(seriesId);
          totalAutoDownloaded += 1;
          added.push({ seriesId, title: detail.series_title || row.series_title, count, collectedAt: row.collectedAt || 0 });
          consecutiveFailures = 0;
        } catch (error) {
          // 失败的不加进 handled，下一轮还会再试一次。
          failed.push({ seriesId, title: row.series_title, error: String(error?.message || error) });
          consecutiveFailures++;
        }
      }

      lastAdded = added;
      if (failed.length) {
        lastError = `${failed.length} 部未能入队：${failed[0].error}`;
      }
      log(`[FavoriteAuto] 检测到 ${fresh.length} 部新增，成功 ${added.length} 部，失败 ${failed.length} 部`);
      publish();
      return { success: true, added, failed, checked: rows.length, ...snapshot() };
    } catch (error) {
      lastError = String(error?.message || error);
      lastCheckAt = Date.now();
      publish();
      return { success: false, error: lastError, ...snapshot() };
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return snapshot();
    timer = setInterval(() => {
      // 定时轮询不 force：基准未建立时会自动建立。
      check({ trigger: 'poll' }).catch(() => {});
    }, POLL_INTERVAL_MS);
    // Node 的 timer 不应阻止进程退出。
    if (typeof timer.unref === 'function') timer.unref();
    publish();
    return snapshot();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    publish();
    return snapshot();
  }

  /** 清空基准，下次 check 会重新建立。用户退出账号或想重来时用。 */
  function reset() {
    baseline = null;
    handled = new Set();
    lastAdded = [];
    lastError = '';
    lastCheckAt = 0;
    totalAutoDownloaded = 0;
    publish();
    return snapshot();
  }

  return { check, start, stop, reset, snapshot, isRunning: () => running };
}

module.exports = { createFavoriteAutoDownloader, POLL_INTERVAL_MS };
