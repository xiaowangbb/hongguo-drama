import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createFavoriteAutoDownloader, POLL_INTERVAL_MS } = require('../../native/favorite-auto-download.js');

/**
 * 自动下载机的核心语义：
 *   1. 首次「成功读到」才建基准，未登录/失败都不能建
 *   2. 建基准那一轮一部都不下
 *   3. 之后只下新增，且同一部不会因为多轮检测被重复下载
 *   4. 下载失败的不标记为已处理，下一轮会重试
 *   5. 只下未锁定的分集
 */

/** 造一个可控的测试装置 */
function harness({ rows = [], episodes = () => ({ episodes: [] }) } = {}) {
  const state = {
    rows,
    signedIn: true,
    failRead: false,
    episodeCalls: [],
    enqueues: [],
    events: [],
    episodeImpl: episodes,
  };
  const downloader = createFavoriteAutoDownloader({
    getController: () => ({
      favorites: async () => {
        if (state.failRead) throw new Error('接口炸了');
        if (!state.signedIn) return { success: true, signedIn: false, results: [] };
        return { success: true, signedIn: true, results: state.rows };
      },
    }),
    fetchEpisodes: async seriesId => {
      state.episodeCalls.push(seriesId);
      return state.episodeImpl(seriesId);
    },
    enqueue: async payload => {
      state.enqueues.push(payload);
      return payload.episodes.length;
    },
    // 与 main.js 的 sendToRenderer(channel, payload) 保持同一签名
    send: (channel, payload) => state.events.push({ channel, payload }),
  });
  return { downloader, state };
}

function row(id, title = `剧 ${id}`, collectedAt = 0) {
  return { series_id: id, series_title: title, total: 40, collectedAt };
}

function eps(count = 10, { lockedFrom = Infinity } = {}) {
  return {
    series_title: '',
    episodes: Array.from({ length: count }, (_, i) => ({
      vid: `v${i + 1}`, vid_index: i + 1,
      locked: i + 1 >= lockedFrom,
    })),
  };
}

test('首次成功读到只建基准，不下载任何一部', async () => {
  const { downloader, state } = harness({ rows: [row('1'), row('2'), row('3')] });
  const result = await downloader.check();

  assert.equal(result.success, true);
  assert.equal(result.baseline, true);
  assert.equal(result.baselineCount, 3);
  assert.equal(state.enqueues.length, 0, '建基准时不能入队');
  assert.equal(state.episodeCalls.length, 0, '建基准时不该去拉分集');
});

test('未登录时不建立基准，之后登录仍按首次处理', async () => {
  const { downloader, state } = harness({ rows: [row('1')] });
  state.signedIn = false;

  const first = await downloader.check();
  assert.equal(first.skipped, true);
  assert.equal(first.ready, false, '未登录不能建立基准');

  // 登录后第一次读到才算基准，且不下载
  state.signedIn = true;
  const second = await downloader.check();
  assert.equal(second.baseline, true);
  assert.equal(state.enqueues.length, 0);
});

test('接口失败不建立基准', async () => {
  const { downloader, state } = harness({ rows: [row('1')] });
  state.failRead = true;

  const result = await downloader.check();
  assert.equal(result.success, false);
  assert.equal(result.ready, false);
  assert.match(result.error, /接口炸了/);
});

test('空收藏夹也建立基准（0 部），之后出现的第一批算新增', async () => {
  const { downloader, state } = harness({ rows: [] });
  const first = await downloader.check();
  assert.equal(first.baseline, true);
  assert.equal(first.baselineCount, 0);

  // 用户随后收藏了一部
  state.rows = [row('100', '新剧')];
  state.episodeImpl = () => ({ series_title: '新剧', ...eps(5) });
  const second = await downloader.check();

  assert.equal(second.added.length, 1);
  assert.equal(second.added[0].seriesId, '100');
  assert.equal(second.added[0].count, 5);
  assert.equal(state.enqueues.length, 1);
});

