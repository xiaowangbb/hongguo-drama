import { t, useLanguage, getLanguage } from '../i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Play, X } from './icons';

/**
 * 官方收藏夹自动下载机面板。
 *
 * 状态全部由主进程持有（基准、已处理集合、轮询定时器），这里只做展示与
 * 触发。这样即使切走页面、组件卸载，自动下载仍然在跑。
 */
export default function FavoriteAutoDownload({ active = true, signedIn = false, onToast }) {
  useLanguage();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);

  const apply = useCallback(payload => {
    if (!payload) return;
    setState(payload);
  }, []);

  const loadState = useCallback(async () => {
    const version = ++request.current;
    try {
      const result = await window.electronAPI.favoriteAutoDownloadStatus?.();
      if (version !== request.current) return;
      if (result?.success) apply(result);
    } catch (_) { /* 状态读取失败不打扰用户 */ }
  }, [apply]);

  useEffect(() => {
    if (!active) return;
    loadState();
  }, [active, loadState]);

  // 主进程每轮检测完都会推送一次状态，比前端轮询更及时。
  useEffect(() => window.electronAPI.onFavoriteAutoDownloadStatus?.(payload => {
    if (active) apply(payload);
  }), [active, apply]);

  const run = async (action, label) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await action();
      if (result && result.success === false) throw new Error(result.error || `${label}失败`);
      if (result) apply(result);
      if (result?.baseline) onToast?.(`已建立基准：${result.baselineCount} 部，之后新收藏会自动下载`);
      else if (Array.isArray(result?.added) && result.added.length) onToast?.(`检测到 ${result.added.length} 部新剧，已加入下载队列`);
      else onToast?.('已检测，暂无新收藏');
      return result;
    } catch (failure) {
      setError(failure.message || `${label}失败`);
    } finally { setBusy(false); }
  };

  const start = () => run(() => window.electronAPI.favoriteAutoDownloadStart?.(), '启动');
  const stop = () => run(() => window.electronAPI.favoriteAutoDownloadStop?.(), '停止');
  const checkNow = () => run(() => window.electronAPI.favoriteAutoDownloadCheck?.({ force: true }), '检测');
  const reset = () => run(() => window.electronAPI.favoriteAutoDownloadReset?.(), '重置');

  const polling = state?.polling === true;
  const ready = state?.ready === true;
  const lastCheck = state?.lastCheckAt
    ? new Date(state.lastCheckAt).toLocaleString(getLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';

  return <section className="auto-dl" aria-label={t('收藏夹自动下载机')}>
    <header className="auto-dl-head">
      <div>
        <h3>{t('收藏夹自动下载机')}</h3>
        <p>{t('以本次启动首次读到的官方收藏为基准，之后每 {0} 分钟比对一次；发现新收藏自动整部下载。', [state?.intervalMinutes || 10])}</p>
      </div>
      <span className={`auto-dl-state ${polling ? 'is-on' : 'is-off'}`}>
        {t(polling ? '运行中' : '已停止')}
      </span>
    </header>

    {!signedIn && <p className="auto-dl-hint">{t('需要先登录红果账号才能读取官方收藏夹。')}</p>}

    <dl className="auto-dl-stats">
      <div>
        <dt>{t('基准')}</dt>
        <dd>{ready ? t('{0} 部', [state.baselineCount]) : t('未建立')}</dd>
      </div>
      <div>
        <dt>{t('已自动下载')}</dt>
        <dd>{t('{0} 部', [state?.totalAutoDownloaded || 0])}</dd>
      </div>
      <div>
        <dt>{t('上次检测')}</dt>
        <dd>{lastCheck || t('尚未检测')}</dd>
      </div>
    </dl>

    <div className="auto-dl-actions">
      {polling
        ? <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={stop}>{t('停止监听')}</button>
        : <button className="btn btn-primary btn-sm" type="button" disabled={busy || !signedIn} onClick={start}>
            <Play size={14} />{t('启动监听')}
          </button>}
      <button className="btn btn-outline btn-sm" type="button" disabled={busy || !signedIn} onClick={checkNow}>
        <RefreshCw size={14} />{t(busy ? '检测中…' : '立即检测')}
      </button>
      {ready && <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={reset} title={t('清空基准，下次检测重新建立；不会删除已下载的剧')}>
        <X size={14} />{t('重置基准')}
      </button>}
    </div>

    {state?.lastError && <p className="auto-dl-error" role="alert">{t(state.lastError)}</p>}

    {Array.isArray(state?.lastAdded) && state.lastAdded.length > 0 && <div className="auto-dl-added">
      <h4>{t('最近自动下载')}</h4>
      <ul>{state.lastAdded.slice(0, 8).map(item => <li key={item.seriesId}>
        <strong>{item.title}</strong>
        <small>{t('{0} 集', [item.count])}</small>
      </li>)}</ul>
    </div>}

    {error && <p className="auto-dl-error" role="alert">{t(error)}</p>}
  </section>;
}
