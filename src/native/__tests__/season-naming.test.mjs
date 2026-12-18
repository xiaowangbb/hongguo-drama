import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const {
  parseSeasonFromTitle, seasonNumber, seasonDirectoryName,
  seasonEpisodeFilename, writeSeasonMetadata,
} = require('../season-naming.js');

test('从剧名解析季号，与 season-merger 的 RE_SEASON 对齐', () => {
  const cases = [
    ['全球躲猫猫：到底谁才是诡异啊！', 1],       // 无季号 → 第1季
    ['全球躲猫猫：到底谁才是诡异啊！第二季', 2],
    ['俺在韩国当欧巴：第2季', 2],
    ['某某剧第12季', 12],
    ['归墟第三部', 3],
    ['剑来 Season 2', 2],
    ['剑来 season3', 3],
    ['群穿大秦 S2', 2],
    ['大秦S4', 4],                                  // 尾部 S4
    ['某某剧 2024', 1],                             // 年份不是季号
    ['1080p修复版', 1],                             // 质量标记不是季号
    ['', 1],
    [null, 1],
  ];
  for (const [title, expected] of cases) {
    assert.equal(parseSeasonFromTitle(title), expected, `解析「${title}」应为 ${expected}`);
  }
});

test('季目录与文件名遵循 SxxEyyy 规范', () => {
  assert.equal(seasonDirectoryName(1), 'Season 1');
  assert.equal(seasonDirectoryName(2), 'Season 2');
  assert.equal(seasonNumber(0), 1);
  assert.equal(seasonNumber(null), 1);
  assert.equal(seasonEpisodeFilename(1, 1), 'S01E001.mp4');
  // 默认不拼接集标题（红果部分剧集把简介当标题返回，会生成错误长文件名）
  assert.equal(seasonEpisodeFilename(2, 13, '问心'), 'S02E013.mp4');
  assert.equal(seasonEpisodeFilename(1, 7, ''), 'S01E007.mp4');
  // 集数补零到 3 位
  assert.equal(seasonEpisodeFilename(1, 125), 'S01E125.mp4');
  // 去重后缀保留在扩展名前
  assert.equal(seasonEpisodeFilename(1, 1, '', '-a1b2c3d4'), 'S01E001-a1b2c3d4.mp4');
  // 显式要求时才拼接并整理集标题
  assert.equal(seasonEpisodeFilename(1, 2, '问:心/传', '', 255, { includeTitle: true }), 'S01E002 问·心·传.mp4');
  // 超长标题被截断且以 .mp4 结尾
  const long = seasonEpisodeFilename(1, 1, '很长的标题'.repeat(60), '', 255, { includeTitle: true });
  assert.ok(Buffer.byteLength(long, 'utf8') <= 255);
  assert.ok(long.startsWith('S01E001 '));
  assert.ok(long.endsWith('.mp4'));
});

test('writeSeasonMetadata 幂等写入 season.nfo 与季海报', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-season-meta-'));
  try {
    fs.writeFileSync(path.join(root, 'poster.jpg'), 'poster-bytes');
    fs.writeFileSync(path.join(root, 'tvshow.nfo'), '<tvshow><plot>简介内容</plot></tvshow>');
    const dir = writeSeasonMetadata({ seriesRoot: root, season: 2 });
    assert.equal(dir, path.join(root, 'Season 2'));
    const nfo = fs.readFileSync(path.join(dir, 'season.nfo'), 'utf8');
    assert.ok(nfo.includes('<season>2</season>'));
    assert.ok(nfo.includes('简介内容'));
    assert.ok(fs.existsSync(path.join(root, 'season02-poster.jpg')));
    assert.ok(fs.existsSync(path.join(dir, 'season02-poster.jpg')));
    // 二次调用不覆盖：改内容后应保持
    fs.writeFileSync(path.join(dir, 'season.nfo'), 'CUSTOM');
    writeSeasonMetadata({ seriesRoot: root, season: 2 });
    assert.equal(fs.readFileSync(path.join(dir, 'season.nfo'), 'utf8'), 'CUSTOM');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
