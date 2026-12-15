// 官方收藏夹自动下载机。
//
// 需求：以「本次启动后第一次成功读到官方收藏夹」为基准，之后每 10 分钟
// （或用户手动刷新）比对一次，发现基准里没有的新短剧就自动整部下载。
//
// 几个刻意的设计决定：
//
// 1. 基准默认只存在内存，不落盘。桌面端用户明确要求「仅本次运行有效」——
//    重启后重新建基准，避免把上次运行的历史状态当成既定事实。
//    常驻服务端需要跨重启保留基准，所以额外提供可选的 persistence 钩子；
//    不传时行为与桌面端完全一致（纯内存）。
//
// 2. 基准取「首次成功读到」而不是「首次尝试」。账号未登录、网络失败、
//    收藏夹为空都不能当基准——否则第一秒的空列表会让随后拉到的整个
//    收藏夹（可能近千部）全被判定为新增，一次性灌进下载队列。
//
// 3. 比对以 series_id 为主，再加一条「收藏时间变新」。
//    官方收藏夹返回的标题、封面、集数都可能变，只有剧号是稳定的身份；
//    但同一部剧「移出收藏夹、过一会儿再重新收藏」时剧号不变，只有
//    collect_time 会刷新。所以额外记住「每部剧处理到哪一刻的收藏时间」，
//    时间比记录更新就视为用户主动重新加入，再下一次。
//
// 4. 下载用 hongguo.fetchEpisodeList 拿分集，再逐部入队。分集拿不到
//    （锁定/下架/接口抖动）就跳过这部并记一条失败，不阻塞后面的剧，
//    也不重试——下一轮 10 分钟自然会重新检测到它仍在收藏夹但不在
//    已处理集合里，可以重来。

const POLL_INTERVAL_MS = 10 * 60 * 1000;
// 一轮里连续多少部失败就提前收工，避免接口整体故障时把几百部挨个撞一遍。
const MAX_CONSECUTIVE_FAILURES = 3;
// 一轮里「收藏时间变新」的剧超过这个数，按官方接口时间戳口径变化处理：
// 只更新已处理记录、不下载，避免整库被重复下一遍。
// 正常用户手动移出再收藏是零星的几部，不会触发。
const MAX_READDED_PER_ROUND = 20;

/**
 * @param {object} deps
 * @param {() => object} deps.getController  返回 accountController（可能尚未创建）
 * @param {(seriesId: string) => Promise<object>} deps.fetchEpisodes 取分集详情
 * @param {(payload: object) => Promise<object>} deps.enqueue 入队下载
 * @param {(payload: object) => void} deps.send 推给渲染进程
 * @param {{ load?: () => object | null, save?: (state: object) => void }} [deps.persistence]
 *        可选状态持久化（服务端常驻进程用）；不传则基准仅存内存
 */