test('只下载新增的剧，已存在的不会重复入队', async () => {
  const { downloader, state } = harness({ rows: [row('1')] });
  state.episodeImpl = id => ({ series_title: `剧 ${id}`, ...eps(3) });
  await downloader.check(); // 建基准

  // 新增 2 部
  state.rows = [row('1'), row('2'), row('3')];
  const round = await downloader.check();
  assert.deepEqual(round.added.map(a => a.seriesId), ['2', '3']);
  assert.equal(state.enqueues.length, 2);

  // 再检测一次：没有新增，不该再入队
  const again = await downloader.check();
  assert.equal(again.added.length, 0);
  assert.equal(state.enqueues.length, 2, '同一部不能重复下载');
});

test('只下载未锁定的分集', async () => {
  const { downloader, state } = harness({ rows: [] });
  await downloader.check(); // 空基准 → 建立

  state.rows = [row('9')];
  state.episodeImpl = () => ({ series_title: '部分锁定', ...eps(10, { lockedFrom: 8 }) });
  await downloader.check();

  assert.equal(state.enqueues.length, 1);
  const sent = state.enqueues[0].episodes;
  assert.equal(sent.length, 7, '10 集里后 3 集锁定，应只提交 7 集');
  assert.ok(sent.every(ep => ep.locked !== true));
});

test('分集全部锁定时不入队，且记为失败', async () => {
  const { downloader, state } = harness({ rows: [] });
  await downloader.check();

  state.rows = [row('10')];
  state.episodeImpl = () => ({ series_title: '全锁', ...eps(5, { lockedFrom: 1 }) });
  const result = await downloader.check();

  assert.equal(state.enqueues.length, 0);
  assert.equal(result.added.length, 0);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0].error, /没有可下载的分集/);
});

test('下载失败的不标记已处理，下一轮会重试', async () => {
  const { downloader, state } = harness({ rows: [] });
  await downloader.check();

  state.rows = [row('20', '会失败的剧')];
  // 第一轮拉分集抛错
  state.episodeImpl = () => { throw new Error('拉分集超时'); };
  const first = await downloader.check();
  assert.equal(first.added.length, 0);
  assert.equal(first.failed.length, 1);

  // 第二轮恢复正常，应该重新尝试并成功
  state.episodeImpl = () => ({ series_title: '会失败的剧', ...eps(4) });
  const second = await downloader.check();
  assert.equal(second.added.length, 1, '上一轮失败的应在本轮重试成功');
  assert.equal(state.enqueues.length, 1);
});

test('新增按收藏时间从早到晚处理', async () => {
  const { downloader, state } = harness({ rows: [] });
  await downloader.check();

  // 故意乱序给出
  state.rows = [
    row('c', 'C', 3000),
    row('a', 'A', 1000),
    row('b', 'B', 2000),
  ];
  state.episodeImpl = id => ({ series_title: id, ...eps(1) });
  await downloader.check();

  assert.deepEqual(state.enqueues.map(e => e.seriesId), ['a', 'b', 'c']);
});

test('连续失败过多会提前收工，不会把几百部挨个撞一遍', async () => {
  const { downloader, state } = harness({ rows: [] });
  await downloader.check();

  state.rows = Array.from({ length: 10 }, (_, i) => row(`bad${i}`));
  state.episodeImpl = () => { throw new Error('来源不可用'); };
  const result = await downloader.check();

  assert.ok(state.episodeCalls.length <= 4, `连续失败应早停，实际尝试了 ${state.episodeCalls.length} 次`);
  assert.ok(result.failed.length > 0);
});

test('轮询间隔是 10 分钟', () => {
  assert.equal(POLL_INTERVAL_MS, 10 * 60 * 1000);
});

test('重置后重新建立基准', async () => {
  const { downloader, state } = harness({ rows: [row('1')] });
  await downloader.check();
  assert.equal(downloader.snapshot().ready, true);

  downloader.reset();
  assert.equal(downloader.snapshot().ready, false);

  const again = await downloader.check();
  assert.equal(again.baseline, true);
  assert.equal(state.enqueues.length, 0, '重置后的第一次仍然只建基准');
});

