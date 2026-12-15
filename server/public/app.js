'use strict';

const $ = (id) => document.getElementById(id);
const VIEWS = ['overview', 'search', 'tasks', 'account', 'auto', 'sources', 'system'];
const statusNames = { queued: '等待中', running: '进行中', completed: '已完成', failed: '失败', cancelled: '已取消', interrupted: '已中断' };
const state = {
  token: '', session: 0, view: 'overview', timer: null,
  page: 1, query: '', source: '', series: null, tasks: [], selected: new Set(), merging: new Set(),
  downloading: false, mergePending: false, detailRequest: 0, searchRequest: 0,
  accountTab: 'favorites', favoritesLoaded: false, historyLoaded: false, favorites: [], history: [],
  loginId: '', loginTimer: null, sources: [], sourcesLoaded: false,
  auto: null,
};
const pending = new Set();

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

function safeMessage(error) {
  return String(error?.message || error || '操作失败，请稍后重试').replace(/https?:\/\/[^\s<>"']+/gi, '[地址已隐藏]').slice(0, 600);
}

function notice(message, error = false) {
  const node = $('notice');
  node.textContent = message ? safeMessage(message) : '';
  node.className = error ? 'notice error' : 'notice';
  node.hidden = !message;
}

function setError(id, message) {
  const node = $(id);
  if (!node) return;
  node.textContent = message ? safeMessage(message) : '';
  node.hidden = !message;
}

function formatTime(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '—';
  const date = new Date(number);
  const pad = (text) => String(text).padStart(2, '0');
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatBytes(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return '—';
  if (number < 1024) return `${Math.round(number)} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let size = number / 1024, index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index++; }
  return `${size.toFixed(size >= 100 ? 0 : 1)} ${units[index]}`;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400), hours = Math.floor((total % 86400) / 3600), minutes = Math.floor((total % 3600) / 60);
  if (days) return `${days} 天 ${hours} 小时`;
  if (hours) return `${hours} 小时 ${minutes} 分钟`;
  return `${minutes} 分钟 ${total % 60} 秒`;
}

function safeCover(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
  } catch { return ''; }
}

async function api(path, body) {
  const session = state.session;
  const controller = new AbortController();
  pending.add(controller);
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${state.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    if (session !== state.session) throw new Error('连接已断开');
    if (response.status === 401 || response.status === 403) {
      disconnect('访问令牌无效或已变更，请重新输入。');
      throw new Error('访问令牌无效或已变更，请重新输入。');
    }
    const data = await response.json().catch(() => { throw new Error(`服务响应异常（HTTP ${response.status}），请检查 NAS 服务。`); });
    if (session !== state.session) throw new Error('连接已断开');
    if (!response.ok || data.success === false) throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(session === state.session ? '请求超时，请检查 NAS 服务或网络。' : '连接已断开');
    if (error instanceof TypeError) throw new Error('无法连接 NAS，请检查网络和服务状态后重试。');
    throw error;
  } finally {
    clearTimeout(timeout);
    pending.delete(controller);
  }
}

function stopLoop() {
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
}

function stopLoginPoll() {
  if (state.loginTimer) clearTimeout(state.loginTimer);
  state.loginTimer = null;
  state.loginId = '';
}

function scheduleView(view, delay, run) {
  stopLoop();
  const session = state.session;
  state.timer = setTimeout(async () => {
    if (session !== state.session || state.view !== view || !state.token) return;
    await run();
  }, delay);
}

function disconnect(message = '') {
  state.session += 1;
  state.token = '';
  stopLoop();
  stopLoginPoll();
  for (const controller of pending) controller.abort();
  pending.clear();
  Object.assign(state, {
    view: 'overview', series: null, tasks: [], favoritesLoaded: false, historyLoaded: false,
    favorites: [], history: [], loginId: '', accountTab: 'favorites', sourcesLoaded: false, sources: [], auto: null,
    downloading: false, mergePending: false, detailRequest: state.detailRequest + 1, searchRequest: state.searchRequest + 1,
  });
  state.selected.clear();
  state.merging.clear();
  $('app').hidden = true;
  $('login').hidden = false;
  $('token').value = '';
  $('login-error').textContent = message;
  $('login-error').hidden = !message;
  $('results').replaceChildren();
  $('tasks').replaceChildren();
  $('episodes').replaceChildren();
  $('account-list').replaceChildren();
  $('source-list').replaceChildren();
  $('overview-cards').replaceChildren();
  $('overview-recent').replaceChildren();
  $('auto-summary').replaceChildren();
  $('auto-recent').replaceChildren();
  $('system-grid').replaceChildren();
  $('login-box').hidden = true;
  $('detail-content').hidden = true;
  $('detail-empty').hidden = false;
  $('detail-empty').replaceChildren(element('h2', '选择一部短剧'), element('p', '查看分集，再选择保存到 NAS 的内容。'));
  $('search-status').textContent = '输入剧名，找到想保存的短剧。';
  $('search-status').hidden = false;
  $('previous-page').hidden = true;
  $('next-page').hidden = true;
  $('search-button').disabled = false;
  $('search-button').textContent = '搜索';
  $('page-label').textContent = '';
  $('token').focus();
}

function showView(view) {
  if (!VIEWS.includes(view)) view = 'overview';
  state.view = view;
  stopLoop();
  for (const name of VIEWS) $('view-' + name).hidden = name !== view;
  for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  if (view === 'overview') refreshOverview();
  else if (view === 'search') { loadSourceOptions(); $('query').focus(); }
  else if (view === 'tasks') refreshTasks();
  else if (view === 'account') { loadAccount(); }
  else if (view === 'auto') refreshAuto();
  else if (view === 'sources') loadSourcesView();
  else if (view === 'system') refreshSystem();
}

function errorRow(text) {
  return element('p', safeMessage(text), 'empty error');
}

/* ---------- 登录 / 连接 ---------- */
$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if ($('login-button').disabled) return;
  state.token = $('token').value.trim();
  $('token').value = '';
  if (!state.token) return;
  state.session += 1;
  const session = state.session;
  $('login-button').disabled = true;
  $('login-button').textContent = '正在连接…';
  $('login-error').hidden = true;
  try {
    const data = await api('/status');
    if (session !== state.session) return;
    $('version').textContent = `v${data.version || ''}`;
    $('download-root').textContent = `下载目录：${data.downloadRoot || '/downloads'} · 并发 ${data.concurrency || 2}`;
    $('connection-status').textContent = '已连接';
    $('login').hidden = true;
    $('app').hidden = false;
    notice('');
    showView('overview');
    loadSourceOptions();
  } catch (error) {
    if (session === state.session) disconnect(safeMessage(error));
  } finally {
    $('login-button').disabled = false;
    $('login-button').textContent = '连接 NAS';
  }
});
$('logout').addEventListener('click', () => disconnect());
for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => showView(button.dataset.view));
document.querySelector('.brand').addEventListener('click', (event) => { event.preventDefault(); showView('overview'); });

/* ---------- 概览 ---------- */
function statCard(title, value, sub, lines) {
  const card = element('div', undefined, 'stat-card');
  card.append(element('h3', title));
  if (value !== undefined) card.append(element('div', value, 'stat-value'));
  if (sub) card.append(element('div', sub, 'stat-sub'));
  if (Array.isArray(lines)) {
    for (const [label, text] of lines) {
      const line = element('div', undefined, 'stat-line');
      line.append(element('span', label), element('span', text));
      card.append(line);
    }
  }
  return card;
}

function renderMiniList(container, items, emptyText) {
  container.replaceChildren();
  if (!Array.isArray(items) || !items.length) {
    container.append(element('p', emptyText, 'empty-line'));
    return;
  }
  for (const item of items) {
    const row = element('div', undefined, 'mini-row');
    row.append(element('span', `${item.title || item.seriesTitle || item.seriesId || '未命名'} · ${item.count || 0} 集`, 'mini-title'));
    row.append(element('span', item.collectedAt ? formatTime(item.collectedAt) : '', 'mini-meta'));
    container.append(row);
  }
}

function renderAutoSummaryCards(container, auto) {
  container.replaceChildren();
  if (!auto || auto.enabled === false) {
    container.append(statCard('收藏自动下载', '未启用', '启动时设置 FAVORITE_AUTO=1 可开启'));
    return;
  }
  container.append(statCard('监听状态', auto.polling ? '运行中' : '已停止', `每 ${auto.intervalMinutes || 10} 分钟检测一次`, [
    ['基准', auto.ready ? `${auto.baselineCount || 0} 部` : '未建立'],
    ['已处理记录', `${auto.handledCount || 0} 部`],
  ]));
  container.append(statCard('自动下载统计', `${auto.totalAutoDownloaded || 0} 部`, `上次检测：${formatTime(auto.lastCheckAt)}`, [
    ['持久化', auto.persistent ? '已开启' : '仅内存'],
    ['最近一轮', auto.lastAdded?.length ? `${auto.lastAdded.length} 部` : '无新增'],
  ]));
  container.append(statCard('最新状态', auto.lastError ? '有提示' : '正常', auto.lastError || '没有错误记录'));
}

async function refreshOverview() {
  const session = state.session;
  try {
    const data = await api('/system');
    if (session !== state.session) return;
    const tasks = data.tasks || {};
    const storage = data.storage;
    const storageText = storage ? `${formatBytes(storage.freeBytes)} 可用 / ${formatBytes(storage.totalBytes)}` : '不可用';
    const storagePercent = storage && storage.totalBytes ? Math.round((1 - storage.freeBytes / storage.totalBytes) * 100) : null;
    const cards = $('overview-cards');
    cards.replaceChildren();
    cards.append(statCard('服务', `v${data.version}`, `${data.platform}/${data.arch} · Node ${data.node}`, [
      ['已运行', formatDuration(data.uptimeSeconds)],
      ['下载并发', String(data.concurrency)],
      ['命名模板', data.nameFormat || '—'],
    ]));
    cards.append(statCard('下载队列', `${tasks.queued + tasks.running} 个活动`, `共 ${tasks.total} 个任务`, [
      ['等待中', String(tasks.queued || 0)],
      ['进行中', String(tasks.running || 0)],
      ['已完成', String(tasks.completed || 0)],
      ['失败/中断', `${tasks.failed || 0} / ${tasks.interrupted || 0}`],
    ]));
    cards.append(statCard('存储空间', storagePercent == null ? storageText : `${storagePercent}% 已用`, storage ? `可用 ${formatBytes(storage.freeBytes)} · 总计 ${formatBytes(storage.totalBytes)}` : '无法读取容量', [
      ['下载挂载', data.downloadRoot || '/downloads'],
      ['数据目录', data.dataRoot || '/data'],
      ['元数据写入', data.metadataEnabled ? '开启' : '关闭'],
    ]));
    const account = data.account || {};
    cards.append(statCard('红果账号', account.signedIn ? '已登录' : '未登录', account.signedIn ? `${account.account?.nickname || '红果用户'}（${account.account?.id || ''}）` : (account.error || '到「红果账号」页扫码登录')));
    cards.append(statCard('收藏自动下载', data.favoriteAuto ? (data.favoriteAuto.polling ? '运行中' : '已停止') : '未启用',
      data.favoriteAuto && data.favoriteAuto.enabled !== false
        ? `基准 ${data.favoriteAuto.ready ? `${data.favoriteAuto.baselineCount} 部` : '未建立'} · 已自动下载 ${data.favoriteAuto.totalAutoDownloaded || 0} 部`
        : '启动时设置 FAVORITE_AUTO=1 可开启',
      data.favoriteAuto && data.favoriteAuto.lastError ? [['最近提示', data.favoriteAuto.lastError]] : []));
    renderMiniList($('overview-recent'), data.favoriteAuto?.lastAdded || [], '最近没有自动下载记录。');
    $('version').textContent = `v${data.version || ''}`;
    $('download-root').textContent = `下载目录：${data.downloadRoot || '/downloads'} · 并发 ${data.concurrency || 2}`;
  } catch (error) {
    if (session !== state.session) return;
    $('overview-cards').replaceChildren(errorRow(error));
  } finally {
    if (session === state.session && state.view === 'overview') scheduleView('overview', 5000, refreshOverview);
  }
}
$('overview-refresh').addEventListener('click', () => refreshOverview());
$('overview-tasks').addEventListener('click', () => showView('tasks'));
$('overview-account').addEventListener('click', () => showView('account'));
$('overview-check').addEventListener('click', async () => {
  const button = $('overview-check');
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = '检测中…';
  try {
    const data = await api('/auto/check', { force: true });
    if (data.baseline) notice(`已建立基准：${data.baselineCount || 0} 部，之后新收藏会自动下载。`);
    else if (data.skipped) notice(data.reason === 'not-signed-in' ? '尚未登录红果账号，请先到「红果账号」页扫码。' : (data.lastError || '本轮已跳过。'), true);
    else if (data.added?.length) notice(`检测到 ${data.added.length} 部新剧并已入队。`);
    else notice(data.lastError || '已检测，暂无新收藏。', Boolean(data.lastError));
    await refreshOverview();
  } catch (error) { notice(safeMessage(error), true); }
  finally { button.disabled = false; button.textContent = '立即检测收藏夹'; }
});

/* ---------- 搜索下载 ---------- */
async function loadSourceOptions() {
  const select = $('source-select');
  if (!select) return;
  try {
    const data = await api('/sources');
    const list = Array.isArray(data.sources) ? data.sources.filter((item) => item.enabled !== false) : [];
    state.sources = Array.isArray(data.sources) ? data.sources : [];
    select.replaceChildren();
    for (const item of list) {
      const option = document.createElement('option');
      option.value = String(item.id || '');
      option.textContent = String(item.label || item.id || '来源');
      select.appendChild(option);
    }
    if (!list.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = '红果短剧';
      select.appendChild(option);
    }
    select.value = list.some((item) => String(item.id || '') === state.source) ? state.source : '';
    select.hidden = list.length < 2;
    if (state.view === 'sources') renderSources(state.sources);
  } catch (error) {
    select.replaceChildren();
    const option = document.createElement('option');
    option.value = '';
    option.textContent = '红果短剧';
    select.appendChild(option);
    select.hidden = true;
  }
}

async function search(page) {
  const query = $('query').value.trim();
  if (!query) return;
  const request = ++state.searchRequest;
  const session = state.session;
  $('search-button').disabled = true;
  $('previous-page').disabled = true;
  $('next-page').disabled = true;
  $('search-button').textContent = '搜索中…';
  $('search-status').textContent = '正在搜索…';
  $('search-status').hidden = false;
  notice('');
  const source = $('source-select') ? $('source-select').value : '';
  try {
    const data = await api(`/search?q=${encodeURIComponent(query)}&page=${page}${source ? `&source=${encodeURIComponent(source)}` : ''}`);
    if (request !== state.searchRequest || session !== state.session) return;
    state.query = query;
    state.source = source;
    state.page = page;
    const results = Array.isArray(data.results) ? data.results : [];
    $('results').replaceChildren();
    for (const result of results) {
      const button = element('button', undefined, 'result');
      button.type = 'button';
      button.dataset.seriesId = String(result.series_id);
      button.setAttribute('aria-pressed', String(String(state.series?.series_id) === String(result.series_id)));
      const cover = safeCover(result.cover);
      if (cover) {
        const img = element('img');
        img.src = cover;
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => img.remove(), { once: true });
        button.append(img);
      }
      const label = element('span');
      label.append(element('span', result.series_title || '未命名剧集', 'result-title'));
      if (result.source && result.source.startsWith('module:')) {
        const sourceName = $('source-select')?.selectedOptions[0]?.textContent || '';
        label.append(element('span', sourceName || '第三方来源', 'result-source'));
      }
      label.append(element('span', result.total ? `共 ${result.total} 集 · 查看分集` : '查看分集', 'result-meta'));
      button.append(label);
      button.addEventListener('click', () => loadSeries(result.series_id));
      $('results').append(button);
    }
    $('search-status').textContent = results.length ? '' : '没有找到相关剧集，换个关键词试试。';
    $('search-status').hidden = Boolean(results.length);
    $('page-label').textContent = `第 ${page} 页`;
    $('previous-page').hidden = page <= 1;
    $('next-page').hidden = data.hasMore === false || !results.length;
  } catch (error) {
    if (request !== state.searchRequest || session !== state.session) return;
    $('search-status').textContent = '搜索失败，已保留上次结果。';
    notice(error, true);
  } finally {
    if (request === state.searchRequest) {
      $('search-button').disabled = false;
      $('search-button').textContent = '搜索';
      $('previous-page').disabled = false;
      $('next-page').disabled = false;
    }
  }
}
$('search-form').addEventListener('submit', (event) => { event.preventDefault(); search(1); });
$('previous-page').addEventListener('click', () => { $('query').value = state.query; search(state.page - 1); });
$('next-page').addEventListener('click', () => { $('query').value = state.query; search(state.page + 1); });

async function loadSeries(id) {
  const request = ++state.detailRequest;
  const session = state.session;
  state.series = null;
  state.selected.clear();
  $('detail-content').hidden = true;
  $('detail-empty').hidden = false;
  $('detail-empty').replaceChildren(element('p', '正在读取分集…'));
  notice('');
  try {
    const data = await api(`/series/${encodeURIComponent(id)}`);
    if (request !== state.detailRequest || session !== state.session) return;
    state.series = data.series;
    const episodes = Array.isArray(state.series?.episodes) ? state.series.episodes : [];
    if (!episodes.length) throw new Error('这部剧暂未提供可下载分集，请稍后重试。');
    $('detail-title').textContent = state.series.series_title || '未命名剧集';
    $('episode-total').textContent = `共 ${episodes.length} 集 · 选择需要下载的分集`;
    $('episodes').replaceChildren();
    for (const episode of episodes) {
      const label = element('label', undefined, 'episode');
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.value = String(episode.vid);
      const title = episode.title || `第 ${episode.vid_index} 集`;
      checkbox.setAttribute('aria-label', title);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) state.selected.add(checkbox.value);
        else state.selected.delete(checkbox.value);
        updateSelection();
      });
      label.title = title;
      label.append(checkbox, element('span', `第 ${episode.vid_index} 集`));
      $('episodes').append(label);
    }
    for (const button of $('results').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.seriesId === String(id)));
    $('detail-empty').hidden = true;
    $('detail-content').hidden = false;
    updateSelection();
    if (window.matchMedia('(max-width: 760px)').matches) $('detail').scrollIntoView({ block: 'start' });
    $('detail-title').focus({ preventScroll: true });
  } catch (error) {
    if (request !== state.detailRequest || session !== state.session) return;
    state.series = null;
    $('detail-empty').replaceChildren(element('p', safeMessage(error), 'error'));
    const retry = element('button', '重新读取');
    retry.type = 'button';
    retry.addEventListener('click', () => loadSeries(id));
    $('detail-empty').append(retry);
  }
}

function updateSelection() {
  $('selection-count').textContent = `已选 ${state.selected.size} 集`;
  $('download').disabled = state.downloading || !state.selected.size || !state.series;
  $('download').textContent = state.downloading ? '正在提交…' : state.selected.size ? `下载选中 ${state.selected.size} 集` : '下载选中分集';
}
function selectEpisodes(all) {
  state.selected.clear();
  for (const checkbox of $('episodes').querySelectorAll('input')) {
    checkbox.checked = all;
    if (all) state.selected.add(checkbox.value);
  }
  updateSelection();
}
$('select-all').addEventListener('click', () => selectEpisodes(true));
$('clear-selection').addEventListener('click', () => selectEpisodes(false));
$('download').addEventListener('click', async () => {
  if (!state.series || !state.selected.size || $('download').disabled) return;
  const session = state.session;
  const series = state.series;
  state.downloading = true;
  $('download').disabled = true;
  $('download').textContent = '正在提交…';
  try {
    const data = await api('/downloads', { seriesId: String(series.series_id), episodeIds: [...state.selected], quality: $('quality').value });
    if (session !== state.session) return;
    if (state.series === series) selectEpisodes(false);
    notice(`已提交 ${data.tasks?.length || 0} 个下载任务。文件将保存到 NAS。`);
    showView('tasks');
  } catch (error) {
    if (session === state.session) notice(error, true);
  } finally {
    if (session === state.session) { state.downloading = false; updateSelection(); }
  }
});

/* ---------- 下载任务 ---------- */
function updateMerge() {
  $('merge').textContent = `合并已选分集（${state.merging.size}）`;
  const chosen = state.tasks.filter((task) => state.merging.has(task.id));
  $('merge').disabled = state.mergePending || chosen.length < 2 || new Set(chosen.map((task) => String(task.seriesId))).size !== 1;
}

function renderTasks() {
  const focused = document.activeElement?.dataset.taskControl;
  const filter = $('task-filter').value;
  const tasks = state.tasks.filter((task) => filter === 'all' || (filter === 'active' && ['queued', 'running'].includes(task.status)) || (filter === 'completed' && task.status === 'completed') || (filter === 'failed' && ['failed', 'interrupted', 'cancelled'].includes(task.status)));
  $('tasks').replaceChildren();
  if (!tasks.length) $('tasks').append(element('p', state.tasks.length ? '当前筛选下没有任务。' : '还没有下载任务。先搜索剧集并选择分集。', 'empty'));
  for (const task of tasks) {
    const row = element('article', undefined, 'task');
    const eligible = task.type === 'download' && task.status === 'completed';
    const checkbox = element('input', undefined, 'task-check');
    checkbox.type = 'checkbox';
    checkbox.disabled = !eligible;
    checkbox.checked = state.merging.has(task.id);
    checkbox.dataset.taskControl = `select-${task.id}`;
    const episode = task.type === 'merge' ? '合并文件' : (task.episodeTitle || `第 ${task.episodeIndex} 集`);
    checkbox.setAttribute('aria-label', `选择合并：${task.seriesTitle} ${episode}`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        const existing = state.tasks.find((item) => state.merging.has(item.id));
        if (existing && String(existing.seriesId) !== String(task.seriesId)) {
          checkbox.checked = false;
          notice('只能合并同一部剧的分集。请先取消已选分集。', true);
          return;
        }
        state.merging.add(task.id);
      } else state.merging.delete(task.id);
      updateMerge();
    });
    const details = element('div');
    details.append(element('div', `${task.seriesTitle || '未命名剧集'} · ${episode}`, 'task-name'));
    const progress = Math.max(0, Math.min(100, Number(task.progress) || 0));
    details.append(element('p', `${task.type === 'merge' ? '合并' : '下载'} · ${statusNames[task.status] || task.status}${task.status === 'running' ? ` · ${Math.round(progress)}%` : ''}`, `task-meta status ${Object.hasOwn(statusNames, task.status) ? task.status : ''}`));
    if (task.status === 'running') {
      const bar = element('progress');
      bar.max = 100;
      bar.value = progress;
      bar.setAttribute('aria-label', `${episode}进度`);
      details.append(bar);
    }
    if (task.error) details.append(element('p', safeMessage(task.error), 'task-meta error'));
    if (task.file && task.status === 'completed') details.append(element('p', `保存位置：${task.file}`, 'task-meta'));
    const actions = element('div', undefined, 'task-actions');
    const action = ['queued', 'running'].includes(task.status) ? 'cancel' : ['failed', 'interrupted', 'cancelled'].includes(task.status) ? 'retry' : null;
    if (action) {
      const button = element('button', action === 'cancel' ? '取消' : '重试');
      button.type = 'button';
      button.dataset.taskControl = `${action}-${task.id}`;
      button.addEventListener('click', () => taskAction(task.id, action, button));
      actions.append(button);
    }
    row.append(checkbox, details, actions);
    $('tasks').append(row);
  }
  if (focused) {
    const control = [...$('tasks').querySelectorAll('[data-task-control]')].find((node) => node.dataset.taskControl === focused);
    control?.focus({ preventScroll: true });
  }
  $('task-count').textContent = String(state.tasks.filter((task) => ['queued', 'running'].includes(task.status)).length);
  updateMerge();
}

async function refreshTasks() {
  if (!state.token) return;
  const session = state.session;
  try {
    const data = await api('/tasks');
    if (session !== state.session) return;
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    if (JSON.stringify(tasks) !== JSON.stringify(state.tasks) || !$('tasks').childElementCount) {
      state.tasks = tasks;
      for (const id of state.merging) if (!tasks.some((task) => task.id === id && task.type === 'download' && task.status === 'completed')) state.merging.delete(id);
      renderTasks();
    }
    $('tasks-status').textContent = `共 ${tasks.length} 个任务 · 每 4 秒自动刷新`;
    $('tasks-status').className = 'hint';
    $('connection-status').textContent = '已连接';
  } catch (error) {
    if (session !== state.session) return;
    $('tasks-status').textContent = `${safeMessage(error)} 已保留上次状态，将自动重试。`;
    $('tasks-status').className = 'error';
    $('connection-status').textContent = '连接暂不可用';
  } finally {
    if (session === state.session && state.view === 'tasks') scheduleView('tasks', 4000, refreshTasks);
  }
}
$('refresh-tasks').addEventListener('click', () => refreshTasks());
$('task-filter').addEventListener('change', renderTasks);

async function taskAction(id, action, button) {
  button.disabled = true;
  const session = state.session;
  try {
    await api(`/tasks/${encodeURIComponent(id)}/${action}`, {});
    if (session !== state.session) return;
    notice(action === 'cancel' ? '已请求取消任务。' : '已重新加入队列。');
    await refreshTasks();
  } catch (error) {
    if (session === state.session) notice(error, true);
  } finally {
    button.disabled = false;
  }
}

$('merge').addEventListener('click', async () => {
  const chosen = state.tasks.filter((task) => state.merging.has(task.id));
  if (chosen.length < 2 || state.mergePending) return;
  const session = state.session;
  state.mergePending = true;
  $('merge').disabled = true;
  $('merge').textContent = '正在提交合并…';
  try {
    const data = await api('/merge', { taskIds: chosen.map((task) => task.id) });
    if (session !== state.session) return;
    state.merging.clear();
    notice(`已创建合并任务：${data.task?.seriesTitle || ''}。`);
    await refreshTasks();
  } catch (error) {
    if (session === state.session) notice(error, true);
  } finally {
    if (session === state.session) {
      state.mergePending = false;
      updateMerge();
    }
  }
});

/* ---------- 红果账号 ---------- */
function renderAccountSummary(data) {
  const box = $('account-summary');
  box.replaceChildren();
  if (data.signedIn) {
    box.append(element('div', data.account?.nickname || '红果用户', 'account-name'));
    box.append(element('div', `账号编号：${data.account?.id || ''}`, 'account-meta'));
    box.append(element('div', '登录态已加密保存在 /data/account-session.bin', 'account-meta'));
  } else {
    box.append(element('div', '未登录', 'account-name'));
    box.append(element('div', data.error || '扫码登录后可读取官方收藏夹并使用自动下载。', 'account-meta'));
  }
  $('account-login').hidden = data.signedIn === true;
  $('account-logout').hidden = data.signedIn !== true;
  $('favorites-refresh').hidden = data.signedIn !== true;
  $('account-login').disabled = false;
}

async function loadAccount(options = {}) {
  const session = state.session;
  setError('account-error', '');
  try {
    const data = await api('/account/status');
    if (session !== state.session) return;
    renderAccountSummary(data);
    state.accountSignedIn = data.signedIn === true;
    if (!state.accountSignedIn) {
      $('account-list').replaceChildren();
      $('account-list-status').textContent = '';
      return;
    }
    await loadAccountList(options.force === true);
  } catch (error) {
    if (session !== state.session) return;
    setError('account-error', safeMessage(error));
  }
}

async function loadAccountList(force = false) {
  const session = state.session;
  const tab = state.accountTab;
  const box = $('account-list');
  const status = $('account-list-status');
  $('account-list-hint').textContent = tab === 'favorites'
    ? '已收藏的剧不会自动下载；移出后重新收藏会刷新收藏时间，可触发自动下载。也可点击「重新下载」立即入队。'
    : '官方观看记录（最近 50 条）。';
  status.textContent = '正在读取…';
  status.className = 'hint';
  try {
    if (tab === 'favorites') {
      if (state.favoritesLoaded && !force) { status.textContent = `共 ${state.favorites.length} 部收藏`; renderFavorites(); return; }
      const data = await api('/account/favorites');
      if (session !== state.session) return;
      state.favorites = Array.isArray(data.results) ? data.results : [];
      state.favoritesLoaded = true;
      $('favorites-count').textContent = `(${state.favorites.length})`;
      status.textContent = `共 ${state.favorites.length} 部收藏 · 按收藏时间从新到旧`;
      renderFavorites();
    } else {
      if (state.historyLoaded && !force) { status.textContent = `共 ${state.history.length} 条观看记录`; renderHistory(); return; }
      const data = await api('/account/history', { refresh: true });
      if (session !== state.session) return;
      state.history = Array.isArray(data.results) ? data.results : [];
      state.historyLoaded = true;
      status.textContent = `共 ${state.history.length} 条观看记录`;
      renderHistory();
    }
  } catch (error) {
    if (session !== state.session) return;
    // 未登录时接口返回 signedIn=false，不当作错误轰炸。
    const message = safeMessage(error);
    status.textContent = message;
    status.className = 'error';
    if (/未登录|登录态|重新扫码/.test(message)) loadAccount({ force: false }).catch(() => {});
  }
}

function renderAccountRow(row, { button } = {}) {
  const item = element('article', undefined, 'account-row');
  const cover = safeCover(row.cover);
  if (cover) {
    const img = element('img');
    img.src = cover;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove(), { once: true });
    item.append(img);
  }
  const info = element('div', undefined, 'account-info');
  info.append(element('div', row.series_title || `剧集 ${row.series_id}`, 'account-title'));
  const meta = [];
  if (row.collectedAt) meta.push(`收藏于 ${formatTime(row.collectedAt)}`);
  if (row.updatedAt) meta.push(`观看于 ${formatTime(row.updatedAt)}`);
  if (row.total) meta.push(`共 ${row.total} 集`);
  if (row.vid_index) meta.push(`看到第 ${row.vid_index} 集`);
  meta.push(`剧号 ${row.series_id}`);
  info.append(element('div', meta.join(' · '), 'account-meta'));
  item.append(info);
  if (button) item.append(button);
  return item;
}

function renderFavorites() {
  const box = $('account-list');
  box.replaceChildren();
  if (!state.favorites.length) {
    box.append(element('p', '收藏夹是空的。', 'empty'));
    return;
  }
  for (const row of state.favorites) {
    const button = element('button', '重新下载');
    button.type = 'button';
    button.title = '把这部剧立即重新加入下载队列';
    button.addEventListener('click', () => redownloadFavorite(row.series_id, button));
    box.append(renderAccountRow(row, { button }));
  }
}

function renderHistory() {
  const box = $('account-list');
  box.replaceChildren();
  if (!state.history.length) {
    box.append(element('p', '暂无观看记录。', 'empty'));
    return;
  }
  for (const row of state.history) box.append(renderAccountRow(row));
}

async function redownloadFavorite(seriesId, button) {
  if (button.disabled) return;
  const old = button.textContent;
  button.disabled = true;
  button.textContent = '处理中…';
  try {
    const data = await api('/auto/redownload', { seriesId: String(seriesId) });
    if (data.added?.length) notice(`《${data.added[0].title || seriesId}》已重新入队：${data.added[0].count} 集。`);
    else if (data.failed?.length) notice(`未能入队：${data.failed[0].error}`, true);
    else if (data.lastError) notice(data.lastError, true);
    else notice('本轮未入队：可能分集全部锁定，或该剧没有可下载的分集。', true);
  } catch (error) {
    notice(safeMessage(error), true);
  } finally {
    button.disabled = false;
    button.textContent = old;
  }
}

$('account-login').addEventListener('click', async () => {
  const button = $('account-login');
  if (button.disabled) return;
  button.disabled = true;
  setError('account-error', '');
  stopLoginPoll();
  try {
    const data = await api('/account/login/start', {});
    state.loginId = data.loginId;
    $('login-qr').src = data.image;
    $('login-status').textContent = `请使用红果 App 扫码并在手机上确认（${Math.round((data.expiresIn || 180) / 60)} 分钟内有效）`;
    $('login-box').hidden = false;
    waitLogin(data.loginId);
  } catch (error) {
    setError('account-error', safeMessage(error));
    $('login-box').hidden = true;
  } finally {
    button.disabled = false;
  }
});

function waitLogin(loginId) {
  if (state.loginTimer) clearTimeout(state.loginTimer);
  const session = state.session;
  const tick = async () => {
    if (session !== state.session || state.loginId !== loginId) return;
    try {
      const data = await api('/account/login/poll', { loginId });
      if (session !== state.session || state.loginId !== loginId) return;
      if (data.status === 'signed-in') {
        state.loginId = '';
        $('login-box').hidden = true;
        state.favoritesLoaded = false;
        state.historyLoaded = false;
        notice('红果账号登录成功，登录态已加密保存。');
        await loadAccount({ force: true });
        return;
      }
      if (data.status === 'expired') {
        state.loginId = '';
        $('login-box').hidden = true;
        setError('account-error', '二维码已过期，请重新获取。');
        return;
      }
      if (data.status === 'cancelled') { state.loginId = ''; $('login-box').hidden = true; return; }
      $('login-status').textContent = '已扫码，等待手机确认…';
      state.loginTimer = setTimeout(tick, 2000);
    } catch (error) {
      if (session !== state.session) return;
      stopLoginPoll();
      $('login-box').hidden = true;
      setError('account-error', safeMessage(error));
    }
  };
  state.loginTimer = setTimeout(tick, 2000);
}

$('login-cancel').addEventListener('click', async () => {
  const loginId = state.loginId;
  stopLoginPoll();
  $('login-box').hidden = true;
  if (!loginId) return;
  try { await api('/account/login/cancel', { loginId }); } catch (_) { /* 取消失败不影响界面 */ }
});

$('favorites-refresh').addEventListener('click', () => {
  state.favoritesLoaded = false;
  state.historyLoaded = false;
  loadAccountList(true);
});

$('account-logout').addEventListener('click', async () => {
  if (!window.confirm('退出登录会同时清空收藏夹自动下载基准，确定继续？')) return;
  const button = $('account-logout');
  button.disabled = true;
  try {
    await api('/account/logout', {});
    state.favoritesLoaded = false;
    state.historyLoaded = false;
    state.favorites = [];
    state.history = [];
    $('favorites-count').textContent = '';
    $('account-list').replaceChildren();
    notice('已退出红果账号，并清空自动下载基准。');
    await loadAccount();
  } catch (error) { setError('account-error', safeMessage(error)); }
  finally { button.disabled = false; }
});

for (const button of document.querySelectorAll('[data-account-tab]')) {
  button.addEventListener('click', () => {
    const tab = button.dataset.accountTab === 'history' ? 'history' : 'favorites';
    if (state.accountTab === tab) return;
    state.accountTab = tab;
    for (const other of document.querySelectorAll('[data-account-tab]')) other.setAttribute('aria-pressed', String(other.dataset.accountTab === tab));
    loadAccountList(false);
  });
}

/* ---------- 收藏夹自动下载 ---------- */
function renderAuto(data) {
  const summary = $('auto-summary');
  renderAutoSummaryCards(summary, data);
  const errorBox = $('auto-error');
  if (data.enabled === false) {
    errorBox.textContent = '收藏夹自动下载未启用。请在部署环境设置 FAVORITE_AUTO=1 后重启容器。';
    errorBox.hidden = false;
    for (const id of ['auto-start', 'auto-stop', 'auto-check', 'auto-reset']) $(id).disabled = true;
    renderMiniList($('auto-recent'), [], '自动下载未启用。');
    return;
  }
  $('auto-start').disabled = data.polling === true;
  $('auto-stop').disabled = data.polling !== true;
  $('auto-check').disabled = false;
  $('auto-reset').disabled = false;
  if (data.lastError) { errorBox.textContent = data.lastError; errorBox.hidden = false; }
  else errorBox.hidden = true;
  renderMiniList($('auto-recent'), data.lastAdded || [], '最近没有自动下载记录。');
}

async function refreshAuto() {
  const session = state.session;
  try {
    const data = await api('/auto/status');
    if (session !== state.session) return;
    state.auto = data;
    renderAuto(data);
  } catch (error) {
    if (session !== state.session) return;
    $('auto-summary').replaceChildren(errorRow(error));
  } finally {
    if (session === state.session && state.view === 'auto') scheduleView('auto', 5000, refreshAuto);
  }
}

async function autoAction(path, body, successText) {
  const buttons = ['auto-start', 'auto-stop', 'auto-check', 'auto-reset'].map((id) => $(id));
  for (const button of buttons) button.disabled = true;
  try {
    const data = await api(path, body);
    if (successText) notice(typeof successText === 'function' ? successText(data) : successText);
    state.auto = data;
    renderAuto({ enabled: true, ...data });
    return data;
  } catch (error) {
    notice(safeMessage(error), true);
    return null;
  } finally {
    await refreshAuto();
  }
}

$('auto-start').addEventListener('click', () => autoAction('/auto/start', {}, '监听已启动，正在检测收藏夹。'));
$('auto-stop').addEventListener('click', () => autoAction('/auto/stop', {}, '监听已停止。'));
$('auto-check').addEventListener('click', async () => {
  const data = await autoAction('/auto/check', { force: true }, (result) => {
    if (result.baseline) return `已建立基准：${result.baselineCount || 0} 部，之后新收藏会自动下载。`;
    if (result.skipped) return result.reason === 'not-signed-in' ? '尚未登录红果账号，请先到「红果账号」页扫码。' : (result.lastError || '本轮已跳过。');
    if (result.added?.length) return `检测到 ${result.added.length} 部新剧并已入队。`;
    return result.lastError || '已检测，暂无新收藏。';
  });
  if (data?.lastError) notice(data.lastError, true);
});
$('auto-reset').addEventListener('click', () => {
  if (!window.confirm('重置基准会清空已处理记录，下次检测重新建立基准且不会下载现有收藏。确定继续？')) return;
  autoAction('/auto/reset', {}, '基准已重置，下次检测将重新建立。');
});

/* ---------- 来源管理 ---------- */
function renderSources(list) {
  const box = $('source-list');
  box.replaceChildren();
  if (!Array.isArray(list) || !list.length) {
    box.append(element('p', '没有可用的来源信息。', 'empty'));
    return;
  }
  for (const item of list) {
    const row = element('div', undefined, 'source-row');
    const info = element('div', undefined, 'source-info');
    info.append(element('div', item.label || item.id || '来源', 'source-name'));
    info.append(element('div', item.kind === 'builtin' ? '内置来源 · 始终启用' : `第三方脚本来源 · ${item.sourceId || item.id}`, 'source-meta'));
    row.append(info);
    if (item.kind === 'builtin') {
      const badge = element('span', '内置', 'badge ok');
      row.append(badge);
    } else {
      const button = element('button', item.enabled ? '停用' : '启用');
      button.type = 'button';
      button.className = item.enabled ? 'danger' : 'primary';
      button.addEventListener('click', async () => {
        button.disabled = true;
        const session = state.session;
        try {
          await api('/sources/toggle', { id: item.sourceId || item.id, enabled: !item.enabled });
          if (session !== state.session) return;
          notice(`已${item.enabled ? '停用' : '启用'}来源：${item.label || item.id}`);
          await loadSourcesView();
          loadSourceOptions();
        } catch (error) {
          if (session === state.session) notice(error, true);
        } finally { button.disabled = false; }
      });
      row.append(button);
    }
    box.append(row);
  }
}

async function loadSourcesView() {
  const session = state.session;
  $('sources-status').textContent = '正在读取来源清单…';
  $('sources-status').className = 'hint';
  try {
    const data = await api('/sources');
    if (session !== state.session) return;
    state.sources = Array.isArray(data.sources) ? data.sources : [];
    state.sourcesLoaded = true;
    $('sources-status').textContent = `共 ${state.sources.length} 个来源，其中 ${state.sources.filter((item) => item.enabled !== false).length} 个启用。`;
    renderSources(state.sources);
  } catch (error) {
    if (session !== state.session) return;
    $('sources-status').textContent = safeMessage(error);
    $('sources-status').className = 'error';
  }
}
$('sources-refresh').addEventListener('click', () => loadSourcesView());

/* ---------- 系统 / API ---------- */
function renderSystem(data) {
  const grid = $('system-grid');
  grid.replaceChildren();
  const storage = data.storage;
  const usedPercent = storage && storage.totalBytes ? Math.round((1 - storage.freeBytes / storage.totalBytes) * 100) : null;
  grid.append(statCard('版本', `v${data.version}`, `Node ${data.node} · ${data.platform}/${data.arch}`, [
    ['已运行', formatDuration(data.uptimeSeconds)],
    ['PID', String(data.pid)],
  ]));
  grid.append(statCard('资源占用', `${formatBytes(data.memory?.rss || 0)}`, `堆 ${formatBytes(data.memory?.heapUsed || 0)} / ${formatBytes(data.memory?.heapTotal || 0)}`, [
    ['下载并发', String(data.concurrency)],
    ['命名模板', data.nameFormat || '—'],
    ['元数据写入', data.metadataEnabled ? '开启' : '关闭'],
  ]));
  grid.append(statCard('存储空间', usedPercent == null ? '—' : `${usedPercent}% 已用`, storage ? `可用 ${formatBytes(storage.freeBytes)} / 总计 ${formatBytes(storage.totalBytes)}` : '容量不可用', [
    ['下载目录', data.downloadRoot || '/downloads'],
    ['数据目录', data.dataRoot || '/data'],
  ]));
  grid.append(statCard('任务统计', `${data.tasks?.total || 0} 个`, `运行中 ${data.tasks?.running || 0} · 等待 ${data.tasks?.queued || 0}`, [
    ['已完成', String(data.tasks?.completed || 0)],
    ['失败', String(data.tasks?.failed || 0)],
    ['已中断', String(data.tasks?.interrupted || 0)],
    ['已取消', String(data.tasks?.cancelled || 0)],
  ]));
  grid.append(statCard('红果账号', data.account?.signedIn ? '已登录' : '未登录', data.account?.signedIn ? `${data.account.account?.nickname || ''} (${data.account.account?.id || ''})` : (data.account?.error || '未登录')));
  grid.append(statCard('自动下载', data.favoriteAuto ? (data.favoriteAuto.polling ? '运行中' : '已停止') : '未启用',
    data.favoriteAuto ? `基准 ${data.favoriteAuto.ready ? `${data.favoriteAuto.baselineCount} 部` : '未建立'} · 已处理 ${data.favoriteAuto.handledCount || 0} 部` : '未启用'));
}

async function refreshSystem() {
  const session = state.session;
  $('api-origin').textContent = window.location.origin;
  $('api-example').textContent = `curl -H "Authorization: Bearer <访问令牌>" ${window.location.origin}/api/status`;
  try {
    const data = await api('/system');
    if (session !== state.session) return;
    renderSystem(data);
  } catch (error) {
    if (session !== state.session) return;
    $('system-grid').replaceChildren(errorRow(error));
  } finally {
    if (session === state.session && state.view === 'system') scheduleView('system', 10000, refreshSystem);
  }
}
$('system-refresh').addEventListener('click', () => refreshSystem());