function createFavoriteAutoDownloader({ getController, fetchEpisodes, enqueue, send, log = () => {}, persistence = null, intervalMs = POLL_INTERVAL_MS }) {
  const pollIntervalMs = Number(intervalMs) > 0 ? Number(intervalMs) : POLL_INTERVAL_MS;
  // null = 还没建立基准。建立之后是 Set<series_id>。
  let baseline = null;
  // 已处理的剧号 → 处理到那一刻的收藏时间（collectedAt，毫秒）。
  // 用 Map 而不是 Set，是为了识别「移出收藏夹再重新收藏」：
  // 同一部剧的 series_id 不变，但重新收藏会让官方返回新的收藏时间，
  // 比记录的时间更新就说明是用户主动重新加入，应该再下一次。
  // 成功入队后才更新记录；失败保留旧值，下一轮仍会重试。
  // 与 baseline 分开是为了让「基准」这个语义保持干净——基准永远是
  // 首次快照，不含后来新增的，便于在状态里如实报告「基准 N 部」。
  let handled = new Map();
  let timer = null;
  let running = false;
  let lastCheckAt = 0;
  let lastError = '';
  let lastAdded = [];
  let totalAutoDownloaded = 0;
  // 每次 stop()/reset() 递增：让正在飞行的 check 在下一部剧前收手，
  // 避免「刚关开关，后台还在继续入队」。
  let runGeneration = 0;

  /** 读取上次持久化的状态；损坏或版本不符时忽略并记录日志，不阻止启动。 */
  function restorePersisted() {
    if (!persistence || typeof persistence.load !== 'function') return;
    let state;
    try { state = persistence.load(); }
    catch (error) { log(`[FavoriteAuto] 读取持久化状态失败：${String(error?.message || error)}`); return; }
    if (!state || typeof state !== 'object' || state.version !== 1) return;
    const ids = Array.isArray(state.baseline)
      ? state.baseline.map(String).filter(id => /^\d{1,30}$/.test(id))
      : null;
    baseline = ids ? new Set(ids) : null;
    const pairs = Array.isArray(state.handled) ? state.handled : [];
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const id = String(pair[0]);
      if (!/^\d{1,30}$/.test(id)) continue;
      handled.set(id, Number(pair[1]) || 0);
    }
    lastCheckAt = Number(state.lastCheckAt) || 0;
    lastAdded = Array.isArray(state.lastAdded) ? state.lastAdded.slice(0, 50) : [];
    totalAutoDownloaded = Number(state.totalAutoDownloaded) || 0;
    lastError = typeof state.lastError === 'string' ? state.lastError.slice(0, 300) : '';
  }

  /** 把当前状态写回持久化层；失败只记日志，不影响本轮检测。 */
  function persist() {
    if (!persistence || typeof persistence.save !== 'function') return;
    try {
      persistence.save({
        version: 1,
        baseline: baseline ? [...baseline] : null,
        handled: [...handled.entries()],
        lastCheckAt,
        lastAdded,
        totalAutoDownloaded,
        lastError,
      });
    } catch (error) {
      log(`[FavoriteAuto] 保存持久化状态失败：${String(error?.message || error)}`);
    }
  }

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
      intervalMinutes: pollIntervalMs / 60000,
      persistent: Boolean(persistence && typeof persistence.save === 'function'),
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
    const generation = runGeneration;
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
        handled = new Map(rows.map(row => [String(row.series_id), Number(row.collectedAt) || 0]));
        lastCheckAt = Date.now();
        lastError = '';
        lastAdded = [];
        log(`[FavoriteAuto] 建立基准：${baseline.size} 部`);
        persist();
        publish();
        return { success: true, baseline: true, count: baseline.size, ...snapshot() };
      }

      if (!force && trigger !== 'poll') {
        // 理论上不会走到，保留以防将来加入别的触发源。
      }

      // 新增 = 没处理过的；或者处理过，但收藏时间比上次记录更新
      // （用户把这部剧移出收藏夹、过一会儿又重新收藏了）。
      const fresh = rows.filter(row => {
        const id = String(row.series_id);
        if (!handled.has(id)) return true;
        return (Number(row.collectedAt) || 0) > (handled.get(id) || 0);
      });

      // 安全阀：一轮里大量剧的收藏时间同时变新，多半是官方接口改了时间戳
      // 口径或做了批量刷新，而不是用户逐个重新收藏。此时只更新记录、不下载，
      // 否则会把整库（可能近千部）重复下一遍。
      const reAdded = fresh.filter(row => handled.has(String(row.series_id)));
      if (reAdded.length > MAX_READDED_PER_ROUND) {
        for (const row of reAdded) handled.set(String(row.series_id), Number(row.collectedAt) || 0);
        lastCheckAt = Date.now();
        lastError = '收藏时间批量变化，已跳过本轮';
        log(`[FavoriteAuto] 收藏时间批量变化 ${reAdded.length} 部，按接口抖动处理，本轮不下载`);
        persist();
        publish();
        return { success: true, added: [], skipped: true, reason: 'timestamp-burst', ...snapshot() };
      }

      lastCheckAt = Date.now();
      lastError = '';

      if (!fresh.length) {
        lastAdded = [];
        persist();
        publish();
        return { success: true, added: [], checked: rows.length, ...snapshot() };
      }

      // 新剧从旧到新处理：收藏时间早的先下，符合用户「按收藏顺序补齐」的直觉。
      fresh.sort((a, b) => Number(a.collectedAt || 0) - Number(b.collectedAt || 0));

      const added = [];
      const failed = [];
      let consecutiveFailures = 0;
      let stopped = false;

      for (const row of fresh) {
        const seriesId = String(row.series_id);
        if (generation !== runGeneration) { stopped = true; break; }
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          failed.push({ seriesId, title: row.series_title, error: '连续失败过多，本轮提前结束' });
          break;
        }
        try {
          const detail = await fetchEpisodes(seriesId);
          // 拉分集期间用户关掉了开关：不再把这部剧塞进队列。
          if (generation !== runGeneration) { stopped = true; break; }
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
            cover: detail.cover || row.cover || '',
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
          // 记下「处理到这一刻的收藏时间」：下一轮时间没再变新就不会重复下载。
          handled.set(seriesId, Number(row.collectedAt) || 0);
          totalAutoDownloaded += 1;
          added.push({ seriesId, title: detail.series_title || row.series_title, count, collectedAt: row.collectedAt || 0 });
          consecutiveFailures = 0;
        } catch (error) {
          // 失败的不更新记录，下一轮还会再试一次。
          failed.push({ seriesId, title: row.series_title, error: String(error?.message || error) });
          consecutiveFailures++;
        }
      }

      lastAdded = added;
      if (failed.length) {
        lastError = `${failed.length} 部未能入队：${failed[0].error}`;
      }
      if (stopped) log(`[FavoriteAuto] 监听已停止，本轮提前结束：已入队 ${added.length} 部`);
      log(`[FavoriteAuto] 检测到 ${fresh.length} 部新增，成功 ${added.length} 部，失败 ${failed.length} 部`);
      persist();
      publish();
      return { success: true, added, failed, checked: rows.length, stopped, ...snapshot() };
    } catch (error) {
      lastError = String(error?.message || error);
      lastCheckAt = Date.now();
      persist();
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
    }, pollIntervalMs);
    // Node 的 timer 不应阻止进程退出。
    if (typeof timer.unref === 'function') timer.unref();
    publish();
    return snapshot();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    // 即使没有定时器，也要让正在飞行的手动检测在下一部剧前停手。
    runGeneration++;
    publish();
    return snapshot();
  }

  /** 清空基准，下次 check 会重新建立。用户退出账号或想重来时用。 */
  function reset() {
    runGeneration++;
    baseline = null;
    handled = new Map();
    lastAdded = [];
    lastError = '';
    lastCheckAt = 0;
    totalAutoDownloaded = 0;
    persist();
    publish();
    return snapshot();
  }

  /**
   * 手动把一部剧标记为「重新下载」：删掉它的已处理记录，下一次 check
   * 就会当成新增重新入队。用于官方不刷新收藏时间，或不想真的去手机上
   * 移出再收藏的情况。
   */
  function redownload(seriesId) {
    const id = String(seriesId || '').trim();
    if (!/^\d{1,30}$/.test(id)) return { success: false, error: '剧号无效', ...snapshot() };
    if (baseline === null) return { success: false, error: '收藏夹自动下载机尚未启动，请先启动监听', ...snapshot() };
    handled.delete(id);
    persist();
    return { success: true, ...snapshot() };
  }

  restorePersisted();

  return { check, start, stop, reset, redownload, snapshot, isRunning: () => running };
}

module.exports = { createFavoriteAutoDownloader, POLL_INTERVAL_MS };