test('状态快照会推送给渲染进程', async () => {
  const { downloader, state } = harness({ rows: [row('1')] });
  await downloader.check();
  assert.ok(state.events.length > 0, '应推送状态事件');
  const last = state.events[state.events.length - 1];
  assert.equal(last.channel, 'favorite-auto-download-status');
  assert.equal(last.payload.ready, true);
  assert.equal(last.payload.baselineCount, 1);
  assert.equal(last.payload.intervalMinutes, 10);
});

test('并发调用 check 会被挡住，不会重复入队', async () => {
  const { downloader, state } = harness({ rows: [] });
  await downloader.check();

  state.rows = [row('x')];
  // 让拉分集挂住，制造并发窗口
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  state.episodeImpl = () => { release(); return { series_title: 'X', ...eps(2) }; };

  const first = downloader.check();
  const second = await downloader.check(); // 此时 running=true

  assert.equal(second.success, false);
  assert.match(second.error, /正在检测中/);
  await first;
  assert.equal(state.enqueues.length, 1, '并发只应入队一次');
});

test('换账号后基准被清空，新账号的收藏不会被当成已处理', async () => {
  // 模拟：A 账号收藏了 1 部 → 建基准 → 退出（重置）→ B 账号收藏 2 部
  const { downloader, state } = harness({ rows: [row('a1')] });
  await downloader.check();
  assert.equal(downloader.snapshot().ready, true);

  // 退出账号时 main.js 会调 reset()
  downloader.reset();
  assert.equal(downloader.snapshot().ready, false);

  // B 账号的收藏全部算新增
  state.rows = [row('b1'), row('b2')];
  state.episodeImpl = id => ({ series_title: id, ...eps(2) });
  const result = await downloader.check();

  assert.equal(result.baseline, true, '换账号后应重新建立基准');
  assert.equal(state.enqueues.length, 0, '新账号首次读到的收藏仍只建基准，不下载');
});

test('收藏时间不变时不会重复下载', async () => {
  const { downloader, state } = harness({ rows: [row('1', '老剧', 1000)] });
  await downloader.check(); // 建基准

  const again = await downloader.check();
  assert.equal(again.added.length, 0);
  assert.equal(state.enqueues.length, 0, '时间没变就不该当成新增');
});

test('移出收藏夹再重新收藏（收藏时间变新）会重新下载', async () => {
  const { downloader, state } = harness({ rows: [row('1', '老剧', 1000)] });
  state.episodeImpl = id => ({ series_title: `剧 ${id}`, ...eps(3) });
  await downloader.check(); // 建基准
  assert.equal(state.enqueues.length, 0);

  // 用户在手机上移出收藏夹，过几秒再收藏回来：剧号不变，收藏时间变新。
  state.rows = [row('1', '老剧', 60000)];
  const result = await downloader.check();

  assert.equal(result.added.length, 1);
  assert.equal(result.added[0].seriesId, '1');
  assert.equal(result.added[0].count, 3);
  assert.equal(state.enqueues.length, 1);
});

test('重新收藏成功后记录新时间，下一轮不再重复', async () => {
  const { downloader, state } = harness({ rows: [row('7', '老剧', 1000)] });
  state.episodeImpl = id => ({ series_title: `剧 ${id}`, ...eps(2) });
  await downloader.check();

  state.rows = [row('7', '老剧', 60000)];
  const first = await downloader.check();
  assert.equal(first.added.length, 1);

  const second = await downloader.check();
  assert.equal(second.added.length, 0, '同一收藏时间只应下载一次');
  assert.equal(state.enqueues.length, 1);
});

test('重新收藏后下载失败，下一轮会继续重试', async () => {
  const { downloader, state } = harness({ rows: [row('8', '老剧', 1000)] });
  await downloader.check();

  state.rows = [row('8', '老剧', 60000)];
  state.episodeImpl = () => { throw new Error('拉分集超时'); };
  const failed = await downloader.check();
  assert.equal(failed.added.length, 0);
  assert.equal(failed.failed.length, 1);

  state.episodeImpl = id => ({ series_title: `剧 ${id}`, ...eps(2) });
  const retried = await downloader.check();
  assert.equal(retried.added.length, 1, '失败不能吃掉重新收藏的判定');
  assert.equal(state.enqueues.length, 1);
});

