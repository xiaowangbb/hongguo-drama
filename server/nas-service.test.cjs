// NAS 常驻服务定制功能测试：桌面命名、账号会话加密、自动下载持久化、
// 并发调度、账号接口与 Web 管理页。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { createApp } = require('./index.cjs');
const { Storage } = require('./storage.cjs');
const { createTokenSafeStorage } = require('./account-store.cjs');
const naming = require('./naming.cjs');
const { createServerFavoriteAuto } = require('./favorite-auto.cjs');

const TOKEN = 'test-only-'.repeat(6);
const detail = { series_id: '123', series_title: '安全/剧名', cover: '', total: 2, episodes: [{ vid: '456', vid_index: 1, title: '第一集' }, { vid: '789', vid_index: 2, title: '第二集' }] };

function tempDir(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

function client(app) {
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return async (route, payload) => {
    const response = await fetch(base + route, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
}

async function start(t, options = {}) {
  const root = options.root || tempDir('hongguo-nas-');
  const app = createApp({
    token: TOKEN, dataRoot: path.join(root, 'data'), downloadRoot: path.join(root, 'downloads'), autoStart: false,
    concurrency: Number(process.env.DOWNLOAD_CONCURRENCY || 2),
    media: { series: async () => detail, download: async (task, store) => { fs.writeFileSync(store.output(task), 'fixture-video'); } },
    ...options,
  });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  t.after(async () => { await app.close(); if (!options.keep) fs.rmSync(root, { recursive: true, force: true }); });
  return { app, root, api: client(app) };
}

function fakeAccount({ rows = [], signedIn = true } = {}) {
  const state = { rows, signedIn, logouts: 0, polls: 0 };
  const service = {
    state,
    async status() { return { success: true, signedIn: state.signedIn, account: state.signedIn ? { id: '1000', nickname: '测试用户' } : null }; },
    async favorites() { return { success: true, signedIn: state.signedIn, account: state.signedIn ? { id: '1000', nickname: '测试用户' } : null, results: state.signedIn ? state.rows : [] }; },
    async history() { return { success: true, signedIn: state.signedIn, account: null, results: [] }; },
    async startLogin() { return { success: true, loginId: 'login-1', image: 'data:image/png;base64,AAAA', expiresIn: 120 }; },
    async pollLogin(loginId) {
      state.polls++;
      if (loginId !== 'login-1') throw new Error('扫码会话已失效');
      return { success: true, status: 'pending' };
    },
    async cancelLogin() { return { success: true }; },
    async logout() { state.logouts++; state.signedIn = false; return { success: true, signedIn: false, account: null }; },
  };
  return service;
}

test('桌面命名：目录、分集文件名与合并名与桌面端规则一致', () => {
  const root = tempDir('hongguo-naming-');
  try {
    assert.equal(naming.sanitizeFolderName('安全/剧名:*?'), '安全剧名');
    const episode = { vid_index: 3, title: '第3集' };
    assert.equal(naming.episodeFilename({ seriesTitle: '安全/剧名', episode }), '003 第3集.mp4');
    assert.equal(naming.episodeFilename({ nameFormat: '剧名 集数', seriesTitle: '安全/剧名', episode }), '安全剧名 003.mp4');
    assert.equal(naming.episodeFilename({ nameFormat: '剧名', seriesTitle: '安全/剧名', episode }), '安全剧名_第003集.mp4');
    assert.equal(naming.episodeFilename({ nameFormat: '剧名 集数 标题', seriesTitle: '剧', episode }), '剧 003 第3集.mp4');

    const store = new Storage(path.join(root, 'data'), path.join(root, 'downloads'));
    const task = { id: crypto.randomUUID(), type: 'download', seriesId: '7709737637719837721', seriesTitle: '红果剧', vid: '456', episodeIndex: 3, episodeTitle: '第3集', quality: 'auto' };
    const file = store.artifactPath(task);
    assert.equal(path.basename(path.dirname(file)), `红果剧-${crypto.createHash('sha256').update(task.seriesId).digest('hex').slice(0, 12)}`);
    assert.equal(path.basename(path.dirname(path.dirname(file))), '红果短剧');
    assert.equal(path.basename(file), '003 第3集.mp4');
    assert.equal(store.uniqueMergeName(task.seriesId, task.seriesTitle), '红果剧_合集.mp4');

    const custom = new Storage(path.join(root, 'data2'), path.join(root, 'downloads2'), { nameFormat: '剧名 集数' });
    assert.equal(path.basename(custom.artifactPath(task)), '红果剧 003.mp4');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('剧集资料写入与桌面端 tvshow.nfo 结构一致（不依赖网络）', async () => {
  const root = tempDir('hongguo-meta-');
  try {
    const store = new Storage(path.join(root, 'data'), path.join(root, 'downloads'));
    const seriesId = 'module:demo:abc123';
    await naming.ensureSeriesMetadata(store, { seriesId, seriesTitle: '测试剧', cover: '' }, { log: () => {} });
    const directory = store.directory({ seriesId, seriesTitle: '测试剧' });
    const nfo = fs.readFileSync(path.join(directory, 'tvshow.nfo'), 'utf8');
    assert.match(nfo, /<title>测试剧<\/title>/);
    assert.match(nfo, /<uniqueid type="hongguo" default="true">module:demo:abc123<\/uniqueid>/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('账号会话加密：可逆、换令牌或篡改密文都无法解密', () => {
  const storage = createTokenSafeStorage(TOKEN);
  assert.equal(storage.isEncryptionAvailable(), true);
  assert.notEqual(storage.getSelectedStorageBackend(), 'basic_text');
  const plain = JSON.stringify({ cookie: 'sessionid=secret-cookie-value', profile: { id: '1', nickname: '测试' } });
  const cipher = storage.encryptString(plain);
  assert.equal(cipher.includes(Buffer.from('secret-cookie-value')), false);
  assert.equal(storage.decryptString(cipher), plain);
  assert.throws(() => createTokenSafeStorage('another-token-'.repeat(4)).decryptString(cipher), /无法解密|格式无效/);
  const tampered = Buffer.from(cipher);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => storage.decryptString(tampered), /无法解密|格式无效/);
  assert.throws(() => storage.decryptString(Buffer.from('not-a-session')), /格式无效/);
});

test('收藏夹自动下载：状态落盘、入队桌面命名、重启后不重复下载', async t => {
  const root = tempDir('hongguo-auto-');
  const account = fakeAccount({ rows: [{ series_id: '1', series_title: '老剧一', cover: '', collectedAt: 1000 }, { series_id: '2', series_title: '老剧二', cover: '', collectedAt: 2000 }] });
  const hongguo = {
    fetchEpisodeList: async seriesId => {
      if (String(seriesId) === '3') {
        return { series_id: seriesId, series_title: '新剧', cover: '', episodes: [
          { vid: '3001', vid_index: 1, title: '第1集', locked: false },
          { vid: '3002', vid_index: 2, title: '第2集', locked: false },
          { vid: '3003', vid_index: 3, title: '第3集', locked: true },
        ] };
      }
      return { series_id: seriesId, series_title: `老剧${seriesId}`, cover: '', episodes: [{ vid: `${seriesId}01`, vid_index: 1, title: '第1集', locked: false }] };
    },
  };
  const first = await start(t, { root, keep: true, favoriteAuto: true, accountService: account, hongguo, metadata: false });

  assert.equal((await first.api('/api/auto/status')).body.enabled, true);
  const baseline = await first.api('/api/auto/check', { force: true });
  assert.equal(baseline.body.baseline, true);
  assert.equal(baseline.body.baselineCount, 2);
  assert.equal((await first.api('/api/tasks')).body.tasks.length, 0, '建立基准不下载');

  const stateFile = path.join(root, 'data', 'favorite-auto-state.json');
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(persisted.version, 1);
  assert.deepEqual(persisted.baseline.sort(), ['1', '2']);
  assert.equal(persisted.handled.length, 2);

  // 新收藏一部：只下未锁定的 2 集，文件按桌面命名落到红果短剧子目录
  account.state.rows = [...account.state.rows, { series_id: '3', series_title: '新剧', cover: '', collectedAt: 3000 }];
  const round = await first.api('/api/auto/check', { force: true });
  assert.equal(round.body.added.length, 1);
  assert.equal(round.body.added[0].count, 2);

  let tasks = [];
  for (let attempt = 0; attempt < 100; attempt++) {
    tasks = (await first.api('/api/tasks')).body.tasks;
    if (tasks.length === 2 && tasks.every(task => task.status === 'completed')) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(tasks.length, 2);
  assert.ok(tasks.every(task => task.status === 'completed'));
  const suffix = crypto.createHash('sha256').update('3').digest('hex').slice(0, 12);
  const expectedDir = path.join(root, 'downloads', '红果短剧', `新剧-${suffix}`);
  assert.deepEqual(fs.readdirSync(expectedDir).sort(), ['001 第1集.mp4', '002 第2集.mp4']);
  await first.app.close();

  // 模拟容器重启：基准与已处理记录仍在，同一收藏不再重复入队
  const second = await start(t, { root, keep: true, favoriteAuto: true, accountService: account, hongguo, metadata: false });
  const status = await second.api('/api/auto/status');
  assert.equal(status.body.ready, true);
  assert.equal(status.body.baselineCount, 2);
  assert.equal(status.body.handledCount, 3);
  const repeat = await second.api('/api/auto/check', { force: true });
  assert.equal(repeat.body.added.length, 0, '重启后已处理收藏不应重复下载');

  // 手动重新下载：已完成且文件有效的分集复用任务，但仍计为一次成功检测
  const redownload = await second.api('/api/auto/redownload', { seriesId: '3' });
  assert.equal(redownload.status, 200);
  assert.equal(redownload.body.success, true);
  assert.equal(redownload.body.added.length, 1);
  assert.equal((await second.api('/api/auto/redownload', { seriesId: 'bad' })).status, 400);

  // 退出账号：清空基准并落盘
  const logout = await second.api('/api/account/logout', {});
  assert.equal(logout.body.success, true);
  const cleared = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(cleared.baseline, null);
  assert.deepEqual(cleared.handled, []);
  const afterLogout = await second.api('/api/auto/status');
  assert.equal(afterLogout.body.ready, false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('并发 2：两个下载同时进行，第三个等待空位', async t => {
  const releases = [];
  const started = [];
  const { app, api } = await start(t, {
    concurrency: 2,
    media: {
      series: async () => detail,
      download: (task) => new Promise(resolve => { started.push(task.vid); releases.push(resolve); }),
    },
  });
  await api('/api/downloads', { seriesId: '123', episodeIds: ['456', '789'] });
  app.store.add([{ id: crypto.randomUUID(), type: 'download', seriesId: '123', seriesTitle: '安全/剧名', vid: '790', episodeIndex: 3, episodeTitle: '第三集', quality: 'auto', status: 'queued', progress: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]);
  app.drain();
  assert.deepEqual(started, ['456'], '先启动一个，再按 1 秒间隔启动下一个');
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.deepEqual(started, ['456', '789'], '并发上限为 2');
  const running = app.store.tasks.filter(task => task.status === 'running');
  assert.equal(running.length, 2);
  assert.equal(app.store.tasks.find(task => task.vid === '790').status, 'queued');
  releases[0]();
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(started.includes('790'), true, '空出并发位后第三个开始执行');
  releases.forEach(release => release());
});

test('账号、自动下载与系统接口及 Web 管理页可用', async t => {
  const account = fakeAccount({ rows: [{ series_id: '1', series_title: '剧一', cover: '', collectedAt: 1000, total: 10 }] });
  const { app, api, root } = await start(t, { accountService: account, favoriteAuto: true, hongguo: { fetchEpisodeList: async () => ({ series_id: '1', series_title: '剧一', episodes: [] }) }, autoQuality: 'auto' });
  app.auto.stop();

  assert.equal((await api('/api/account/status')).body.signedIn, true);
  const favorites = await api('/api/account/favorites');
  assert.equal(favorites.body.results.length, 1);
  const login = await api('/api/account/login/start', {});
  assert.equal(login.body.loginId, 'login-1');
  assert.match(login.body.image, /^data:image\/png;base64,/);
  const poll = await api('/api/account/login/poll', { loginId: 'login-1' });
  assert.equal(poll.body.status, 'pending');
  assert.equal((await api('/api/account/login/poll', { loginId: 'missing' })).status, 400);
  assert.equal((await api('/api/account/login/cancel', { loginId: 'login-1' })).body.success, true);

  const sources = await api('/api/sources');
  assert.equal(sources.body.sources[0].id, '');
  assert.equal(sources.body.sources[0].enabled, true);

  const system = await api('/api/system');
  assert.equal(system.body.version, require('../package.json').version);
  assert.equal(system.body.concurrency, 2);
  assert.equal(system.body.nameFormat, '集数 标题');
  assert.equal(system.body.account.signedIn, true);
  assert.equal(system.body.favoriteAuto.enabled, true);
  assert.ok(system.body.tasks && typeof system.body.tasks.completed === 'number');
  assert.ok(system.body.storage === null || typeof system.body.storage.totalBytes === 'number');

  // 静态页面与 CSP
  const page = await fetch(`http://127.0.0.1:${app.server.address().port}/`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.ok(page.headers.get('content-security-policy').includes("img-src 'self' https: data:"));
  for (const text of ['概览', '搜索下载', '下载任务', '红果账号', '自动下载', '来源管理', '系统 / API']) assert.ok(html.includes(text), `页面缺少「${text}」`);
  const script = await fetch(`http://127.0.0.1:${app.server.address().port}/app.js`);
  assert.equal(script.status, 200);
  fs.rmSync(root, { recursive: true, force: true });
});
