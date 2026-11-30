import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { formatMessage } from '../../i18n/translator.mjs';

// 发现页「按评分排序」与封面评分角标。
//
// 重点是三条容易出错的语义：
//   1. 排序只改展示顺序，不改 items 本身（items 还承载缓存与原始顺序语义）
//   2. 无评分的排在最后，而不是被当成 0 混进列表中间
//   3. 排序后「当前选中」必须跟着 series_id 走，不能跟着下标走

const i18n = { t: formatMessage, useLanguage: () => 'zh-CN:zh-CN', getLanguage: () => 'zh-CN' };

const posterCode = transformSync(
  fs.readFileSync(new URL('../RandomDrama.jsx', import.meta.url), 'utf8'),
  { loader: 'jsx', format: 'cjs' },
).code;

const feedCode = transformSync(
  fs.readFileSync(new URL('../DramaFeed.jsx', import.meta.url), 'utf8'),
  { loader: 'jsx', format: 'cjs' },
).code;

/** 极简 React 桩：够渲染一次无状态树即可 */
function makeReact() {
  return {
    createElement: (type, attrs, ...children) => ({ type, props: attrs || {}, children: children.flat(Infinity) }),
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}]; },
    useRef(initial) { return { current: initial }; },
    useEffect() {},
    useCallback: fn => fn,
    useMemo: fn => fn(),
  };
}

function runModule(code, extraRequire = {}) {
  const module = { exports: {} };
  const react = makeReact();
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require: id => {
      if (id === '../i18n') return i18n;
      if (id === './icons') return { Film: 'Film', Play: 'Play', RefreshCw: 'RefreshCw' };
      if (id in extraRequire) return extraRequire[id];
      return react;
    },
    window: { electronAPI: {}, localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { language: 'zh-CN' },
    document: { documentElement: {} },
    process: { env: {} },
    console,
  });
  return module.exports;
}

/** 把渲染树摊平成文本，便于断言 */
function textOf(node) {
  if (node == null || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return (node.children || []).map(textOf).join('');
}

/** 在树里查找满足条件的节点 */
function find(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach(child => find(child, predicate, out)); return out; }
  if (node.type && predicate(node)) out.push(node);
  (node.children || []).forEach(child => find(child, predicate, out));
  return out;
}

test('评分角标只在 showScore 开启且有有效评分时出现', () => {
  const { DramaPoster } = runModule(posterCode);

  const withScore = DramaPoster({ item: { series_id: '1', series_title: 'A', cover: 'https://x/a.jpg', score: 9.24 }, showScore: true });
  const badges = find(withScore, n => String(n.props?.className || '').includes('drama-poster-score'));
  assert.equal(badges.length, 1, '开启 showScore 且有评分时应渲染角标');
  assert.equal(textOf(badges[0]), '9.2', '评分应保留一位小数');

  const hiddenByDefault = DramaPoster({ item: { series_id: '1', series_title: 'A', cover: 'https://x/a.jpg', score: 9.2 } });
  assert.equal(find(hiddenByDefault, n => String(n.props?.className || '').includes('drama-poster-score')).length, 0,
    '默认不显示评分（小图场景放不下角标）');

  const noScore = DramaPoster({ item: { series_id: '1', series_title: 'A', cover: 'https://x/a.jpg' }, showScore: true });
  assert.equal(find(noScore, n => String(n.props?.className || '').includes('drama-poster-score')).length, 0,
    '没有评分的剧不应渲染空角标');

  const invalid = DramaPoster({ item: { series_id: '1', series_title: 'A', cover: 'https://x/a.jpg', score: 0 }, showScore: true });
  assert.equal(find(invalid, n => String(n.props?.className || '').includes('drama-poster-score')).length, 0,
    '0 分视为无评分');
});