test('手动标记重新下载后会立刻重新入队', async () => {
  const { downloader, state } = harness({ rows: [row('9', '老剧', 1000)] });
  state.episodeImpl = id => ({ series_title: `剧 ${id}`, ...eps(2) });
  await downloader.check();
  assert.equal(state.enqueues.length, 0);

  const marked = downloader.redownload('9');
  assert.equal(marked.success, true);

  const result = await downloader.check();
  assert.equal(result.added.length, 1);
  assert.equal(result.added[0].seriesId, '9');
  assert.equal(state.enqueues.length, 1);
});

test('未建立基准时手动标记重新下载会报错', async () => {
  const { downloader } = harness({ rows: [row('1', '老剧', 1000)] });
  const result = downloader.redownload('1');

  assert.equal(result.success, false);
  assert.match(result.error, /尚未启动/);
});

test('剧号无效时手动标记重新下载会报错', async () => {
  const { downloader } = harness({ rows: [] });
  await downloader.check(); // 建立空基准

  const result = downloader.redownload('not-a-id');
  assert.equal(result.success, false);
  assert.match(result.error, /剧号无效/);
});

test('少量重新收藏仍正常下载，安全阀只挡批量时间变化', async () => {
  const { downloader, state } = harness({
    rows: [row('1', 'A', 1000), row('2', 'B', 1000), row('3', 'C', 1000)],
  });
  state.episodeImpl = id => ({ series_title: id, ...eps(1) });
  await downloader.check();

  // 3 部重新收藏，远低于安全阀阈值
  state.rows = [row('1', 'A', 60000), row('2', 'B', 60000), row('3', 'C', 60000)];
  const result = await downloader.check();

  assert.equal(result.added.length, 3);
  assert.equal(state.enqueues.length, 3);
});

test('收藏时间批量变新时按接口抖动处理：只更新记录、不下载', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(String(i), `剧 ${i}`, 1000));
  const { downloader, state } = harness({ rows });
  await downloader.check(); // 30 部基准

  // 一次性全部变新，超过安全阀阈值
  state.rows = rows.map((item, i) => row(String(i), item.series_title, 60000 + i));
  const burst = await downloader.check();

  assert.equal(burst.success, true);
  assert.equal(burst.skipped, true);
  assert.equal(burst.reason, 'timestamp-burst');
  assert.equal(burst.added.length, 0);
  assert.equal(state.enqueues.length, 0, '批量时间变化不能触发整库重下');

  // 抖动处理后记录已更新，下一轮不该再判为新增
  const again = await downloader.check();
  assert.equal(again.added.length, 0);
});

test('状态持久化：重启后基准与已处理记录仍在，新收藏照常触发', async () => {
  const state = {
    rows: [row('1', '老剧一', 1000), row('2', '老剧二', 2000)],
    saved: null,
    enqueues: [],
  };
  const make = () => createFavoriteAutoDownloader({
    getController: () => ({ favorites: async () => ({ success: true, signedIn: true, results: state.rows }) }),
    fetchEpisodes: async seriesId => ({ series_title: `剧 ${seriesId}`, ...eps(2) }),
    enqueue: async payload => { state.enqueues.push(payload); return payload.episodes.length; },
    send: () => {},
    persistence: { load: () => state.saved, save: next => { state.saved = JSON.parse(JSON.stringify(next)); } },
  });

  const first = make();
  await first.check();
  assert.equal(state.saved.version, 1);
  assert.deepEqual(state.saved.baseline.sort(), ['1', '2']);
  assert.equal(state.saved.handled.length, 2);
  assert.equal(state.saved.persistent, undefined);
  assert.equal(first.snapshot().persistent, true);

  // 模拟容器重启：新实例从磁盘状态恢复
  const restarted = make();
  assert.equal(restarted.snapshot().ready, true);
  assert.equal(restarted.snapshot().baselineCount, 2);
  const same = await restarted.check();
  assert.equal(same.added.length, 0);
  assert.equal(state.enqueues.length, 0, '重启后已处理的收藏不能被再次下载');

  // 停机期间新加入收藏也能被发现
  state.rows = [...state.rows, row('3', '新剧', 3000)];
  const next = await restarted.check();
  assert.deepEqual(next.added.map(item => item.seriesId), ['3']);
  assert.equal(state.enqueues.length, 1);
});

