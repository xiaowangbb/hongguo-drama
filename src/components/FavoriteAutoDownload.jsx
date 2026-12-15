import { t, useLanguage, getLanguage } from '../i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from './icons';

/**
 * 官方收藏夹自动下载机面板。
 *
 * 状态全部由主进程持有（基准、已处理集合、轮询定时器、开关设置），这里只做
 * 展示与触发。这样即使切走页面、组件卸载，自动下载仍然在跑。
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

  const announce = (result, { enabled: nextEnabled = null, reset = false } = {}) => {
    if (reset) { onToast?.('基准已重置，下次检测会重新建立'); return; }
    if (nextEnabled === false) { onToast?.('自动下载已关闭'); return; }
    if (result?.baseline) onToast?.(`已建立基准：${result.baselineCount} 部，之后新收藏会自动下载`);
    else if (Array.isArray(result?.added) && result.added.length) onToast?.(`检测到 ${result.added.length} 部新剧，已加入下载队列`);
    else if (result?.lastError) onToast?.(result.lastError, 'error');
    else if (nextEnabled === true) onToast?.('自动下载已开启，暂无新收藏');
    else onToast?.('已检测，暂无新收藏');
  };

  // 开关：主进程负责落盘设置、启停定时器，并在开启时立刻检测一次。
  const toggle = async next => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await window.electronAPI.favoriteAutoDownloadSetEnabled?.(next);
      if (!result || result.success === false) throw new Error(result?.error || '切换自动下载失败');
      apply(result);
      announce(result, { enabled: next });
    } catch (failure) {
      setError(failure.message || '切换自动下载失败');
    } finally { setBusy(false); }
  };

  const checkNow = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await window.electronAPI.favoriteAutoDownloadCheck?.({ force: true });
      if (result && result.success === false) throw new Error(result.error || '检测失败');
      if (result) apply(result);
      announce(result);
    } catch (failure) {
      setError(failure.message || '检测失败');
    } finally { setBusy(false); }
  };

  const reset = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await window.electronAPI.favoriteAutoDownloadReset?.();
      if (result && result.success === false) throw new Error(result.error || '重置失败');
      if (result) apply(result);
      announce(result, { reset: true });
    } catch (failure) {
      setError(failure.message || '重置失败');
    } finally { setBusy(false); }
  };

  const enabled = state?.enabled === true;
  const running = enabled && state?.polling === true;
  const lastCheck = state?.lastCheckAt
    ? new Date(state.lastCheckAt).toLocaleString(getLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';

  return <section className="auto-dl" aria-label={t('收藏夹自动下载机')}>
    <header className="auto-dl-head">
      <div>
        <h3>{t('收藏夹自动下载机')}</h3>
        <p>{t('以本次启动首次读到的官方收藏为基准，之后每 {0} 分钟比对一次；发现新收藏自动整部下载。', [state?.intervalMinutes || 10])}</p>
      </div>
      <div className="auto-dl-controls">
        <span className={`auto-dl-state ${running && signedIn ? 'is-on' : 'is-off'}`}>
          {t(!enabled ? '已停止' : (!signedIn ? '等待登录' : '运行中'))}
        </span>
        <label className={`auto-dl-switch ${busy || state === null || (!signedIn && !enabled) ? 'is-disabled' : ''}`} title={t(!signedIn && !enabled ? '需要先登录红果账号才能读取官方收藏夹。' : '自动下载开关')}>
          <input
            type="checkbox"
            role="switch"
            aria-label={t('自动下载开关')}
            checked={enabled}
            disabled={busy || state === null || (!signedIn && !enabled)}
            onChange={event => toggle(event.target.checked)}
          />
          <span className="auto-dl-switch-track" aria-hidden="true"><span className="auto-dl-switch-thumb" /></span>
          <span className="auto-dl-switch-label">{t('自动下载')}</span>
        </label>
      </div>
    </header>

    {!signedIn && <p className="auto-dl-hint">{t('需要先登录红果账号才能读取官方收藏夹。')}</p>}

    <dl className="auto-dl-stats">
      <div>
        <dt>{t('基准')}</dt>
        <dd>{state?.ready ? t('{0} 部', [state.baselineCount]) : t('未建立')}</dd>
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
      <button className="btn btn-outline btn-sm" type="button" disabled={busy || !signedIn} onClick={checkNow}>
        <RefreshCw size={14} />{t(busy ? '检测中…' : '立即检测')}
      </button>
      {state?.ready && <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={reset} title={t('清空基准，下次检测重新建立；不会删除已下载的剧')}>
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