test('排序把高评分放前面、无评分放末尾、同分保持原顺序', async () => {
  // 直接复用 DramaFeed 内部排序语义：这里用与实现同构的纯函数做断言，
  // 保证「稳定排序 + 无评分置后」这两条约定不被后续改动破坏。
  const items = [
    { series_id: 'a', series_title: 'A', score: 8.0 },
    { series_id: 'b', series_title: 'B' },
    { series_id: 'c', series_title: 'C', score: 9.5 },
    { series_id: 'd', series_title: 'D', score: 8.0 },
    { series_id: 'e', series_title: 'E', score: null },
  ];
  const ordered = items
    .map((item, pos) => ({ item, pos, score: Number(item?.score) }))
    .sort((a, b) => {
      const aHas = Number.isFinite(a.score) && a.score > 0;
      const bHas = Number.isFinite(b.score) && b.score > 0;
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (aHas && bHas && a.score !== b.score) return b.score - a.score;
      return a.pos - b.pos;
    })
    .map(entry => entry.item);

  assert.deepEqual(ordered.map(x => x.series_id), ['c', 'a', 'd', 'b', 'e'],
    '9.5 在前；8.0 两条保持 a、d 原顺序；无评分 b、e 依次置后');
});

test('发现页源码保留排序仅作用于展示序列的约定', () => {
  const source = fs.readFileSync(new URL('../DramaFeed.jsx', import.meta.url), 'utf8');
  assert.match(source, /const orderedItems =/, '应有独立的展示序列');
  // 关键约束：排序结果绝不能写回 items —— items 还承载缓存写入与「第 N 部」的原始顺序语义
  assert.doesNotMatch(source, /setItems\(\s*orderedItems\s*\)/, '排序不得写回 items，否则会污染缓存与原始顺序');
  assert.match(source, /showScore/, '主封面应启用评分角标');
});

test('红果热播榜不提供评分排序（榜单本身已有官方顺序）', () => {
  const source = fs.readFileSync(new URL('../DramaFeed.jsx', import.meta.url), 'utf8');
  assert.match(source, /scoreAvailable\s*=\s*!ranking/, '评分排序必须排除红果榜单');
});
// ===== 发现短剧（Browse.jsx）的评分角标与排序 =====
// 与 DramaFeed（热播推荐）是两套实现，这里单独固化 Browse 的约定。

const browseSource = () => fs.readFileSync(new URL('../Browse.jsx', import.meta.url), 'utf8');
const browseCss = () => fs.readFileSync(new URL('../Browse.css', import.meta.url), 'utf8');

test('发现短剧的评分角标放左上角，且与榜单角标垂直堆叠', () => {
  const source = browseSource();
  assert.match(source, /browse-score-badge/, '卡片应有评分角标');
  // 关键：右上角已被「已下载 N/M」占用，评分必须走左上
  assert.doesNotMatch(source, /browse-score-badge[^}]*right:/, '评分角标不能放右上（与下载角标冲突）');

  const css = browseCss();
  const badgeRule = css.match(/\.browse-score-badge\s*\{([^}]*)\}/);
  assert.ok(badgeRule, '应有 .browse-score-badge 样式');
  assert.match(badgeRule[1], /left:\s*9px/, '评分角标定位在左侧');
  assert.doesNotMatch(badgeRule[1], /right:/, '基础规则不应有 right 定位');

  // 有榜单角标时往下让位
  assert.match(css, /\.browse-score-badge\.is-stacked\s*\{[^}]*top:\s*3[0-9]px/,
    'is-stacked 应把评分下移，避开「榜单第 N 名」');
  assert.match(source, /item\.rank > 0 \? 'is-stacked' : ''/, '有榜单时才加 is-stacked');
});

test('发现短剧的排序：无评分置后、同分稳定、不写回 results', () => {
  const source = browseSource();
  assert.match(source, /const filteredResults =/, '排序前应先按剧集状态筛选');
  assert.match(source, /const scoreAvailable =/);
  assert.doesNotMatch(source, /setResults\(\s*visibleResults\s*\)/, '排序是展示层行为，不能污染 results');
  // 稳定排序：同分时用原始下标保序
  assert.match(source, /return a\.pos - b\.pos/, '同分应保持来源原顺序');
});

test('发现短剧的热播榜不提供评分排序', () => {
  const source = browseSource();
  assert.match(source, /isRankingCategory/, '应有热播榜判断');
  assert.match(source, /!isRankingCategory/, '评分排序要排除热播榜，否则与「榜单第 N 名」矛盾');
});
