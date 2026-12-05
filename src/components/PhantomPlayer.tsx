/* eslint-disable @typescript-eslint/no-unused-vars */
import { useEffect, useRef, useState } from 'react';
import Artplayer from 'artplayer';
import Hls from 'hls.js';
import { api, phantomProgressFromConflict } from '../services/api';
import { attachSegmentSkip } from '../services/segmentSkip';
import { usePlayerDialog } from './usePlayerDialog';
import { createArtplayerFullscreenControl, updateArtplayerFullscreenControl } from './artplayerFullscreenControl';
import type { MediaType } from '../types';

const AUTOPLAY_STORAGE_KEY = 'kinolike.phantom.autoplayNextEpisode';
type EpisodeAction = () => Promise<void> | void;
type Props = { episodeSeasons?: number[]; loadEpisodes?: (season: number) => Promise<{ episode: number; name: string }[]>; onSelectEpisode?: (season: number, episode: number) => Promise<void>; url: string; source?: 'phantom' | 'videohub' | 'rezka'; strictSource?: boolean; subtitleUrl?: string; subtitlesAuto?: boolean; title: string; episodeTitle?: string; poster?: string; resumeKey: string; tmdbId: number; imdbId?: string; mediaType: MediaType; season?: number; episode?: number; translationId?: string; onNextEpisode?: EpisodeAction; nextEpisodeLabel?: string; onClose: () => void };

// HLS manifests often report duration only after Artplayer's `ready` event.
// Keep this independent of the provider: both Phantom and VideoHUB use HLS.
export function canRestorePosition(position: number, duration: number) {
  return Number.isFinite(position) && position > 5
    && (!Number.isFinite(duration) || duration <= 0 || position < duration - 2);
}

export function isRefreshableHlsError(type: string, fatal: boolean) {
  return fatal && type === Hls.ErrorTypes.NETWORK_ERROR;
}

function restoreWhenMediaReady(player: Artplayer, position: number, isCurrent: () => boolean) {
  let restored = false;
  const restore = () => {
    if (restored || !isCurrent()) return;
    const video = player.video as HTMLVideoElement | undefined;
    if (!video || video.readyState < HTMLMediaElement.HAVE_METADATA) return;
    if (!canRestorePosition(position, Number(video.duration))) return;
    player.currentTime = position;
    restored = true;
  };
  const video = player.video as HTMLVideoElement | undefined;
  const events: (keyof HTMLMediaElementEventMap)[] = ['loadedmetadata', 'durationchange', 'canplay', 'playing'];
  events.forEach((event) => video?.addEventListener(event, restore));
  restore();
  return () => events.forEach((event) => video?.removeEventListener(event, restore));
}

