// 服务端命名规则：与桌面端 main.js / nas-export.js 对齐。
//
// 桌面端目录与文件名：
//   根目录/红果短剧/<净化剧名>-<sha256(剧号)前12位>/
//     tvshow.nfo / 简介.txt / poster.<ext>
//     <按 name_format 模板渲染的分集文件名>.mp4
// 默认模板取用户桌面端实际使用的「集数 标题」→「001 第1集.mp4」，
// 与 NAS 里已有的库保持一致；可用环境变量 NAME_FORMAT 覆盖。
const path = require('node:path');
const crypto = require('node:crypto');

const NAME_MAX_BYTES = 255;
const NAME_SUFFIX_RESERVE = 32;
const OFFICIAL_SOURCE_FOLDER = '红果短剧';
const DEFAULT_NAME_FORMAT = '集数 标题';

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

/** 净化文件夹名（与桌面端 sanitizeFolderName 一致）。 */
function sanitizeFolderName(name) {
  let cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/^ +/, '');
  const chars = Array.from(cleaned);
  if (chars.length > 80) cleaned = chars.slice(0, 80).join('');
  cleaned = truncateNameBytes(cleaned, 200);
  cleaned = cleaned.replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(cleaned)) {
    cleaned = `_${cleaned}`.replace(/[. ]+$/g, '');
  }
  return cleaned;
}

/** 只截主体，保留尾部（集号等）与扩展名（与桌面端 fitFileName 一致）。 */
function fitFileName(head, tail = '', extension = '.mp4', reserve = NAME_SUFFIX_RESERVE) {
  const suffix = `${tail}${extension}`;
  const budget = NAME_MAX_BYTES - Buffer.byteLength(suffix, 'utf8') - Math.max(0, reserve);
  const body = truncateNameBytes(String(head == null ? '' : head), budget).replace(/[. ]+$/g, '');
  return `${body}${suffix}`;
}

/** 按命名模板渲染分集名（不含扩展名）；模板无效时返回 null。 */
function renderName(format, seriesTitle, vidIndex, epTitle) {
  const fmt = String(format || '').trim();
  if (!fmt) return null;
  const vars = {
    series_title: String(seriesTitle || '').trim(),
    vid_index: String(vidIndex).padStart(3, '0'),
    ep_title: String(epTitle || '').trim(),
  };
  const zhMap = { 剧名: 'series_title', 集数: 'vid_index', 标题: 'ep_title' };
  const name = fmt
    .replace(/剧名|集数|标题/g, word => zhMap[word] || word)
    .replace(/([A-Za-z]+(?:_[A-Za-z]+)*)/g, token => (vars[token] !== undefined ? (vars[token] || '') : token))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return name || null;
}

/** 桌面端 uniqueEpisodeFilename：模板没写集数时自动补「_第N集」。 */
function episodeFilename({ nameFormat = DEFAULT_NAME_FORMAT, seriesTitle, episode }) {
  const index = String(episode.vid_index ?? episode.vidIndex ?? 0).padStart(3, '0');
  const format = String(nameFormat || DEFAULT_NAME_FORMAT);
  const title = sanitizeFolderName(seriesTitle) || '未命名短剧';
  const rendered = renderName(format, title, episode.vid_index ?? episode.vidIndex, episode.title) || title;
  const tail = `${/集数|vid_index/.test(format) ? '' : `_第${index}集`}${episode.suffix || ''}`;
  return fitFileName(rendered, tail);
}

/** 剧集目录名：净化剧名 + '-' + sha256(剧号) 前 12 位（与桌面端 seriesDownloadDir 一致）。 */
function seriesFolderName(seriesId, seriesTitle) {
  const title = sanitizeFolderName(seriesTitle) || '未命名短剧';
  const suffix = crypto.createHash('sha256').update(String(seriesId)).digest('hex').slice(0, 12);
  return `${title}-${suffix}`;
}

/**
 * 剧集目录。sourceFolder 为空时落到「红果短剧」子目录（桌面端行为），
 * 第三方来源沿用各自子目录名。
 */
function seriesDirectory(root, sourceFolder, seriesId, seriesTitle) {
  const folder = sanitizeFolderName(sourceFolder) || OFFICIAL_SOURCE_FOLDER;
  return path.join(root, folder, seriesFolderName(seriesId, seriesTitle));
}

/**
 * 写入与桌面端下载时相同的剧集资料：tvshow.nfo、简介.txt、poster.<ext>。
 * 复用桌面端的 nas-export 实现，保证字段与文件格式一致；失败只记日志，
 * 不阻塞视频下载。
 */
async function ensureSeriesMetadata(storage, { seriesId, seriesTitle, cover }, { log = () => {} } = {}) {
  const directory = storage.directory({ seriesId, seriesTitle });
  try {
    const { prepareNasExport } = require('../src/native/nas-export');
    const title = sanitizeFolderName(seriesTitle) || '未命名短剧';
    const result = await prepareNasExport({
      root: directory,
      folderName: title,
      series: { series_id: String(seriesId), series_title: String(seriesTitle || '未命名短剧'), cover: cover || '' },
    });
    if (result.warnings?.length) log(`[Metadata] ${title}：${result.warnings.join('；')}`);
  } catch (error) {
    log(`[Metadata] ${seriesTitle || seriesId} 资料写入跳过：${String(error?.message || error)}`);
  }
}

module.exports = {
  DEFAULT_NAME_FORMAT,
  OFFICIAL_SOURCE_FOLDER,
  NAME_MAX_BYTES,
  sanitizeFolderName,
  fitFileName,
  renderName,
  episodeFilename,
  seriesFolderName,
  seriesDirectory,
  ensureSeriesMetadata,
  truncateNameBytes,
};