test('持久化：redownload 与 reset 都会同步写回存储', async () => {
  const state = { rows: [row('1', '老剧', 1000)], saved: null, enqueues: [] };
  const make = () => createFavoriteAutoDownloader({
    getController: () => ({ favorites: async () => ({ success: true, signedIn: true, results: state.rows }) }),
    fetchEpisodes: async seriesId => ({ series_title: `剧 ${seriesId}`, ...eps(1) }),
    enqueue: async payload => { state.enqueues.push(payload); return payload.episodes.length; },
    send: () => {},
    persistence: { load: () => state.saved, save: next => { state.saved = JSON.parse(JSON.stringify(next)); } },
  });

  const first = make();
  await first.check();
  assert.equal(first.redownload('1').success, true);
  assert.deepEqual(state.saved.handled, [], 'redownload 后已处理记录应立即持久化删除');

  const restarted = make();
  const result = await restarted.check();
  assert.deepEqual(result.added.map(item => item.seriesId), ['1']);
  assert.equal(state.enqueues.length, 1);

  restarted.reset();
  assert.equal(state.saved.baseline, null);
  assert.deepEqual(state.saved.handled, []);
  const afterReset = make();
  assert.equal(afterReset.snapshot().ready, false, 'reset 后重启应重新建立基准');
});

test('持久化状态损坏或保存失败不影响检测', async () => {
  const downloader = createFavoriteAutoDownloader({
    getController: () => ({ favorites: async () => ({ success: true, signedIn: true, results: [row('1')] }) }),
    fetchEpisodes: async () => ({ series_title: '剧', ...eps(1) }),
    enqueue: async payload => payload.episodes.length,
    send: () => {},
    persistence: { load: () => ({ version: 99, baseline: ['bad'] }), save: () => { throw new Error('disk full'); } },
    log: () => {},
  });
  assert.equal(downloader.snapshot().ready, false, '版本不匹配的旧状态应忽略');
  const result = await downloader.check();
  assert.equal(result.success, true);
  assert.equal(result.baseline, true);
  assert.equal(result.baselineCount, 1);
});

test('start/stop 后快照的 polling 如实反映定时器状态', () => {
  const { downloader, state } = harness({ rows: [row('1')] });
  assert.equal(downloader.snapshot().polling, false);
  downloader.start();
  assert.equal(downloader.snapshot().polling, true);
  assert.equal(state.events[state.events.length - 1].payload.polling, true);
  downloader.stop();
  assert.equal(downloader.snapshot().polling, false);
  assert.equal(state.events[state.events.length - 1].payload.polling, false);
});

test('停止监听会让进行中的检测不再继续入队剩余剧集', async () => {
  const { downloader, state } = harness({ rows: [row('1')] });
  await downloader.check(); // 建基准

  state.rows = [row('2', '要停的剧', 2000), row('3', '后面的剧', 3000)];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let started;
  const startedGate = new Promise(resolve => { started = resolve; });
  state.episodeImpl = () => { started(); return gate.then(() => ({ series_title: '要停的剧', ...eps(2) })); };

  const running = downloader.check();
  await startedGate;
  downloader.stop();
  release();
  const result = await running;

  assert.equal(result.success, true);
  assert.equal(result.stopped, true);
  assert.equal(result.added.length, 0, '关掉开关后不能再入队');
  assert.equal(state.enqueues.length, 0);
});