// One Artplayer is retained while changing episodes. It prevents leaked HLS
// instances/listeners and keeps the modal stable between streams.
export function PhantomPlayer(props: Props) {
  const { url, source = 'phantom', subtitleUrl, subtitlesAuto = false, title, episodeTitle, poster, resumeKey, tmdbId, imdbId, mediaType, season, episode, translationId, onNextEpisode, nextEpisodeLabel, onClose } = props;
  const container = useRef<HTMLDivElement>(null); const playerRef = useRef<Artplayer | null>(null); const hlsRef = useRef<Hls | null>(null); const propsRef = useRef(props); propsRef.current = props;
  const activeKeyRef = useRef(''); const identityRef = useRef({ tmdbId, mediaType, season, episode, translationId, source, key: '', revision: 0, sessionId: '', claimToken: '', eventSequence: 0 }); const saveRef = useRef<(keepalive?: boolean) => Promise<void>>(async () => {}); const refreshStreamRef = useRef<(reason: string) => void>(() => {}); const switchingRef = useRef(false); const transitioningRef = useRef(false); const timerRef = useRef<number | null>(null); const autoplayNextRef = useRef(true); const segmentSkipRef = useRef<ReturnType<typeof attachSegmentSkip> | null>(null); const subtitleTrackRef = useRef<HTMLTrackElement | null>(null); const subtitleDelayRef = useRef(0); const ccEnabledRef = useRef(subtitlesAuto); const manualRetryRef = useRef<() => void>(() => {});
  const [error, setError] = useState(''); const [subtitleMessage, setSubtitleMessage] = useState(''); const [ccEnabled, setCcEnabled] = useState(subtitlesAuto); const [subtitleDelay, setSubtitleDelay] = useState(0); const [autoplayNext, setAutoplayNext] = useState(() => localStorage.getItem(AUTOPLAY_STORAGE_KEY) !== 'false'); const [qualityLevels, setQualityLevels] = useState<{ level: number; label: string }[]>([]); const [selectedQuality, setSelectedQuality] = useState(-1); const [nextPrompt, setNextPrompt] = useState(false); const [nextCountdown, setNextCountdown] = useState(10);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [aspectRatio, setAspectRatio] = useState<'default' | '16:9' | '4:3'>('default');
  const { dialogRef, menu, setMenu, visible, fullscreen, fullscreenFallback, iosFullscreen, iosRotated, toggleFullscreen } = usePlayerDialog(onClose, playerRef, Boolean(error) || nextPrompt);
  const fullscreenButtonRef = useRef<HTMLButtonElement | null>(null);
  const toggleFullscreenRef = useRef(toggleFullscreen);
  toggleFullscreenRef.current = toggleFullscreen;
  useEffect(() => updateArtplayerFullscreenControl(fullscreenButtonRef.current, fullscreen), [fullscreen]);
  const [menuSeason, setMenuSeason] = useState(season || 1);
  const [menuEpisodes, setMenuEpisodes] = useState<{ episode: number; name: string }[]>([]);
  const [episodeBusy, setEpisodeBusy] = useState(false);
  const [episodeError, setEpisodeError] = useState('');
  const [episodeLoadAttempt, setEpisodeLoadAttempt] = useState(0);
  const loadEpisodesRef = useRef(props.loadEpisodes);
  const selectEpisodeRef = useRef(props.onSelectEpisode);
  loadEpisodesRef.current = props.loadEpisodes;
  selectEpisodeRef.current = props.onSelectEpisode;
  useEffect(() => {
    if (menu !== 'episodes' || !loadEpisodesRef.current) return;
    let active = true;
    setEpisodeBusy(true);
    setEpisodeError('');
    setMenuEpisodes([]);
    void loadEpisodesRef.current(menuSeason).then(items => { if (active) setMenuEpisodes(items); }).catch(() => { if (active) setEpisodeError('Не удалось загрузить серии. Повторите попытку.'); }).finally(() => { if (active) setEpisodeBusy(false); });
    return () => { active = false; };
  }, [menu, menuSeason, resumeKey, episodeLoadAttempt]);
  const chooseEpisode = async (selectedEpisode: number) => {
    if (!selectEpisodeRef.current || episodeBusy || switchingRef.current) return;
    setEpisodeBusy(true);
    setEpisodeError('');
    try { await saveRef.current(); await selectEpisodeRef.current(menuSeason, selectedEpisode); setMenu(null); }
    catch (reason) { setEpisodeError(reason instanceof Error ? reason.message : 'Не удалось открыть серию'); }
    finally { setEpisodeBusy(false); }
  };
  const playbackKey = `${url}|${resumeKey}`;
  const clearNextTimer = () => { if (timerRef.current !== null) { window.clearInterval(timerRef.current); timerRef.current = null; } };
  useEffect(() => { autoplayNextRef.current = autoplayNext; localStorage.setItem(AUTOPLAY_STORAGE_KEY, String(autoplayNext)); }, [autoplayNext]);
  useEffect(() => { ccEnabledRef.current = ccEnabled; const track = subtitleTrackRef.current; if (track?.track) track.track.mode = ccEnabled ? 'showing' : 'disabled'; }, [ccEnabled]);
  useEffect(() => { subtitleDelayRef.current = subtitleDelay; const cues = subtitleTrackRef.current?.track?.cues; if (!cues) return; for (const cue of Array.from(cues)) { try { const original = Number((cue as VTTCue & { __kinolikeStart?: number }).__kinolikeStart ?? cue.startTime); const end = Number((cue as VTTCue & { __kinolikeEnd?: number }).__kinolikeEnd ?? cue.endTime); (cue as VTTCue & { __kinolikeStart?: number; __kinolikeEnd?: number }).__kinolikeStart = original; (cue as VTTCue & { __kinolikeEnd?: number }).__kinolikeEnd = end; cue.startTime = Math.max(0, original + subtitleDelay); cue.endTime = Math.max(0, end + subtitleDelay); } catch {} } }, [subtitleDelay]);

  useEffect(() => {
    if (!container.current) return;
    let disposed = false; let saveQueue = Promise.resolve(); let segmentSkip: ReturnType<typeof attachSegmentSkip> | null = null; let progressTimer: number | null = null;
    const destroyHls = () => { const hls = hlsRef.current; if (!hls) return; try { hls.destroy(); } catch {} hlsRef.current = null; };
    const createHls = (video: HTMLVideoElement, source: string) => {
      destroyHls();
      if (video.canPlayType('application/vnd.apple.mpegurl') || video.canPlayType('application/x-mpegURL')) { video.src = source; return; }
      if (!Hls.isSupported()) throw new Error('Этот браузер не поддерживает HLS');
      let networkRecoveries = 0; let mediaRecoveries = 0;
      const hls = new Hls({ maxBufferLength: 30, maxMaxBufferLength: 90, enableWorker: true }); hlsRef.current = hls; hls.loadSource(source); hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => { networkRecoveries = 0; mediaRecoveries = 0; const seen = new Set<string>(); const levels = hls.levels.flatMap((level, index) => { const label = level.height ? `${level.height}p` : level.width ? `${level.width}×${level.height}` : ''; if (!label || seen.has(label)) return []; seen.add(label); return [{ level: index, label }]; }); if (!disposed) { setQualityLevels(levels); setSelectedQuality(-1); } });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => { if (!disposed && hls.currentLevel !== -1) setSelectedQuality(Number(data.level)); });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        console.warn('[Online HLS]', {
          fatal: data.fatal, type: data.type, details: data.details,
          responseCode: data.response?.code, reason: data.reason,
          mediaType: propsRef.current.mediaType, season: propsRef.current.season, episode: propsRef.current.episode,
        });
        if (!data.fatal) return;
        if (isRefreshableHlsError(data.type, data.fatal) && networkRecoveries++ < 1) {
          console.info(`[Online HLS] reconnecting after network error (${networkRecoveries}/2)`);
          hls.startLoad();
          return;
        }
        if (isRefreshableHlsError(data.type, data.fatal)) {
          // Provider playlists/tokens can expire independently of KinoLike's
          // opaque reference. Retrying the old URL cannot recover that case.
          refreshStreamRef.current(`HLS network error: ${data.response?.code || data.details || 'unknown'}`);
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries++ < 1) {
          console.info('[Online HLS] recovering media error (1/1)');
          hls.recoverMediaError();
          return;
        }
        if (!disposed) setError('Не удалось загрузить онлайн-поток');
      });
    };
    const queueSave = (keepalive = false, eventKind: 'claim' | 'progress' | 'pause' | 'seek' | 'ended' | 'stop' = 'progress') => {
      if (transitioningRef.current) return saveQueue;
      const player = playerRef.current; const identity = { ...identityRef.current }; if (!player) return saveQueue;
      const position = Number(player.currentTime || 0); const duration = Number(player.duration || 0); if (!Number.isFinite(position) || !Number.isFinite(duration) || position <= 5 || duration <= 0) return saveQueue;
      saveQueue = saveQueue.then(async () => { try { const current = identityRef.current; if (current.key !== identity.key || !current.claimToken) return; const eventSequence = current.eventSequence + 1; const saved = await api.streaming.savePhantomProgress({ tmdbId: identity.tmdbId, mediaType: identity.mediaType, ...(identity.mediaType === 'tv' ? { season: identity.season, episode: identity.episode } : {}), position, duration, baseRevision: current.revision, sessionId: current.sessionId, claimToken: current.claimToken, eventSequence, eventId: `${current.sessionId}:${eventSequence}`, eventKind, source: identity.source, ...(identity.translationId ? { translationId: identity.translationId } : {}) }, keepalive); if (identityRef.current.key === identity.key) identityRef.current = { ...identityRef.current, revision: saved.revision, eventSequence }; } catch (reason) { const latest = phantomProgressFromConflict(reason); if (latest && identityRef.current.key === identity.key) { identityRef.current = { ...identityRef.current, revision: latest.revision }; console.info('[Phantom] Прогресс обновлён в другой сессии; автоматическое сохранение отброшено'); } else console.warn('[Phantom] Не удалось сохранить прогресс:', reason); } }); return saveQueue;
    };
    saveRef.current = async (keepalive = false) => { await queueSave(keepalive); };
    const initial = propsRef.current; const initialKey = `${initial.url}|${initial.resumeKey}`; const sessionId = `online-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`; identityRef.current = { tmdbId: initial.tmdbId, mediaType: initial.mediaType, season: initial.season, episode: initial.episode, translationId: initial.translationId, source: initial.source || 'phantom', key: initialKey, revision: 0, sessionId, claimToken: '', eventSequence: 0 }; activeKeyRef.current = initialKey;
    void api.streaming.claimPhantomProgress({ tmdbId: initial.tmdbId, mediaType: initial.mediaType, ...(initial.mediaType === 'tv' ? { season: initial.season, episode: initial.episode } : {}), sessionId, requestId: `open-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}` }).then(({ claimToken }) => { if (identityRef.current.key === initialKey && identityRef.current.sessionId === sessionId) identityRef.current = { ...identityRef.current, claimToken }; }).catch((reason) => !disposed && console.warn('[Phantom] Не удалось получить ownership:', reason));
    const player = new Artplayer({ container: container.current, url: initial.url, type: 'm3u8', poster: initial.poster, autoplay: false, setting: false, playbackRate: false, fullscreen: false, fullscreenWeb: false, pip: true, hotkey: true, playsInline: true, mutex: true, backdrop: true, theme: '#e50935', customType: { m3u8: createHls }, controls: [createArtplayerFullscreenControl(() => void toggleFullscreenRef.current(), button => { fullscreenButtonRef.current = button; })],
    }); playerRef.current = player;
    // A device lock can leave an HLS element with a valid-looking `src`, but
    // with its loader/decoder already discarded. This is especially common
    // when the viewer paused first: pressing Play after unlock then appears
    // to do nothing. Reattach the same protected stream on return and retain
    // its position, without autoplaying it.
    let wasPausedBeforeBackground = false;
    let recoveringPausedStream = false;
    let refreshTimestamps: number[] = [];
    let removeBackgroundRestoreListeners = () => {};
    const refreshStream = (reason: string, resumePlayback = true) => {
      if (recoveringPausedStream || disposed) return;
      const currentPlayer = playerRef.current;
      const recoveryKey = activeKeyRef.current;
      const current = propsRef.current;
      const position = Number(currentPlayer?.currentTime || 0);
      const now = Date.now();
      refreshTimestamps = refreshTimestamps.filter((timestamp) => now - timestamp < 120_000);
      if (!currentPlayer || !recoveryKey || refreshTimestamps.length >= 2) {
        if (!disposed) setError('Поток недоступен. Попробуйте открыть его снова.');
        return;
      }
      refreshTimestamps.push(now);
      recoveringPausedStream = true;
      console.warn(`[Online HLS] refreshing protected stream (${reason}, attempt ${refreshTimestamps.length}/2)`);
      void (async () => {
        try {
          await queueSave();
          const freshPlayback = await api.streaming.phantomPlayback({
            tmdb_id: current.tmdbId, media_type: current.mediaType, title: current.title,
            imdb_id: current.imdbId, source: current.source, strict_source: true, translation_id: current.translationId,
            season: current.season, episode: current.episode, episode_title: current.episodeTitle,
          });
          if (freshPlayback.source !== (current.source || 'phantom')) throw new Error('Источник потока изменился. Выберите его вручную.');
          await currentPlayer.switchUrl(freshPlayback.url);
          if (disposed || playerRef.current !== currentPlayer || activeKeyRef.current !== recoveryKey) return;
          identityRef.current = { ...identityRef.current, source: freshPlayback.source || current.source || 'phantom' };
          removeBackgroundRestoreListeners();
          removeBackgroundRestoreListeners = restoreWhenMediaReady(currentPlayer, position, () => !disposed && playerRef.current === currentPlayer && activeKeyRef.current === recoveryKey);
          if (resumePlayback) await currentPlayer.play(); else currentPlayer.video.pause();
          setError('');
        } catch (refreshError) {
          if (!disposed) setError(refreshError instanceof Error ? refreshError.message : 'Не удалось обновить поток');
        } finally { recoveringPausedStream = false; }
      })();
    };
    refreshStreamRef.current = (reason) => refreshStream(reason);
    manualRetryRef.current = () => { refreshTimestamps = []; setError(''); refreshStream('manual retry', false); };
    const recoverPausedStream = () => {
      if (!wasPausedBeforeBackground || recoveringPausedStream || disposed) return;
      wasPausedBeforeBackground = false;
      const currentPlayer = playerRef.current;
      const recoveryKey = activeKeyRef.current;
      if (!currentPlayer || !recoveryKey) return;
      refreshStream('screen unlock', false);
    };
    const visibilitychange = () => {
      if (document.hidden) {
        wasPausedBeforeBackground = Boolean(player.video.paused);
        stopProgressTimer();
        void queueSave(true);
      } else { if (!player.video.paused) startProgressTimer(); recoverPausedStream(); }
    };
    // The position is read from PostgreSQL for the exact initially opened
    // movie or episode. A new episode has no row and therefore starts at 00:00.
    let removeResumeListeners = () => {};
    void api.streaming.phantomProgress({ tmdbId: initial.tmdbId, mediaType: initial.mediaType, ...(initial.mediaType === 'tv' ? { season: initial.season, episode: initial.episode } : {}) }).then((progress) => {
      if (playerRef.current !== player || activeKeyRef.current !== `${initial.url}|${initial.resumeKey}`) return;
      identityRef.current = { ...identityRef.current, revision: progress.revision };
      if (!progress.completed) removeResumeListeners = restoreWhenMediaReady(player, progress.position, () => playerRef.current === player && activeKeyRef.current === `${initial.url}|${initial.resumeKey}`);
      void player.play();
    }).catch(() => { if (!disposed && playerRef.current === player) setError('Не удалось восстановить сохранённую позицию. Попробуйте ещё раз или начните просмотр вручную.'); });
    segmentSkip = attachSegmentSkip(player, { tmdbId: initial.tmdbId, imdbId: initial.imdbId, mediaType: initial.mediaType, season: initial.season, episode: initial.episode }); segmentSkipRef.current = segmentSkip;
    const advance = async (action?: EpisodeAction) => { if (!action || switchingRef.current) return; switchingRef.current = true; clearNextTimer(); setNextPrompt(false); try { await queueSave(); await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось открыть следующую серию'); } finally { window.setTimeout(() => { switchingRef.current = false; }, 300); } };
    const startProgressTimer = () => { if (progressTimer !== null) return; progressTimer = window.setInterval(() => { void queueSave(); }, 15_000); };
    const stopProgressTimer = () => { if (progressTimer !== null) { window.clearInterval(progressTimer); progressTimer = null; } };
    player.on('video:play', startProgressTimer);
    player.on('video:pause', () => { stopProgressTimer(); void queueSave(false, 'pause'); });
    player.on('video:ended', () => { void queueSave(false, 'ended').finally(() => { if (!propsRef.current.onNextEpisode || switchingRef.current) return; setNextPrompt(true); setNextCountdown(10); if (!autoplayNextRef.current) return; let remaining = 10; timerRef.current = window.setInterval(() => { remaining -= 1; setNextCountdown(remaining); if (remaining <= 0) { clearNextTimer(); void advance(propsRef.current.onNextEpisode); } }, 1000); }); });
    player.on('video:error', () => { void queueSave(); refreshStream('native video error'); });
    const pagehide = () => { wasPausedBeforeBackground = Boolean(player.video.paused); void queueSave(true); };
    const pageshow = () => recoverPausedStream();
    document.addEventListener('visibilitychange', visibilitychange);
    window.addEventListener('pagehide', pagehide);
    window.addEventListener('pageshow', pageshow);
    return () => { disposed = true; refreshStreamRef.current = () => {}; stopProgressTimer(); removeResumeListeners(); removeBackgroundRestoreListeners(); clearNextTimer(); document.removeEventListener('visibilitychange', visibilitychange); window.removeEventListener('pagehide', pagehide); window.removeEventListener('pageshow', pageshow); subtitleTrackRef.current?.remove(); subtitleTrackRef.current = null; segmentSkip?.dispose(); segmentSkipRef.current = null; void queueSave(true); saveRef.current = async () => {}; if (playerRef.current === player) playerRef.current = null; destroyHls(); try { player.destroy(false); } catch {} };
  // Source changes are handled below through Artplayer.switchUrl.
  }, []);

  useEffect(() => {
    const player = playerRef.current; if (!player || activeKeyRef.current === playbackKey) return; let cancelled = false;
    let removeResumeListeners = () => {};
    void (async () => {
      await saveRef.current();
      if (cancelled || playerRef.current !== player) return;
      transitioningRef.current = true;
      let savedPosition: number;
      let revision: number;
      try {
        const progress = await api.streaming.phantomProgress({ tmdbId, mediaType, ...(mediaType === 'tv' ? { season, episode } : {}) });
        revision = progress.revision;
        savedPosition = progress.completed ? 0 : progress.position;
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'Не удалось восстановить сохранённую позицию');
        transitioningRef.current = false;
        return;
      }
      if (cancelled || playerRef.current !== player) { transitioningRef.current = false; return; }
      setError(''); setNextPrompt(false); clearNextTimer(); setQualityLevels([]); setSelectedQuality(-1);
      segmentSkipRef.current?.dispose();
      segmentSkipRef.current = attachSegmentSkip(player, { tmdbId, imdbId, mediaType, season, episode, waitForMetadata: true });
      try { hlsRef.current?.destroy(); } catch {} hlsRef.current = null;
      try {
        await player.switchUrl(url);
        if (cancelled || playerRef.current !== player) return;
        activeKeyRef.current = playbackKey;
        const sessionId = `online-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`;
        identityRef.current = { tmdbId, mediaType, season, episode, translationId, source, key: playbackKey, revision, sessionId, claimToken: '', eventSequence: 0 };
        void api.streaming.claimPhantomProgress({
          tmdbId, mediaType, ...(mediaType === 'tv' ? { season, episode } : {}), sessionId,
          requestId: `open-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`,
        }).then(({ claimToken }) => {
          if (identityRef.current.key === playbackKey && identityRef.current.sessionId === sessionId) {
            identityRef.current = { ...identityRef.current, claimToken };
          }
        }).catch((reason) => !cancelled && console.warn('[Phantom] Не удалось получить ownership:', reason));
        removeResumeListeners = restoreWhenMediaReady(player, savedPosition, () => !cancelled && playerRef.current === player && activeKeyRef.current === playbackKey);
        void player.play();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Не удалось сменить серию');
      } finally {
        transitioningRef.current = false;
        switchingRef.current = false;
      }
    })();
    return () => { cancelled = true; removeResumeListeners(); };
  }, [playbackKey, url, tmdbId, imdbId, mediaType, season, episode, translationId]);

  // Native WebVTT tracks keep captions visible in browser and native mobile
  // fullscreen. A revision-safe replacement removes the previous episode's
  // track before the new request can finish.
  useEffect(() => {
    const player = playerRef.current; const video = player?.video as HTMLVideoElement | undefined; if (!video) return;
    subtitleTrackRef.current?.remove(); subtitleTrackRef.current = null; setSubtitleMessage('');
    if (!subtitleUrl) { if (ccEnabledRef.current) setSubtitleMessage('Английские субтитры не найдены'); return; }
    const track = document.createElement('track'); track.kind = 'subtitles'; track.srclang = 'en'; track.label = 'English'; track.src = subtitleUrl; track.default = ccEnabledRef.current;
    const apply = () => { if (subtitleTrackRef.current !== track) return; track.track.mode = ccEnabledRef.current ? 'showing' : 'disabled'; for (const cue of Array.from(track.track.cues || [])) { try { const stored = cue as VTTCue & { __kinolikeStart?: number; __kinolikeEnd?: number }; stored.__kinolikeStart = cue.startTime; stored.__kinolikeEnd = cue.endTime; cue.startTime = Math.max(0, cue.startTime + subtitleDelayRef.current); cue.endTime = Math.max(0, cue.endTime + subtitleDelayRef.current); } catch {} } };
    track.addEventListener('load', apply); track.addEventListener('error', () => { if (subtitleTrackRef.current === track) { track.remove(); subtitleTrackRef.current = null; setSubtitleMessage('Не удалось загрузить английские субтитры'); } });
    subtitleTrackRef.current = track; video.append(track); return () => { track.remove(); if (subtitleTrackRef.current === track) subtitleTrackRef.current = null; };
  }, [playbackKey, subtitleUrl]);


  const startNextEpisode = () => { if (!onNextEpisode || switchingRef.current) return; switchingRef.current = true; clearNextTimer(); setNextPrompt(false); void saveRef.current().then(() => onNextEpisode()).catch(reason => setError(reason instanceof Error ? reason.message : 'Не удалось открыть следующую серию')).finally(() => window.setTimeout(() => { switchingRef.current = false; }, 300)); };
  const cancelNext = () => { clearNextTimer(); setNextPrompt(false); }; const serial = mediaType === 'tv';
  const seasons = [...new Set(props.episodeSeasons || [])].sort((a, b) => a - b);
  return <div className="modal-backdrop jellyfin-player-backdrop player-netflix-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={dialogRef} className={`jellyfin-player-dialog player-netflix-dialog ${visible || menu ? 'controls-visible' : 'controls-hidden'} ${menu ? 'menu-open' : ''} ${fullscreenFallback ? 'player-fullscreen-fallback' : ''} ${iosFullscreen ? 'player-ios-landscape' : ''} ${iosFullscreen && iosRotated ? 'player-ios-rotated' : ''}`} role="dialog" aria-modal="true" aria-label={`Онлайн-просмотр: ${title}`}>
      <div className="jellyfin-player-heading player-netflix-heading"><div className="player-netflix-heading-copy"><p className="eyebrow">{source === 'videohub' ? 'VIDEOHUB' : source === 'rezka' ? 'REZKA' : 'PHANTOM'}</p><h2 className="jellyfin-player-title">{title}</h2>{serial && <p className="jellyfin-current-episode">Сезон {season}, серия {episode}{episodeTitle ? ` · ${episodeTitle}` : ''}</p>}</div><button className="modal-close jellyfin-player-close" onClick={onClose} aria-label="Закрыть плеер">×</button></div>
      <div className="jellyfin-player-stage player-netflix-stage"><div ref={container} className="jellyfin-artplayer" />
        {nextPrompt && onNextEpisode && <div className="jellyfin-next-overlay"><span>{autoplayNext ? `Следующая серия через ${nextCountdown} сек.` : 'Следующая серия'}</span><strong>{nextEpisodeLabel}</strong><div className="jellyfin-next-actions"><button className="primary-button" onClick={startNextEpisode}>Смотреть сейчас</button>{autoplayNext && <button className="secondary-button" onClick={cancelNext}>Отмена</button>}</div></div>}
        {subtitleMessage && !error && <div className="player-netflix-notice" role="status">{subtitleMessage}</div>}
        {error && <div className="jellyfin-player-state error" role="alert"><strong>Не удалось воспроизвести поток</strong><span>{error}</span><button className="primary-button" onClick={() => manualRetryRef.current()}>Повторить</button></div>}
        <nav className="player-netflix-toolbar" aria-label="Управление сериями и настройками">
          {serial && seasons.length > 0 && props.onSelectEpisode && <button type="button" data-player-menu="episodes" aria-expanded={menu === 'episodes'} onClick={() => { setMenuSeason(season || seasons[0]); setMenu(menu === 'episodes' ? null : 'episodes'); }}>Серии</button>}
          {serial && onNextEpisode && <button type="button" onClick={startNextEpisode}>Следующая серия</button>}
          <button type="button" data-player-menu="settings" aria-expanded={menu === 'settings'} onClick={() => setMenu(menu === 'settings' ? null : 'settings')}>Настройки</button>
        </nav>
        {menu && <aside className="player-netflix-menu" aria-label={menu === 'episodes' ? 'Выбор серии' : 'Настройки воспроизведения'}>
          <div className="player-netflix-menu-header"><h3>{menu === 'episodes' ? 'Серии' : 'Настройки'}</h3><button className="player-menu-close" onClick={() => setMenu(null)} aria-label="Закрыть меню">×</button></div>
          {menu === 'episodes' && <><div className="player-netflix-seasons" role="group" aria-label="Сезоны">{seasons.map(number => <button key={number} className={menuSeason === number ? 'selected' : ''} aria-pressed={menuSeason === number} onClick={() => setMenuSeason(number)}>Сезон {number}</button>)}</div>{episodeBusy ? <p role="status">Загружаем серии…</p> : episodeError ? <div role="alert"><p>{episodeError}</p><button className="secondary-button" onClick={() => setEpisodeLoadAttempt(value => value + 1)}>Повторить</button></div> : menuEpisodes.length ? <div className="player-netflix-episodes">{menuEpisodes.map(item => <button key={item.episode} className={menuSeason === season && item.episode === episode ? 'selected' : ''} aria-current={menuSeason === season && item.episode === episode ? 'true' : undefined} onClick={() => void chooseEpisode(item.episode)}><span>Серия {item.episode}</span><strong>{item.name}</strong></button>)}</div> : <p>Серий для этого сезона пока нет.</p>}</>}
          {menu === 'settings' && <div className="player-netflix-settings"><label className="player-netflix-setting">Скорость<select value={playbackRate} onChange={event => { const value = Number(event.target.value); setPlaybackRate(value); if (playerRef.current) playerRef.current.playbackRate = value; }}>{[0.5, 0.75, 1, 1.25, 1.5, 2].map(value => <option key={value} value={value}>{value}×</option>)}</select></label><label className="player-netflix-setting">Формат кадра<select value={aspectRatio} onChange={event => { const value = event.target.value as 'default' | '16:9' | '4:3'; setAspectRatio(value); if (playerRef.current) playerRef.current.aspectRatio = value; }}><option value="default">Оригинальный</option><option value="16:9">16:9</option><option value="4:3">4:3</option></select></label>{qualityLevels.length > 1 && <label className="player-netflix-setting">Качество<select value={selectedQuality} onChange={event => { const level = Number(event.target.value); setSelectedQuality(level); if (hlsRef.current) hlsRef.current.currentLevel = level; }}><option value={-1}>Авто</option>{qualityLevels.map(quality => <option key={quality.level} value={quality.level}>{quality.label}</option>)}</select></label>}{subtitleUrl && <><h4>Субтитры</h4><button className={!ccEnabled ? 'selected' : ''} onClick={() => setCcEnabled(false)}>Выключены</button><button className={ccEnabled ? 'selected' : ''} onClick={() => setCcEnabled(true)}>English</button>{ccEnabled && <label className="player-netflix-setting">Задержка<select value={subtitleDelay} onChange={event => setSubtitleDelay(Number(event.target.value))}>{Array.from({ length: 41 }, (_, i) => -10 + i * .5).map(value => <option key={value} value={value}>{value > 0 ? '+' : ''}{value.toFixed(1)} с</option>)}</select></label>}</>}{serial && onNextEpisode && <label className="player-netflix-setting"><input type="checkbox" checked={autoplayNext} onChange={event => setAutoplayNext(event.target.checked)} /> Автовоспроизведение следующей серии</label>}</div>}
        </aside>}
      </div>
    </div>
  </div>;
}
