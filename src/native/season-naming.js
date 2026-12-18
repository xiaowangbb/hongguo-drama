// 分季命名规则：与 NAS 上的 season-merger（app/naming.py + merger.py）对齐。
// 目标：下载器直接产出 season-merger 的规范化结构，单季剧无需后期再处理。
//   剧根/Season N/SxxEyyy.mp4 + season.nfo + seasonNN-poster.jpg
// 桌面端 main.js 与 Docker 端 server 共用本模块，保证两端命名一致。
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const CN_NUM = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function cnToInt(value) {
  const s = String(value == null ? '' : value).trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (s === '十') return 10;
  if (s.includes('十')) {
    const parts = s.split('十');
    const tens = parts[0] ? (CN_NUM[parts[0]] || 1) : 1;
    const ones = parts[1] ? (CN_NUM[parts[1]] || 0) : 0;
    return tens * 10 + ones;
  }
  return CN_NUM[s] || null;
}

// 对齐 season-merger 的 RE_SEASON：季号标记必须在剧名末尾。
// 第二季 / 第2部 / Season 2 / S2（位于结尾）→ 季号；解析不到默认 1。
const RE_SEASON = /(?:第\s*([0-9一二三四五六七八九十百]+)\s*[季部]+|[Ss]eason\s*([0-9]+)|(?<![A-Za-z])S([0-9]+)(?![0-9]))\s*$/i;

function parseSeasonFromTitle(title) {
  const text = String(title == null ? '' : title).trim();
  const m = RE_SEASON.exec(text);
  if (!m) return 1;
  const raw = m[1] || m[2] || m[3];
  const n = cnToInt(raw);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

function seasonNumber(season) {
  const n = parseInt(season, 10);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

function seasonDirectoryName(season) {
  return `Season ${seasonNumber(season)}`;
}

function truncateNameBytes(value, maxBytes) {
  const text = String(value == null ? '' : value);
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return '';
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let used = 0, out = '';
  for (const ch of text) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (used + size > maxBytes) break;
    used += size;
    out += ch;
  }
  return out;
}

/** 把集标题整理成可作文件名后缀的片段（对齐 season-merger 的 tidy_title）。 */
function tidyEpisodeTitle(raw) {
  let s = String(raw == null ? '' : raw).trim();
  s = s.split(/[#_]/, 1)[0].trim();
  s = s.replace(/[\\/:*?"<>|「」『』]/g, '·');
  s = s.replace(/^[。!！?？，,、~～\-—·\s]+|[。!！?？，,、~～\-—·\s]+$/g, '');
  return s.slice(0, 60).trim();
}

/**
 * 生成 season-merger 规范的分集文件名：S01E001.mp4。
 * 默认只输出 SxxEyyy 前缀，不再拼接集标题——红果部分剧集把整段剧集简介当作
 * 分集标题返回，拼进文件名会得到又长又错的名称。需要标题时显式传 includeTitle。
 */
function seasonEpisodeFilename(season, episodeIndex, episodeTitle = '', suffix = '', maxBytes = 255, { includeTitle = false } = {}) {
  const s = seasonNumber(season);
  const idx = Math.max(0, parseInt(episodeIndex, 10) || 0);
  const prefix = `S${String(s).padStart(2, '0')}E${String(idx).padStart(3, '0')}`;
  const ext = '.mp4';
  const tail = `${suffix}${ext}`;
  const title = includeTitle ? tidyEpisodeTitle(episodeTitle) : '';
  if (!title) return `${prefix}${tail}`;
  const budget = maxBytes - Buffer.byteLength(`${prefix} ${tail}`, 'utf8') - 4;
  const trimmed = truncateNameBytes(title, Math.max(0, budget)).replace(/[. ]+$/g, '');
  return trimmed ? `${prefix} ${trimmed}${tail}` : `${prefix}${tail}`;
}

function nfoTagText(text, tag) {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(String(text || ''));
  return m ? m[1].trim() : '';
}

function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * 写入季级元数据，使单季剧下载完即为 season-merger 规范结构：
 *   Season N/season.nfo + 剧根与季目录各一份 seasonNN-poster.jpg
 * 幂等：已存在的文件不覆盖。返回季目录绝对路径。
 */
function writeSeasonMetadata({ seriesRoot, season, plot = '' }) {
  const s = seasonNumber(season);
  const seasonDir = path.join(seriesRoot, seasonDirectoryName(s));
  fs.mkdirSync(seasonDir, { recursive: true });

  const nfo = path.join(seasonDir, 'season.nfo');
  if (!fs.existsSync(nfo)) {
    let desc = plot;
    if (!desc) {
      try { desc = nfoTagText(fs.readFileSync(path.join(seriesRoot, 'tvshow.nfo'), 'utf8'), 'plot'); }
      catch (_) { desc = ''; }
    }
    fs.writeFileSync(nfo,
      '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<season>\n'
      + `  <season>${s}</season>\n`
      + `  <title>第 ${s} 季</title>\n`
      + `  <plot>${xmlEscape(desc)}</plot>\n`
      + '</season>\n', 'utf8');
  }

  const posterName = `season${String(s).padStart(2, '0')}-poster.jpg`;
  const src = path.join(seriesRoot, 'poster.jpg');
  try {
    if (fs.existsSync(src)) {
      for (const dst of [path.join(seriesRoot, posterName), path.join(seasonDir, posterName)]) {
        if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
      }
    }
  } catch (_) { /* 海报缺失不影响视频 */ }
  return seasonDir;
}

module.exports = {
  parseSeasonFromTitle, seasonNumber, seasonDirectoryName,
  seasonEpisodeFilename, tidyEpisodeTitle, truncateNameBytes, writeSeasonMetadata,
};
