const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const store = require('../store');

function fixture(t, name, initial = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `hongguo-store-${name}-`));
  const file = path.join(directory, 'data.json');
  fs.writeFileSync(file, JSON.stringify(initial));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, file, playback: path.join(directory, 'data.playback.json') };
}

test('legacy playback migrates to a small file and later progress saves leave the main store untouched', t => {
  const f = fixture(t, 'playback', {
    settings: { root: '/fixture' },
    tasks: [{ id: 'download' }],
    playback: { series: { episode: 3, time: 42 } },
  });
  store.init(f.file);
  assert.deepEqual(store.getPlayback(), { series: { episode: 3, time: 42 } });
  assert.equal(fs.existsSync(f.playback), true);
  assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(f.file, 'utf8')), 'playback'), false);

  const before = fs.readFileSync(f.file, 'utf8');
  store.savePlayback({ series: { episode: 4, time: 12 } });
  assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.playback, 'utf8')), { series: { episode: 4, time: 12 } });

  store.init(f.file);
  assert.deepEqual(store.getPlayback(), { series: { episode: 4, time: 12 } });
  store.saveSettings({ root: '/new' });
  assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(f.file, 'utf8')), 'playback'), false);
});

test('oversized local records fail without replacing the previous durable data', t => {
  const f = fixture(t, 'limit', { settings: { root: '/keep' }, tasks: [] });
  store.init(f.file, { maxBytes: 256, playbackMaxBytes: 256 });
  const before = fs.readFileSync(f.file, 'utf8');
  assert.throws(() => store.saveSettings({ root: '/new', payload: 'x'.repeat(1024) }), {
    code: 'STORE_TOO_LARGE',
  });
  assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  assert.equal(store.getSettings().root, '/keep');
  assert.throws(() => store.savePlayback({ payload: 'x'.repeat(1024) }), {
    code: 'STORE_TOO_LARGE',
  });
});

test('failed playback writes keep disk and memory at the durable snapshot and report once', t => {
  const f = fixture(t, 'playback-failure', { settings: {}, tasks: [] });
  fs.writeFileSync(f.playback, JSON.stringify({ series: { episode: 1 } }));
  store.init(f.file, { playbackMaxBytes: 64 });
  const errors = [];
  store.setErrorHandler(error => errors.push(error));
  const playback = store.getPlayback();
  playback.series = { episode: 2, payload: 'x'.repeat(100) };
  assert.throws(() => store.savePlayback(playback), { code: 'STORE_TOO_LARGE' });
  assert.deepEqual(JSON.parse(fs.readFileSync(f.playback, 'utf8')), { series: { episode: 1 } });
  assert.deepEqual(store.getPlayback(), { series: { episode: 1 } });
  assert.equal(errors.length, 1);
  assert.match(errors[0].error, /播放进度保存失败|超过/);
});

test('playback updates merge from the newest durable map instead of overwriting a stale snapshot', t => {
  const f = fixture(t, 'update', { settings: {}, tasks: [] });
  store.init(f.file);
  store.savePlayback({ existing: { position: 1 } });
  store.updatePlayback(map => { map.first = { position: 2 }; });
  store.updatePlayback(map => { map.second = { position: 3 }; });
  assert.deepEqual(JSON.parse(fs.readFileSync(f.playback, 'utf8')), {
    existing: { position: 1 },
    first: { position: 2 },
    second: { position: 3 },
  });
});

test('newer playback written by an older version is merged back after re-upgrade', t => {
  const f = fixture(t, 'merge', {
    settings: {},
    tasks: [],
    playback: {
      series: { episode: 8, updatedAt: 300 },
      legacyOnly: { episode: 2, updatedAt: 100 },
    },
  });
  fs.writeFileSync(f.playback, JSON.stringify({
    series: { episode: 7, updatedAt: 200 },
    newOnly: { episode: 3, updatedAt: 200 },
  }));
  store.init(f.file);
  assert.deepEqual(store.getPlayback(), {
    series: { episode: 8, updatedAt: 300 },
    newOnly: { episode: 3, updatedAt: 200 },
    legacyOnly: { episode: 2, updatedAt: 100 },
  });
});

// updateSettings 是给「程序自己改一个开关」用的，必须不碰密钥字段。
// saveSettings 会 stripPublicSecretFields + delete PROXY_PASSWORD_CIPHER，
// 用它做一次性迁移会把用户已存的代理密码密文一起清掉。
test('updateSettings only touches the given keys and preserves proxy secret cipher', t => {
  const f = fixture(t, 'update-settings', {
    settings: {
      root: '/fixture',
      app_updates_enabled: true,
      proxy_password_cipher: 'CIPHERTEXT',
      name_format: '剧名 集数',
    },
    tasks: [],
    series: [],
  });
  store.init(f.file);

  store.updateSettings(settings => {
    settings.app_updates_enabled = false;
    settings.custom_updates_disabled = true;
  });

  const saved = JSON.parse(fs.readFileSync(f.file, 'utf8')).settings;
  assert.equal(saved.app_updates_enabled, false, '目标字段应被修改');
  assert.equal(saved.custom_updates_disabled, true, '迁移标记应写入');
  assert.equal(saved.proxy_password_cipher, 'CIPHERTEXT', '代理密码密文必须原样保留');
  assert.equal(saved.root, '/fixture', '无关字段不应被动过');
  assert.equal(saved.name_format, '剧名 集数', '无关字段不应被动过');

  // 内存视图同步更新（getSettings 会剥掉密文字段，所以只查开关）
  assert.equal(store.getSettings().app_updates_enabled, false);
});

test('updateSettings rolls back memory when the flush fails', t => {
  const f = fixture(t, 'update-fail', { settings: { app_updates_enabled: true }, tasks: [], series: [] });
  store.init(f.file);

  // 在 mutate 里抛错：等价于「改动过程中失败」，验证内存不会被改脏。
  // 比 chmod 造 IO 失败可靠——后者在 macOS 上受已打开 fd 影响，且会
  // 连带把 fixture 的清理钩子弄挂。
  assert.throws(() => store.updateSettings(() => { throw new Error('模拟写入失败'); }), /模拟写入失败/);
  assert.equal(store.getSettings().app_updates_enabled, true, '失败后内存必须保持原值');

  // mutate 成功但内容不变时也应正常落盘，不应误判为失败。
  store.updateSettings(settings => { settings.app_updates_enabled = false; });
  assert.equal(store.getSettings().app_updates_enabled, false);
});

test('saveTasks strips non-cloneable runtime function fields instead of failing flush', t => {
  const f = fixture(t, 'task-functions', { settings: {}, tasks: [] });
  store.init(f.file);
  const errors = [];
  store.setErrorHandler(error => errors.push(error));
  store.saveTasks([
    {
      id: 'task-1',
      status: 'downloading',
      _releaseNetworkSlot: () => {},
      nested: { ok: true },
    },
  ]);
  assert.deepEqual(errors, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file, 'utf8')).tasks, [
    { id: 'task-1', status: 'downloading', nested: { ok: true } },
  ]);
});
