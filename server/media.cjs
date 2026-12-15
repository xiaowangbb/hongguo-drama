const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const axios = require('axios');
const hongguo = require('../src/native/hongguo');
const { webMediaRequestOptions, isPublicMediaUrl } = require('../src/native/web-media-guard');
const { fakeIpRequestOptions } = require('../src/native/local-dns');
const { remuxHls } = require('../src/native/hls-media');
const { meetsDownloadQuality } = require('../src/native/download-quality');
const { readMergeInfo } = require('../src/native/merge-plan');
const { runMerge, stopMergeChildren, publishMergedOutput } = require('../src/native/merge-runner');
const { convertBytevc2 } = require('../src/native/bytevc2');
const { fail, seriesId } = require('./storage.cjs');
const { throwIfAborted } = require('../src/native/request-signal');
const { localMediaEnv } = require('../src/native/child-env');
const MAX_BYTES = 1024 * 1024 * 1024;
const tools = { ffmpeg: process.env.FFMPEG_PATH || '/usr/local/bin/ffmpeg', ffprobe: process.env.FFPROBE_PATH || '/usr/local/bin/ffprobe', librempeg: process.env.LIBREMPEG_PATH || '/usr/local/bin/librempeg' };
function run(executable, args, signal, timeout = 60000) {
  return new Promise((resolve, reject) => execFile(executable, args, { signal, timeout, maxBuffer: 4 * 1024 * 1024, env: localMediaEnv() }, (error, stdout, stderr) => {
    if (error) reject(fail(signal?.aborted ? '任务已取消' : `媒体工具执行失败（${typeof error.code === 'number' ? error.code : error.code || '未知'}）`));
    else resolve({ stdout, stderr });
  }));
}
async function probe(_executable, file, task, signal) {
  const result = await run(tools.ffprobe, ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_data_hash', 'sha256', '-show_streams', '-show_format', '-of', 'json', file], signal, 30000);
  try { return readMergeInfo(JSON.parse(result.stdout)); } catch { throw fail('视频元数据无效'); }
}
async function verify(file, quality, signal, expectedDuration = 0) {
  const info = await probe(tools.ffprobe, file, null, signal);
  if (!info || ![info.duration, info.w, info.h].every(value => Number.isFinite(value) && value > 0)) throw fail('视频缺少有效时长或尺寸');
  if (!meetsDownloadQuality({ width: info.w, height: info.h }, quality)) throw fail(`实际视频不满足 ${quality}，未自动降级`);
  if (expectedDuration && info.duration < expectedDuration - Math.max(1, expectedDuration * 0.01)) throw fail('视频时长不完整');
  const result = await run(tools.ffmpeg, ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', 'file,pipe', '-threads', '2', '-i', file, '-t', '3', '-f', 'null', '-'], signal, 30000);
  if (result.stderr.trim()) throw fail('视频解码检查失败');
  return info;
}
// 下载期的域名白名单。红果官方走固定白名单；
// 第三方来源各自用不同的 CDN，且实际取流域名不在来源脚本的 manifest.hosts 里
// （那里写的是站点域名，不是 CDN 域名），因此改用通用的公网地址校验
// （fakeIpRequestOptions）——它同样拒绝私网地址，只是不限域名。
const OFFICIAL_CDN = ['qznovelvod.com', 'fqnovelvod.com', 'douyinvod.com', 'idouyinvod.com', 'bytecdn.cn', 'bytecdn.com', 'ibytedtos.com', 'bdcgslb.com'];

function allowedHost(url, domains) {
  return domains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
}
function safeHttps(url) {
  return url.protocol === 'https:' && !url.username && !url.password && (!url.port || url.port === '443');
}
function mediaGuard(value, domains = OFFICIAL_CDN) {
  const url = new URL(value);
  if (!safeHttps(url) || !allowedHost(url, domains)) throw fail('片源不属于允许的 HTTPS CDN');
  const guarded = webMediaRequestOptions(value);
  const redirect = guarded.beforeRedirect;
  return { ...guarded, proxy: false, beforeRedirect(options, response, request) {
    const target = new URL(response.headers.location, request.url);
    // 官方 CDN 会把少量分集 302 到镜像域（如 *.free-lbv6.idouyinvod.com）。
    // 初始取流地址仍必须在官方白名单；跳转目标除白名单外，额外放行
    // 「HTTPS 443 + 公网地址」的本地 CDN 镜像（webMediaRequestOptions 的
    // lookup 仍会锁定解析结果在公网，防止私网 SSRF 与 DNS rebinding）。
    if (!safeHttps(target) || (!allowedHost(target, domains) && !isPublicMediaUrl(target.href))) throw fail('片源不属于允许的 HTTPS CDN');
    redirect(options, response, request);
  } };
}

/** 第三方来源的取流地址：只校验指向公网，不限域名。 */
function openMediaGuard(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw fail('片源地址无效');
  const guarded = fakeIpRequestOptions(value);
  const redirect = guarded.beforeRedirect;
  return { ...guarded, proxy: false, beforeRedirect(options, response, request) { openMediaGuard(new URL(response.headers.location, request.url).href); redirect(options, response, request); } };
}

/** 按剧集来源挑选下载期的地址校验方式。 */
function guardFor(seriesId, value) {
  return String(seriesId || '').startsWith('module:') ? openMediaGuard(value) : mediaGuard(value);
}
async function series(id) {
  const result = await hongguo.fetchEpisodeList(seriesId(id), { deadline: Date.now() + 25000 });
  const seen = new Set();
  if (String(result.series_id) !== id || !Array.isArray(result.episodes) || !result.episodes.length || result.episodes.length > 1000) throw fail('剧集目录无效', 502);
  const episodes = result.episodes.map((episode, index) => {
    const vid = seriesId(String(episode.vid));
    if (seen.has(vid) || Number(episode.vid_index) !== index + 1 || episode.series_id && String(episode.series_id) !== id || episode.locked) throw fail('分集身份、编号或权限校验失败', 502);
    seen.add(vid); return { vid, vid_index: index + 1, title: String(episode.title || '') };
  });
  if (Number(result.total) && Number(result.total) !== episodes.length) throw fail('剧集目录不完整', 502);
  return { series_id: id, series_title: String(result.series_title || '未命名短剧'), cover: String(result.cover || ''), total: episodes.length, episodes };
}
async function download(task, store, signal, update) {
  throwIfAborted(signal);
  const destination = store.output(task);
  if (fs.existsSync(destination)) { await verify(destination, task.quality, signal); return; }
  const detail = await series(task.seriesId);
  if (!detail.episodes.some(item => item.vid === task.vid && item.vid_index === task.episodeIndex)) throw fail('分集目录已改变，请重新选集');
  throwIfAborted(signal);
  const info = await hongguo.fetchPlayUrlSingle(task.vid, task.seriesId, { quality: task.quality, signal });
  throwIfAborted(signal);
  if (!info?.url || info.locked || info.vid !== task.vid) throw Object.assign(fail(info?.error || '未取得完整可用片源'), { code: info?.code, sources: info?.sources });
  const work = fs.mkdtempSync(path.join(store.directory(task), '.download-'));
  const input = path.join(work, 'input.mp4'), output = path.join(work, 'output.mp4');
  try {
    // HLS（m3u8）片源交给 ffmpeg 拉流转封装；直链 mp4 走原来的流式下载。
    if (info.format === 'hls' || /\.m3u8(\?|$)/i.test(String(info.url || ''))) {
      await remuxHls({
        url: info.url, output, ffmpeg: tools.ffmpeg, signal,
        headers: { 'User-Agent': info.userAgent || hongguo.UA, ...(info.referer ? { Referer: info.referer } : {}) },
        allowFakeIp: String(task.seriesId || '').startsWith('module:'),
        useProxy: false,
        tempCapacityBytes: MAX_BYTES,
        onProgress: ratio => update(Math.min(90, Math.floor(ratio * 90))),
      });
      update(96);
      const actualHls = await verify(output, task.quality, signal, 0);
      if (info.width && info.height && (actualHls.w !== Number(info.width) || actualHls.h !== Number(info.height))) throw fail('实际画面尺寸与片源不一致');
      signal.throwIfAborted();
      publishMergedOutput(output, destination);
      return;
    }
    let response;
    try {
      response = await axios.get(info.url, { ...guardFor(task.seriesId, info.url), responseType: 'stream', timeout: 60000, signal,
        headers: { 'User-Agent': info.userAgent || hongguo.UA, 'Accept-Encoding': 'identity', ...(info.referer ? { Referer: info.referer } : {}) } });
    } catch (error) {
      // Non-2xx stream responses are rejected with the unconsumed stream still open; destroy it before rethrowing.
      if (error?.response?.data && typeof error.response.data.destroy === 'function') error.response.data.destroy();
      throw error;
    }
    const size = Number(response.headers['content-length']);
    if (response.status !== 200 || /text\/|json/i.test(response.headers['content-type'] || '') || size > MAX_BYTES) { response.data.destroy(); throw fail('片源响应不是完整视频或超过 1 GiB 上限'); }
    let received = 0;
    const meter = new Transform({ transform(chunk, encoding, callback) { received += chunk.length; if (received > MAX_BYTES) callback(fail('视频超过 1 GiB 上限')); else { update(size > 0 ? Math.min(75, Math.floor(received / size * 75)) : 0); callback(null, chunk); } } });
    await pipeline(response.data, meter, fs.createWriteStream(input, { flags: 'wx', mode: 0o600 }), { signal });
    if (!received || size > 0 && received !== size) throw fail('视频传输不完整');
    const key = info.contentKey || (info.spadeA ? hongguo.deriveKey(info.spadeA)?.toString('hex') : null);
    if ((info.spadeA && !key) || (key && !/^[a-f\d]{32}$/i.test(key))) throw fail('解密信息无效');
    if (info.codec === 'bytevc2') await convertBytevc2({ executable: tools.librempeg, input, output, contentKey: key, duration: info.duration, signal, maxBytes: MAX_BYTES, onProgress: seconds => update(75 + Math.floor(Math.min(1, seconds / info.duration) * 20)) });
    else if (key) await run(tools.ffmpeg, ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', 'file,pipe', '-decryption_key', key, '-i', input, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', output], signal, 120000);
    else fs.renameSync(input, output);
    update(96);
    const actual = await verify(output, task.quality, signal, Number(info.duration) || 0);
    if (info.width && info.height && (actual.w !== Number(info.width) || actual.h !== Number(info.height))) throw fail('实际画面尺寸与片源不一致');
    signal.throwIfAborted(); store.output(task);
    publishMergedOutput(output, destination);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
async function merge(task, store, signal, update) {
  const inputs = task.taskIds.map(id => store.get(id)).sort((a, b) => a.episodeIndex - b.episodeIndex);
  const ordered = inputs.map(input => {
    if (input.type !== 'download' || input.status !== 'completed' || input.seriesId !== task.seriesId) throw fail('只能合并同剧已完成的下载');
    return { path: store.output(input), vid_index: input.episodeIndex };
  });
  const infos = [];
  for (let i = 0; i < ordered.length; i++) infos.push(await verify(ordered[i].path, inputs[i].quality, signal));
  const duration = infos.reduce((sum, info) => sum + info.duration, 0);
  const output = store.output(task);
  if (fs.existsSync(output)) { await verify(output, 'auto', signal, duration); return; }
  const staging = fs.mkdtempSync(path.join(store.directory(task), '.download-'));
  const job = { ...task, output: path.join(staging, 'merged.mp4'), startTime: Date.now(), totalBytes: ordered.reduce((sum, item) => sum + fs.statSync(item.path).size, 0) };
  const abort = () => { job.cancelled = true; stopMergeChildren(job); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    await runMerge({ task: job, ordered, outDir: store.directory(task), ffmpegPath: tools.ffmpeg, ffprobePath: tools.ffprobe, precheckedInfos: infos,
      probe, pickEncoder: async () => 'libx264', compatible: true, update: () => update(Math.min(98, job.progress || 0)) });
    await verify(job.output, 'auto', signal, duration);
    signal.throwIfAborted(); store.output(task);
    publishMergedOutput(job.output, output);
  } finally { signal.removeEventListener('abort', abort); fs.rmSync(staging, { recursive: true, force: true }); }
}
module.exports = { series, download, merge, verify, mediaGuard, guardFor, openMediaGuard, tools };
