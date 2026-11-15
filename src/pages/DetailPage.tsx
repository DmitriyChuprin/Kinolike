/* eslint-disable @typescript-eslint/no-unused-vars */
import { Icon } from '../components/Icon';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { GlassPanel, MovieCard, MovieRow, Rating } from '../components/ui';
import { TrailerPlayer } from '../components/TrailerPlayer';
import { Modal } from '../components/Modal';
import { api, imageUrl, listItemToMovie, personWorkToMovie, toMovie, type JellyfinEpisode, type JellyfinSeason, type PhantomContinuePosition, type PhantomPlayback, type TmdbItem, type Trailer, type TorrentResult } from '../services/api';
import { useAuth } from '../App';
import { ThemePicker } from '../theme';
import type { ListStatus, MediaType, Movie, PersonWork } from '../types';

type Raw = Record<string, any>;
type PlaybackItem = { id: string; title: string; seriesId?: string; seasonId?: string; season?: number; episode?: number };
type PhantomWatchRequest = { playback: PhantomPlayback; resumeKey: string; season?: number; episode?: number; episodeTitle?: string; translationId?: string; strictSource?: boolean; onPreviousEpisode?: () => Promise<void>; previousEpisodeLabel?: string; onNextEpisode?: () => Promise<void>; nextEpisodeLabel?: string };
type ContinuePlaybackIntent = { tmdbId: number; mediaType: MediaType; season: number | null; episode: number | null; translationId: string | null; source?: 'phantom' | 'videohub' | 'rezka' | 'jellyfin' | 'unknown' };
type PhantomMetadata = { tmdbId: number; mediaType: MediaType; title: string; originalTitle?: string; imdbId?: string; year?: number };
export type EpisodeIdentity = { season: number; episode: number };

/** Keeps async playback commands from overwriting a newer user choice. */
export class PlaybackOperationGuard {
  private generation = 0;

  start() { this.generation += 1; return this.generation; }
  invalidate() { this.generation += 1; }
  isCurrent(generation: number) { return generation === this.generation; }
}

export function phantomResumeKey(tmdbId: number, mediaType: MediaType, identity?: EpisodeIdentity) {
  return `${tmdbId}:${mediaType}:${identity?.season || 0}:${identity?.episode || 0}`;
}
const JellyfinPlayer = lazy(() => import('../components/JellyfinPlayer').then(module => ({ default: module.JellyfinPlayer })));
const PhantomPlayer = lazy(() => import('../components/PhantomPlayer').then(module => ({ default: module.PhantomPlayer })));

export function DetailPage() {
  const { id } = useParams(); const location = useLocation(); const navigate = useNavigate();
  const type: MediaType = location.pathname.startsWith('/tv/') ? 'tv' : 'movie'; const numericId = Number(id); const { user } = useAuth();
  const [details, setDetails] = useState<Raw | null>(null); const [listItem, setListItem] = useState<Movie | null>(null); const [streamingLink, setStreamingLink] = useState<Raw | null>(null); const [torrentResults, setTorrentResults] = useState<TorrentResult[]>([]); const [torrentOptions, setTorrentOptions] = useState<{ resolution: string; hdr: boolean; russianAudio: boolean; subtitles: boolean; sort: 'best' | 'quality' | 'seeders' | 'size' }>({ resolution: '', hdr: false, russianAudio: false, subtitles: false, sort: 'best' }); const [busy, setBusy] = useState(false); const [sourceBusy, setSourceBusy] = useState(false); const [error, setError] = useState(''); const [statusDialog, setStatusDialog] = useState<ListStatus | null>(null); const [playbackItem, setPlaybackItem] = useState<PlaybackItem | null>(null); const [phantomPlayback, setPhantomPlayback] = useState<PhantomWatchRequest | null>(null); const [selectedSeason, setSelectedSeason] = useState(1);
  const [similar, setSimilar] = useState<Movie[]>([]);
  const [similarState, setSimilarState] = useState<'loading' | 'empty' | 'error' | 'ready'>('loading');
  const [continueEntry, setContinueEntry] = useState<PhantomContinuePosition | null>(null);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const movie = useMemo(() => details ? toMovie(details, type) : null, [details, type]);
  const continueIntent = useMemo<ContinuePlaybackIntent | null>(() => {
    const candidate = (location.state as { continuePlayback?: ContinuePlaybackIntent } | null)?.continuePlayback;
    if (!candidate || candidate.tmdbId !== numericId || candidate.mediaType !== type) return null;
    if (type === 'tv' && (!Number.isInteger(candidate.season) || !Number.isInteger(candidate.episode) || Number(candidate.season) <= 0 || Number(candidate.episode) <= 0)) return null;
    return candidate;
  }, [location.state, numericId, type]);
  const continueStartedRef = useRef<string | null>(null);
  const continueOperationRef = useRef(new PlaybackOperationGuard());
  const detailsRequestRef = useRef(0);
  const [continueStatus, setContinueStatus] = useState<'loading' | 'error' | null>(null);

  const load = async (refresh = false) => {
    const requestId = ++detailsRequestRef.current;
    setError('');
    setDetails(null);
    try {
      if (refresh) await api.tmdb.refreshMetadata(type, numericId);
      const loaded = await api.tmdb.detail(type, numericId);
      if (requestId === detailsRequestRef.current) setDetails(loaded);
    } catch (requestError) { if (requestId === detailsRequestRef.current) setError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить информацию'); }
  };
  useEffect(() => { void load(); }, [numericId, type]);
  useEffect(() => {
    let active = true;
    setBackdropFailed(false); setPosterFailed(false); setSimilar([]); setSimilarState('loading');
    if (!details) return () => { active = false; };
    const embedded = details.similar?.results;
    const result = Array.isArray(embedded) ? Promise.resolve({ results: embedded as TmdbItem[] }) : api.tmdb.similar(type, numericId);
    void result.then(({ results }) => {
      if (!active) return;
      const items = (Array.isArray(results) ? results : []).filter(item => Number(item.id) > 0 && Number(item.id) !== numericId).slice(0, 18).map(item => toMovie(item, item.media_type === 'tv' ? 'tv' : type));
      setSimilar(items); setSimilarState(items.length ? 'ready' : 'empty');
    }).catch(() => { if (active) setSimilarState('error'); });
    return () => { active = false; };
  }, [details, numericId, type]);
  useEffect(() => {
    let active = true;
    setContinueEntry(null);
    if (user) void api.streaming.phantomContinue().then(({ items }) => {
      if (active) setContinueEntry(items.filter(item => item.tmdbId === numericId && item.mediaType === type).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] || null);
    }).catch(() => {});
    return () => { active = false; };
  }, [numericId, type, user]);
  useEffect(() => {
    setListItem(null);
    setStreamingLink(null);
    if (!user) return;
    let active = true;
    void api.lists.getItem(type, numericId)
      .then(({ item }) => { if (active) setListItem(item ? listItemToMovie(item) : null); })
      .catch(() => {});
    void api.streaming.getLink(type, numericId)
      .then(({ link }) => { if (active) setStreamingLink(link); })
      .catch(() => {});
    return () => { active = false; };
  }, [numericId, type, user]);

  const changeStatus = async (status: ListStatus, rating?: number, notes?: string) => {
    if (!movie) return; setBusy(true);
    try {
      if (listItem?.listId && listItem.status === status && status !== 'watched') { await api.lists.remove(listItem.listId); setListItem(null); }
      else if (listItem?.listId) { const result = await api.lists.update(listItem.listId, { status, rating, notes, watched_at: status === 'watched' ? new Date().toISOString() : undefined }); setListItem(listItemToMovie(result.item)); }
      else { const result = await api.lists.add(movie.id, movie.mediaType, status); let item = result.item; if (status === 'watched' && (rating || notes)) item = (await api.lists.update(item.id, { rating, notes, watched_at: new Date().toISOString() })).item; setListItem(listItemToMovie(item)); }
      setStatusDialog(null);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Не удалось обновить список'); }
    finally { setBusy(false); }
  };
  const searchTorrents = async (season?: number) => { if (!movie) return; setSourceBusy(true); setError(''); try { const result = await api.streaming.search({ title: movie.title, originalTitle: movie.originalTitle, year: movie.year, season: movie.mediaType === 'tv' ? season : undefined, type: movie.mediaType, filters: { resolution: torrentOptions.resolution || undefined, hdr: torrentOptions.hdr, russianAudio: torrentOptions.russianAudio, subtitles: torrentOptions.subtitles }, sort: torrentOptions.sort }); setTorrentResults(result.results || []); if (!result.results.length) setError(season ? `Торренты для сезона ${season} не найдены.` : 'Торренты не найдены. Попробуйте снять часть фильтров или проверьте Jackett.'); } catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Ошибка поиска торрентов'); } finally { setSourceBusy(false); } };
  const playTorrent = async (torrent: TorrentResult) => { if (!movie) return; const magnet = torrent.magnetUri; if (!magnet) { setError('У результата нет magnet-ссылки — добавление по ссылке indexer пока не поддерживается TorrServer.'); return; } setSourceBusy(true); setError(''); try { const result = await api.streaming.play(magnet, movie.title, movie.posterPath || movie.poster, movie.id, movie.mediaType, torrent); setStreamingLink({ ...result, jellyfin_url: result.jellyfinUrl, stream_url: result.streamUrl }); if (!result.jellyfinUrl) setError('Торрент добавлен в TorrServer, .strm создан. Jellyfin ещё не вернул ссылку — нажмите «Найти в Jellyfin» позже.'); } catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Не удалось добавить торрент в TorrServer'); } finally { setSourceBusy(false); } };
  const refreshJellyfin = async () => {
    if (!movie) return;
    setSourceBusy(true);
    try {
      const result = await api.streaming.refreshJellyfin(movie.mediaType, movie.id);
      if (result.jellyfinUrl) {
        setStreamingLink({ ...streamingLink, jellyfin_url: result.jellyfinUrl, stream_url: streamingLink?.stream_url || streamingLink?.streamUrl });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить Jellyfin');
    } finally {
      setSourceBusy(false);
    }
  };
  const onSeasonChange = (season: number) => {
    setSelectedSeason(season);
    setTorrentResults([]);
    setError('');
  };;

  const invalidateContinuePlayback = () => {
    continueOperationRef.current.invalidate();
    setContinueStatus(null);
  };

  const startContinueEpisode = async (intent: ContinuePlaybackIntent, metadata: PhantomMetadata, translationId: string, episodes: { episode: number; name: string }[], identity: EpisodeIdentity, seasons: number[], operation: number, source?: 'phantom' | 'videohub' | 'rezka') => {
    const isCurrent = () => continueOperationRef.current.isCurrent(operation);
    if (!isCurrent()) return;
    const playback = await api.streaming.phantomPlayback({ ...metadata, tmdb_id: intent.tmdbId, media_type: intent.mediaType, source, strict_source: true, translation_id: translationId, season: identity.season, episode: identity.episode });
    if (!isCurrent()) return;
    const current = episodes.find((candidate) => candidate.episode === identity.episode);
    const next = episodes.find((candidate) => candidate.episode > identity.episode);
    const nextSeason = !next ? [...seasons].sort((a, b) => a - b).find((number) => number > identity.season) : undefined;
    const nextAction = next
      ? () => {
        const nextOperation = continueOperationRef.current.start();
        return startContinueEpisode(intent, metadata, translationId, episodes, { season: identity.season, episode: next.episode }, seasons, nextOperation, source);
      }
      : nextSeason ? async () => {
        const nextOperation = continueOperationRef.current.start();
        const result = await api.streaming.phantomEpisodes({ ...metadata, season: nextSeason, translationId, source, strictSource: true });
        if (!continueOperationRef.current.isCurrent(nextOperation)) return;
        if (!result.episodes[0]) return;
        await startContinueEpisode(intent, metadata, translationId, result.episodes, { season: nextSeason, episode: result.episodes[0].episode }, seasons, nextOperation, result.source);
      } : undefined;
    if (!isCurrent()) return;
    setPhantomPlayback({
      playback, resumeKey: phantomResumeKey(intent.tmdbId, intent.mediaType, identity), season: identity.season, episode: identity.episode, translationId, episodeTitle: current?.name, strictSource: true,
      ...(nextAction ? { onNextEpisode: nextAction, nextEpisodeLabel: next ? `${next.episode}. ${next.name}` : `Сезон ${nextSeason}, серия 1` } : {}),
    });
  };

  useEffect(() => {
    invalidateContinuePlayback();
    continueStartedRef.current = null;
  }, [numericId, type]);

  useEffect(() => {
    const intentKey = continueIntent && `${continueIntent.mediaType}:${continueIntent.tmdbId}:${continueIntent.season || 0}:${continueIntent.episode || 0}:${continueIntent.translationId || ''}:${continueIntent.source || ''}`;
    if (!movie || movie.id !== numericId || !continueIntent || continueStartedRef.current === intentKey) return;
    continueStartedRef.current = intentKey;
    const operation = continueOperationRef.current.start();
    const isCurrent = () => continueOperationRef.current.isCurrent(operation);
    const metadata = { tmdbId: movie.id, mediaType: movie.mediaType, title: movie.title, originalTitle: movie.originalTitle, imdbId: movie.imdbId, year: movie.year };
    setContinueStatus('loading');
    void (async () => {
      try {
        if (continueIntent.source === 'jellyfin') {
          const found = await api.streaming.checkJellyfin(metadata);
          if (!isCurrent() || !found.found || !found.itemId) throw new Error('Jellyfin item unavailable');
          if (continueIntent.mediaType === 'tv') {
            const result = await api.streaming.jellyfinSeriesEpisodes(found.itemId, movie.id);
            if (!isCurrent()) return;
            const selected = result.episodes.find((item) => item.season === continueIntent.season && item.episode === continueIntent.episode);
            if (!selected) throw new Error('Сохранённая серия не найдена в Jellyfin');
            setPlaybackItem({ id: selected.id, title: selected.name, seriesId: found.itemId, seasonId: selected.seasonId, season: selected.season, episode: selected.episode });
          } else {
            setPlaybackItem({ id: found.itemId, title: found.title || movie.title });
          }
          setContinueStatus(null);
          return;
        }
        if (!continueIntent.source || continueIntent.source === 'unknown') throw new Error('Источник сохранённого просмотра неизвестен');
        const savedSource = continueIntent.source;
        let translationId = continueIntent.translationId || '';
        let availableSeasons: number[] = [];
        if (!translationId && continueIntent.mediaType === 'movie') {
          const found = await api.streaming.phantomCheck({ ...metadata, source: savedSource, strictSource: true });
          if (!isCurrent()) return;
          if (!found.available || found.source !== savedSource) throw new Error('Сохранённый источник недоступен');
          translationId = found.voices?.[0]?.id || '';
        } else if (continueIntent.season && continueIntent.episode) {
          const found = await api.streaming.phantomCheck({ ...metadata, source: savedSource, strictSource: true });
          if (!isCurrent()) return;
          if (!found.available || found.source !== savedSource) throw new Error('Сохранённый источник недоступен');
          availableSeasons = found.seasons || [continueIntent.season];
          const voices = !translationId ? await api.streaming.phantomVoices({ ...metadata, season: continueIntent.season, source: savedSource, strictSource: true }) : null;
          if (!isCurrent()) return;
          translationId = translationId || voices?.voices[0]?.id || '';
        }
        if (!translationId) throw new Error('Не удалось найти сохранённую озвучку');
        if (continueIntent.mediaType === 'tv' && continueIntent.season && continueIntent.episode) {
          const { episodes } = await api.streaming.phantomEpisodes({ ...metadata, season: continueIntent.season, translationId, source: savedSource, strictSource: true });
          if (!isCurrent()) return;
          if (!episodes.some((item) => item.episode === continueIntent.episode)) throw new Error('Сохранённая серия не найдена');
          await startContinueEpisode(continueIntent, metadata, translationId, episodes, { season: continueIntent.season, episode: continueIntent.episode }, availableSeasons, operation, savedSource);
        } else {
          const playback = await api.streaming.phantomPlayback({ ...metadata, tmdb_id: continueIntent.tmdbId, media_type: continueIntent.mediaType, source: savedSource, strict_source: true, translation_id: translationId });
          if (!isCurrent()) return;
          setPhantomPlayback({ playback, resumeKey: phantomResumeKey(continueIntent.tmdbId, continueIntent.mediaType), translationId, strictSource: true });
        }
        if (isCurrent()) setContinueStatus(null);
      } catch {
        if (isCurrent()) setContinueStatus('error');
      }
    })();
    return () => { if (isCurrent()) continueOperationRef.current.invalidate(); };
  }, [continueIntent, movie?.id, movie?.mediaType, numericId]);

  if (error && !details) return <div className="title-details title-details-state" role="alert"><span className="title-state-kicker">НЕ УДАЛОСЬ ЗАГРУЗИТЬ</span><h1>{type === 'tv' ? 'Сериал недоступен' : 'Фильм недоступен'}</h1><p>{error}</p><button className="primary-button" onClick={() => void load()}>Повторить</button></div>;
  if (!movie || !details) return <div className="title-details title-details-state" role="status"><span className="title-state-kicker">KinoLike</span><div className="title-loading-bar" /><p>Загружаем информацию…</p></div>;

  const cast = (Array.isArray(details.credits?.cast) ? details.credits.cast : []).filter((person: Raw) => person?.name).slice(0, 14);
  const crew = (Array.isArray(details.credits?.crew) ? details.credits.crew : []).filter((person: Raw) => person?.name);
  const leadCrew = [...(movie.mediaType === 'tv' && Array.isArray(details.created_by) ? details.created_by.map((person: Raw) => ({ ...person, job: 'Creator' })) : []), ...crew.filter((person: Raw) => ['Director', 'Creator', 'Executive Producer', 'Writer', 'Screenplay'].includes(person.job))]
    .filter((person: Raw, index: number, all: Raw[]) => all.findIndex(candidate => candidate.id === person.id && candidate.name === person.name) === index).slice(0, 8);
  const directors = leadCrew.filter((person: Raw) => person.job === 'Director' || person.job === 'Creator');
  const nextAirDate = details.kinoapi_next_episode?.air_date ? new Date(details.kinoapi_next_episode.air_date) : null;
  const nextAir = nextAirDate && !Number.isNaN(nextAirDate.getTime()) ? nextAirDate.toLocaleDateString('ru-RU') : null;
  const statusButtons: { status: ListStatus; label: string }[] = [{ status: 'want_to_watch', label: 'Хочу посмотреть' }, { status: 'watched', label: 'Просмотрено' }, { status: 'not_interested', label: 'Не интересно' }];
  const scrollToViewing = () => {
    document.getElementById('title-viewing')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => document.querySelector<HTMLElement>('#title-viewing .jellyfin-availability button:not(:disabled), #title-viewing .guest-playback-note a')?.focus({ preventScroll: true }), 300);
  };
  const resume = () => {
    if (!continueEntry) return;
    continueStartedRef.current = null;
    navigate(location.pathname, { replace: true, state: { continuePlayback: continueEntry } });
  };

  return <div className="detail-page title-details">
    <section className="title-hero" aria-label={`О ${movie.mediaType === 'tv' ? 'сериале' : 'фильме'} «${movie.title}»`}>
      {movie.backdrop && !backdropFailed && <img className="title-backdrop" src={movie.backdrop} alt="" onError={() => setBackdropFailed(true)} />}
      <div className="title-backdrop-shade" />
      <div className="title-hero-copy">
        <p className="title-kicker"><span className="title-kicker-mark">K</span>{movie.mediaType === 'tv' ? 'СЕРИАЛ' : 'ФИЛЬМ'} <span className="title-kicker-dot">•</span> KINOLIKE</p>
        <h1>{movie.title}</h1>
        {movie.originalTitle && movie.originalTitle !== movie.title && <p className="title-original">{movie.originalTitle}</p>}
        <div className="title-facts"><span>{movie.year || 'Год не указан'}</span>{movie.mediaType === 'movie' && movie.duration && <span>{movie.duration}</span>}{movie.mediaType === 'tv' && movie.seasons && <span>{movie.seasons} сез.</span>}{movie.rating > 0 && <span className="title-rating"><Icon name="star" /> {movie.rating.toFixed(1)} <small>TMDB</small></span>}</div>
        {movie.genres.length > 0 && <div className="title-genres">{movie.genres.slice(0, 4).map(genre => <span key={genre}>{genre}</span>)}</div>}
        <p className="title-overview">{movie.overview || 'Описание пока недоступно.'}</p>
        <div className="title-hero-actions">
          {continueEntry && <button className="title-action-primary" onClick={resume}><Icon name="play" /> Продолжить{movie.mediaType === 'tv' && continueEntry.season && continueEntry.episode ? ` · S${continueEntry.season}E${continueEntry.episode}` : ''}</button>}
          <button className={continueEntry ? 'title-action-secondary' : 'title-action-primary'} onClick={scrollToViewing}><Icon name="play" /> Смотреть</button>
          {user ? <button className="title-action-secondary title-favorite" onClick={() => void changeStatus('want_to_watch')} disabled={busy} aria-pressed={listItem?.status === 'want_to_watch'}><Icon name={listItem?.status === 'want_to_watch' ? 'check' : 'plus'} /> {listItem?.status === 'want_to_watch' ? 'В избранном' : 'В избранное'}</button> : <Link className="title-action-secondary title-favorite" to={`/login?next=/${movie.mediaType}/${movie.id}`}><Icon name="plus" /> В избранное</Link>}
        </div>
        {continueEntry && continueEntry.duration > 0 && <div className="title-resume-note"><span>Осталось {Math.max(1, Math.ceil((continueEntry.duration - continueEntry.position) / 60))} мин</span><span className="title-resume-track"><i style={{ width: `${Math.min(100, Math.max(0, continueEntry.position / continueEntry.duration * 100))}%` }} /></span></div>}
      </div>
      {movie.poster && !posterFailed && <img className="title-hero-poster" src={movie.poster} alt="" onError={() => setPosterFailed(true)} />}
      <button className="title-refresh" onClick={() => void load(true)} aria-label="Обновить метаданные"><Icon name="refresh" /></button>
    </section>
    <div className="title-content">
      <section className="title-intro" aria-label="О произведении">
        <div className="title-intro-copy"><span className="title-section-kicker">О ПРОИЗВЕДЕНИИ</span><h2>{movie.mediaType === 'tv' ? 'История продолжается' : 'О фильме'}</h2><p>{movie.overview || 'Описание пока недоступно.'}</p>{nextAir && <p className="title-next-air">Следующая серия: {details.kinoapi_next_episode.name_ru || details.kinoapi_next_episode.name || 'без названия'} · {nextAir}</p>}</div>
        <div className="title-intro-meta">{directors.length > 0 && <p><span>{movie.mediaType === 'tv' ? 'Создатели' : 'Режиссёр'}</span>{directors.map((person: Raw) => person.name).join(', ')}</p>}{directors.length === 0 && movie.director && <p><span>Режиссёр</span>{movie.director}</p>}{movie.genres.length > 0 && <p><span>Жанры</span>{movie.genres.join(' · ')}</p>}{movie.kinopoiskRating !== undefined && movie.kinopoiskRating > 0 && <p><span>Кинопоиск</span>★ {movie.kinopoiskRating.toFixed(1)}</p>}{movie.imdbRating !== undefined && movie.imdbRating > 0 && <p><span>IMDb</span>★ {movie.imdbRating.toFixed(1)}</p>}<div className="title-theme-choice"><span>Тема интерфейса</span><ThemePicker compact /></div></div>
      </section>
      <section className="title-collection" aria-label="Ваша коллекция"><div><span className="title-section-kicker">ВАША КОЛЛЕКЦИЯ</span><h2>Статус {movie.mediaType === 'tv' ? 'сериала' : 'фильма'}</h2></div><div className="status-quick-actions">{statusButtons.map(({ status, label }) => <button key={status} className={`secondary-button ${listItem?.status === status ? 'active' : ''}`} disabled={busy} onClick={() => { if (listItem?.status === status && status !== 'watched') { void changeStatus(status); } else if (status === 'watched') { setStatusDialog('watched'); } else { void changeStatus(status); } }}>{label}</button>)}</div></section>
      <section className="title-sources" id="title-viewing" aria-label="Источники просмотра">
        <SourcesPanel movie={movie} details={details} streamingLink={streamingLink} torrents={torrentResults} torrentOptions={torrentOptions} onTorrentOptionsChange={setTorrentOptions} sourceBusy={sourceBusy} authenticated={Boolean(user)} jellyfinEnabled={Boolean(user?.jellyfin_enabled)} onSearchTorrents={() => void searchTorrents(selectedSeason)} onPlayTorrent={(t) => void playTorrent(t)} onRefreshJellyfin={refreshJellyfin} onWatch={(item) => { invalidateContinuePlayback(); setPlaybackItem(item); }} onPhantomWatch={(request) => { invalidateContinuePlayback(); setPhantomPlayback(request); }} onPhantomStart={invalidateContinuePlayback} activePlayback={playbackItem} selectedSeason={selectedSeason} onSeasonChange={onSeasonChange} />
        {continueStatus === 'loading' && <div className="continue-opening-state" role="status" aria-live="polite">Восстанавливаем просмотр с последней позиции…</div>}
        {continueStatus === 'error' && <div className="continue-opening-state continue-opening-error" role="alert">Не удалось открыть сохранённый поток. Выберите источник просмотра ниже.</div>}
      </section>
      {error && <p className="title-inline-error" role="alert">{error}</p>}
      {listItem?.status === 'watched' && <RatingPanel item={listItem} onRated={(m) => setListItem(m)} />}
      <section className="title-people" aria-label="Актёры и съёмочная группа"><div className="title-section-heading"><div><span className="title-section-kicker">ЛЮДИ В КАДРЕ</span><h2>Актёрский состав</h2></div></div>{cast.length > 0 ? <div className="title-cast-track">{cast.map((person: Raw) => <button type="button" key={person.id || person.name} className="title-cast-card" onClick={() => person.id && navigate(`/person/${person.id}`)} disabled={!person.id} aria-label={`${person.name}${person.character ? ` — ${person.character}` : ''}`}><span className="title-cast-photo">{person.profile_path ? <img loading="lazy" decoding="async" src={imageUrl(person.profile_path, 'w185')} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : <Icon name="user" />}</span><strong>{person.name}</strong><small>{person.character || 'Актёр'}</small></button>)}</div> : <p className="title-empty">Информация об актёрах пока недоступна.</p>}{leadCrew.length > 0 && <div className="title-crew"><h3>Съёмочная группа</h3><div>{leadCrew.map((person: Raw) => person.id ? <Link key={`${person.id}-${person.job || 'creator'}`} to={`/person/${person.id}`}><strong>{person.name}</strong><span>{person.job === 'Director' ? 'Режиссёр' : person.job === 'Creator' ? 'Создатель' : person.job === 'Writer' || person.job === 'Screenplay' ? 'Сценарий' : 'Продюсер'}</span></Link> : <span key={person.name}><strong>{person.name}</strong><span>{person.job || 'Создатель'}</span></span>)}</div></div>}</section>
      <section className="title-related" aria-label="Похожие фильмы и сериалы"><span className="title-section-kicker">ДЛЯ СЛЕДУЮЩЕГО ВЕЧЕРА</span>{similarState === 'ready' ? <MovieRow title={movie.mediaType === 'tv' ? 'Похожие сериалы' : 'Похожие фильмы'} movies={similar} showActions={false} /> : <><h2>{movie.mediaType === 'tv' ? 'Похожие сериалы' : 'Похожие фильмы'}</h2><p className="title-empty" role={similarState === 'loading' ? 'status' : undefined}>{similarState === 'loading' ? 'Подбираем похожее…' : similarState === 'error' ? 'Не удалось загрузить похожие произведения.' : 'Похожих произведений пока нет.'}</p></>}</section>
    </div>
    {playbackItem && <Suspense fallback={<PlayerLoading />}><JellyfinPlayer mediaType={movie.mediaType} tmdbId={movie.id} imdbId={movie.imdbId || details.external_ids?.imdb_id || details.imdb_id} season={playbackItem.season} episode={playbackItem.episode} itemId={playbackItem.id} title={playbackItem.title} seriesTitle={movie.title} seriesId={playbackItem.seriesId} poster={movie.backdrop || movie.poster} onEpisodeChange={(episode) => setPlaybackItem({ id: episode.id, title: episode.name, seriesId: playbackItem.seriesId, seasonId: episode.seasonId, season: episode.season, episode: episode.episode })} onClose={() => setPlaybackItem(null)} /></Suspense>}
    {phantomPlayback && <Suspense fallback={<PlayerLoading />}><PhantomPlayer url={phantomPlayback.playback.url} source={phantomPlayback.playback.source} strictSource={phantomPlayback.strictSource} subtitleUrl={phantomPlayback.playback.subtitle?.url} subtitlesAuto={Boolean(user?.english_subtitles_enabled)} resumeKey={phantomPlayback.resumeKey} tmdbId={movie.id} imdbId={movie.imdbId || details.external_ids?.imdb_id || details.imdb_id} mediaType={movie.mediaType} season={phantomPlayback.season} episode={phantomPlayback.episode} translationId={phantomPlayback.translationId} title={movie.title} episodeTitle={phantomPlayback.episodeTitle} poster={movie.backdrop || movie.poster} onPreviousEpisode={phantomPlayback.onPreviousEpisode} previousEpisodeLabel={phantomPlayback.previousEpisodeLabel} onNextEpisode={phantomPlayback.onNextEpisode} nextEpisodeLabel={phantomPlayback.nextEpisodeLabel} onClose={() => setPhantomPlayback(null)} /></Suspense>}
    {statusDialog && <Modal className="status-dialog" title={statusDialog === 'want_to_watch' ? 'Хочу посмотреть' : statusDialog === 'watched' ? 'Отметить просмотренным' : 'Не интересно'} onClose={() => setStatusDialog(null)}>{statusDialog === 'watched' ? <WatchedDialog busy={busy} onClose={() => setStatusDialog(null)} onSubmit={(rating, notes) => void changeStatus('watched', rating || undefined, notes)} /> : <div className="dialog-actions"><button className="primary-button" disabled={busy} onClick={() => void changeStatus(statusDialog)}>Подтвердить</button><button className="secondary-button" onClick={() => setStatusDialog(null)}>Отмена</button></div>}</Modal>}
  </div>;
}

function PlayerLoading() { return <div className="modal-backdrop"><div className="glass-panel player-loading" role="status">Загружаем плеер…</div></div>; }

function WatchedDialog({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (rating: number, notes: string) => void }) { const [rating, setRating] = useState(0); const [notes, setNotes] = useState(''); return <><p className="muted">Оценка необязательна.</p><div className="rating-picker" role="group" aria-label="Оценка от 1 до 10">{Array.from({ length: 10 }, (_, index) => <button type="button" key={index + 1} className={index + 1 <= rating ? 'selected' : ''} aria-pressed={index + 1 === rating} aria-label={`Оценка ${index + 1}`} onClick={() => setRating(current => current === index + 1 ? 0 : index + 1)}>{index + 1}</button>)}</div><label className="dialog-field">Заметка<textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Заметка о фильме…" /></label><div className="dialog-actions"><button className="secondary-button" onClick={onClose}>Отмена</button><button className="primary-button" disabled={busy} onClick={() => onSubmit(rating, notes)}>{busy ? 'Сохраняем…' : 'Подтвердить'}</button></div></>; }

function RatingPanel({ item, onRated }: { item: Movie | null; onRated: (movie: Movie) => void }) { const [rating, setRating] = useState(item?.userRating || 0); const [notes, setNotes] = useState(item?.notes || ''); const [message, setMessage] = useState(''); useEffect(() => { setRating(item?.userRating || 0); setNotes(item?.notes || ''); }, [item?.userRating, item?.notes]); const submit = async (event: FormEvent) => { event.preventDefault(); if (!item?.listId || !rating) return; try { const result = await api.watched.rate(item.listId, { rating, notes, watched_at: new Date().toISOString() }); onRated(listItemToMovie(result.item)); setMessage('Оценка и отзыв сохранены'); } catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось сохранить оценку и отзыв'); } }; return <GlassPanel className="review-panel"><h2>Ваша оценка и отзыв</h2><div className="rating-picker">{Array.from({ length: 10 }, (_, index) => <button key={index + 1} className={index + 1 <= rating ? 'selected' : ''} onClick={() => setRating(index + 1)} type="button">{index + 1}</button>)}</div><form onSubmit={submit}><textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Напишите личный отзыв…" /><button className="secondary-button" disabled={!item?.listId || !rating}>Сохранить</button></form>{!item?.listId && <p className="muted">Сначала добавьте фильм в просмотренные.</p>}{message && <p className="form-message">{message}</p>}</GlassPanel>; }

function SourcesPanel({ movie, details, streamingLink, torrents, torrentOptions, onTorrentOptionsChange, sourceBusy, authenticated, jellyfinEnabled, onSearchTorrents, onPlayTorrent, onRefreshJellyfin, onWatch, onPhantomWatch, onPhantomStart, activePlayback, selectedSeason, onSeasonChange }: { movie: Movie; details: Raw; streamingLink: Raw | null; torrents: TorrentResult[]; torrentOptions: { resolution: string; hdr: boolean; russianAudio: boolean; subtitles: boolean; sort: 'best' | 'quality' | 'seeders' | 'size' }; onTorrentOptionsChange: (value: { resolution: string; hdr: boolean; russianAudio: boolean; subtitles: boolean; sort: 'best' | 'quality' | 'seeders' | 'size' }) => void; sourceBusy: boolean; authenticated: boolean; jellyfinEnabled: boolean; onSearchTorrents: () => void; onPlayTorrent: (torrent: TorrentResult) => void; onRefreshJellyfin: () => Promise<void>; onWatch: (item: PlaybackItem) => void; onPhantomWatch: (playback: PhantomWatchRequest) => void; onPhantomStart: () => void; activePlayback: PlaybackItem | null; selectedSeason: number; onSeasonChange: (season: number) => void }) {
  return <GlassPanel className="sources-panel">
    <div className="section-heading"><h2>Источники просмотра</h2><span className="muted">{sourceBusy ? 'Добавляем в TorrServer…' : 'доступные сервисы'}</span></div>
    <TrailerButton movie={movie} />
    {!authenticated ? <div className="guest-playback-note"><p>Войдите, чтобы открыть источники просмотра и синхронизировать прогресс.</p><Link className="primary-button" to={`/login?next=/${movie.mediaType}/${movie.id}`}>Войти</Link></div> : <div className="authenticated-sources">
    {jellyfinEnabled && <JellyfinAvailability movie={movie} onWatch={onWatch} activePlayback={activePlayback} approxMinutes={Number(details.episode_run_time?.[0]) || undefined} />}
    <PhantomAvailability movie={movie} details={details} onWatch={onPhantomWatch} onStart={onPhantomStart} />
    {movie.mediaType === 'tv' && <div className="torrent-season"><label>Сезон для поиска:</label><select value={selectedSeason} onChange={(event) => onSeasonChange(Number(event.target.value))}>{Array.from({ length: movie.seasons || 10 }, (_, index) => index + 1).map((number) => <option key={number} value={number}>Сезон {number}</option>)}</select></div>}
    <div className="torrent-filters"><select aria-label="Разрешение" value={torrentOptions.resolution} onChange={(event) => onTorrentOptionsChange({ ...torrentOptions, resolution: event.target.value })}><option value="">Любое качество</option>{['2160p', '1440p', '1080p', '720p', '576p', '480p'].map((value) => <option key={value} value={value}>{value}</option>)}</select><select aria-label="Сортировка" value={torrentOptions.sort} onChange={(event) => onTorrentOptionsChange({ ...torrentOptions, sort: event.target.value as typeof torrentOptions.sort })}><option value="best">Лучшие релизы</option><option value="quality">По качеству</option><option value="seeders">По сидам</option><option value="size">По размеру</option></select><label><input type="checkbox" checked={torrentOptions.russianAudio} onChange={(event) => onTorrentOptionsChange({ ...torrentOptions, russianAudio: event.target.checked })} /> Русская озвучка</label><label><input type="checkbox" checked={torrentOptions.subtitles} onChange={(event) => onTorrentOptionsChange({ ...torrentOptions, subtitles: event.target.checked })} /> Субтитры</label><label><input type="checkbox" checked={torrentOptions.hdr} onChange={(event) => onTorrentOptionsChange({ ...torrentOptions, hdr: event.target.checked })} /> HDR</label></div>
    <div className="source-actions"><button className="secondary-button" onClick={onSearchTorrents} disabled={sourceBusy}><Icon name="search" /> Найти торрент</button>{jellyfinEnabled && streamingLink?.jellyfin_url && <a className="secondary-button" href={streamingLink.jellyfin_url} target="_blank" rel="noreferrer">Открыть Jellyfin</a>}{jellyfinEnabled && streamingLink && !streamingLink.jellyfin_url && <button className="secondary-button" onClick={() => void onRefreshJellyfin()} disabled={sourceBusy}><Icon name="refresh" /> Обновить библиотеку</button>}</div>
    {torrents.length > 0 && <div className="source-results"><h3>Результаты Jackett <small>характеристики извлечены из имени релиза</small></h3>{torrents.slice(0, 20).map((torrent, index) => <TorrentResultRow torrent={torrent} key={`${torrent.title}-${index}`} disabled={sourceBusy} onPlay={onPlayTorrent} />)}</div>}
    </div>}
  </GlassPanel>;
}

function TorrentResultRow({ torrent, disabled, onPlay }: { torrent: TorrentResult; disabled: boolean; onPlay: (torrent: TorrentResult) => void }) {
  const release = torrent.release;
  const video = [release.resolution, release.source, release.videoCodec, release.hdr].filter(Boolean).join(' · ') || 'качество не указано';
  const audio = [...release.audio.studios, release.audio.type, release.audio.codec, release.audio.channels && `${release.audio.channels} ch`, release.audio.languages.length ? release.audio.languages.map((language) => language.toUpperCase()).join('/') : ''].filter(Boolean).join(' · ') || 'озвучка не указана';
  const subtitles = release.subtitles.present ? `субтитры ${release.subtitles.languages.length ? release.subtitles.languages.map((language) => language.toUpperCase()).join('/') : 'есть'}${release.subtitles.kind === 'forced' ? ' (forced)' : ''}` : 'субтитры не заявлены';
  const size = torrent.size ? `${(torrent.size / 1024 ** 3).toFixed(torrent.size >= 10 * 1024 ** 3 ? 0 : 1)} ГБ` : '';
  return <div className="source-result"><div><strong>{torrent.title}</strong><small>{video}</small><small>{audio}</small><small>{subtitles} · сиды {torrent.seeders || 0}{size ? ` · ${size}` : ''}{torrent.indexer ? ` · ${torrent.indexer}` : ''}</small></div><button className="secondary-button" onClick={() => onPlay(torrent)} disabled={disabled || !torrent.magnetUri} title={torrent.magnetUri ? 'Добавить в TorrServer' : 'Indexer не отдал magnet-ссылку'}><Icon name="plus" /> Добавить в TorrServer</button></div>;
}

function TrailerButton({ movie }: { movie: Movie }) {
  const [open, setOpen] = useState(false); const [loading, setLoading] = useState(false); const [trailer, setTrailer] = useState<Trailer | null>(null); const [message, setMessage] = useState('');
  const show = async () => { setOpen(true); setLoading(true); setMessage(''); try { const result = await api.trailers.get(movie.mediaType, movie.id); setTrailer(result.trailer); if (!result.found) setMessage('Трейлер не найден'); } catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось найти трейлер'); } finally { setLoading(false); } };
  return <div className="trailer-action"><button className="secondary-button" onClick={() => void show()}>▶ Трейлер</button>{open && <div className="trailer-modal"><button className="modal-close" onClick={() => setOpen(false)}>×</button>{loading ? <p>Ищем лучший трейлер…</p> : trailer ? <TrailerPlayer mediaType={movie.mediaType} tmdbId={movie.id} trailer={trailer} onTrailerChange={setTrailer} /> : <p>{message || 'Трейлер не найден'}</p>}</div>}</div>;
}

type EpisodeCardItem = { key: string; episode: number; name: string };

function EpisodeRail({ movie, season, items, selected, onSelect, approxMinutes }: { movie: Movie; season: number; items: EpisodeCardItem[]; selected: string; onSelect: (key: string) => void; approxMinutes?: number }) {
  const [progress, setProgress] = useState<Record<number, { position: number; duration: number; completed: boolean }>>({});
  useEffect(() => {
    let active = true;
    setProgress({});
    if (!season || !items.length) return () => { active = false; };
    void (async () => {
      const queue = [...new Set(items.map(item => item.episode).filter(number => number > 0))];
      const positions: Record<number, { position: number; duration: number; completed: boolean }> = {};
      await Promise.all(Array.from({ length: Math.min(5, queue.length) }, async () => {
        while (queue.length && active) {
          const number = queue.shift();
          if (!number) continue;
          try {
            const saved = await api.streaming.phantomProgress({ tmdbId: movie.id, mediaType: 'tv', season, episode: number });
            positions[number] = { position: saved.position, duration: saved.duration, completed: saved.completed };
          } catch { /* A failed progress lookup must not block episode selection. */ }
        }
      }));
      if (active) setProgress(positions);
    })();
    return () => { active = false; };
  }, [movie.id, season, items]);

  if (!items.length) return <p className="title-episode-empty">Серий для этого сезона пока нет.</p>;
  return <div className="title-episode-section"><div className="title-episode-heading"><span className="title-section-kicker">ВЫБЕРИТЕ СЕРИЮ</span><h3>Сезон {season}</h3></div><div className="title-episode-list">{items.map(item => {
    const saved = progress[item.episode];
    const percent = saved?.duration > 0 ? Math.min(100, Math.round(saved.position / saved.duration * 100)) : 0;
    return <button type="button" key={item.key} className={`title-episode-card ${selected === item.key ? 'selected' : ''}`} aria-pressed={selected === item.key} onClick={() => onSelect(item.key)}><span className="title-episode-image"><Icon name="film" />{movie.backdrop && <img src={movie.backdrop} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}{saved?.completed && <span className="title-episode-done"><Icon name="check" /></span>}</span><span className="title-episode-copy"><span className="title-episode-number">СЕРИЯ {item.episode}</span><strong>{item.name}</strong><small>{approxMinutes && approxMinutes > 0 ? `≈ ${approxMinutes} мин` : 'Время не указано'}{saved?.completed ? ' · Просмотрено' : percent > 2 ? ` · Продолжить ${percent}%` : ''}</small>{percent > 2 && !saved?.completed && <span className="title-episode-progress"><i style={{ width: `${percent}%` }} /></span>}</span><Icon name="play" className="title-episode-play" /></button>;
  })}</div></div>;
}

function PhantomAvailability({ movie, details, onWatch, onStart }: { movie: Movie; details: Raw; onWatch: (playback: PhantomWatchRequest) => void; onStart: () => void }) {
  const [state, setState] = useState<'idle' | 'checking' | 'missing' | 'found' | 'error'>('idle');
  const [voices, setVoices] = useState<{ id: string; name: string; quality?: string }[]>([]);
  const [seasons, setSeasons] = useState<number[]>([]); const [season, setSeason] = useState(0);
  const [translationId, setTranslationId] = useState(''); const [episodes, setEpisodes] = useState<{ episode: number; name: string }[]>([]); const [episode, setEpisode] = useState(0);
  const [onlineSource, setOnlineSource] = useState<'phantom' | 'videohub' | 'rezka'>('phantom');
  const [loadingSelection, setLoadingSelection] = useState(false); const [starting, setStarting] = useState(false);
  const episodeListsRef = useRef(new Map<string, { episode: number; name: string }[]>()); const switchingRef = useRef(false); const selectionRequestRef = useRef(0);
  const metadata = { tmdbId: movie.id, mediaType: movie.mediaType, title: movie.title, originalTitle: movie.originalTitle, imdbId: movie.imdbId || details.external_ids?.imdb_id || details.imdb_id, kinopoiskId: details.kinopoisk_id, year: movie.year, originalLanguage: details.original_language };
  useEffect(() => { episodeListsRef.current.clear(); switchingRef.current = false; setState('idle'); setVoices([]); setSeasons([]); setSeason(0); setTranslationId(''); setEpisodes([]); setEpisode(0); }, [movie.id, movie.mediaType]);
  const loadEpisodes = async (nextSeason: number, nextTranslation: string) => {
    if (!nextSeason || !nextTranslation) return;
    const requestId = ++selectionRequestRef.current;
    const requestedSource = onlineSource;
    setLoadingSelection(true); setEpisodes([]); setEpisode(0);
    try { const result = await api.streaming.phantomEpisodes({ ...metadata, season: nextSeason, translationId: nextTranslation, source: requestedSource }); if (requestId !== selectionRequestRef.current) return; setOnlineSource(result.source); episodeListsRef.current.set(`${result.source}:${nextTranslation}:${nextSeason}`, result.episodes); setEpisodes(result.episodes); setEpisode(result.episodes[0]?.episode || 0); }
    catch { if (requestId === selectionRequestRef.current) setState('error'); } finally { if (requestId === selectionRequestRef.current) setLoadingSelection(false); }
  };
  const loadVoices = async (nextSeason: number, sourceOverride = onlineSource) => {
    const requestId = ++selectionRequestRef.current;
    const requestedSource = sourceOverride;
    setSeason(nextSeason); setVoices([]); setTranslationId(''); setEpisodes([]); setEpisode(0); setLoadingSelection(true);
    try { const result = await api.streaming.phantomVoices({ ...metadata, title: movie.title, tmdbId: movie.id, season: nextSeason, source: requestedSource }); if (requestId !== selectionRequestRef.current) return false; setOnlineSource(result.source); setVoices(result.voices); const first = result.voices[0]?.id || ''; setTranslationId(first); if (first) { const episodesResult = await api.streaming.phantomEpisodes({ ...metadata, season: nextSeason, translationId: first, source: result.source }); if (requestId !== selectionRequestRef.current) return false; setOnlineSource(episodesResult.source); episodeListsRef.current.set(`${episodesResult.source}:${first}:${nextSeason}`, episodesResult.episodes); setEpisodes(episodesResult.episodes); setEpisode(episodesResult.episodes[0]?.episode || 0); } return true; }
    catch { if (requestId === selectionRequestRef.current) setState('error'); return false; } finally { if (requestId === selectionRequestRef.current) setLoadingSelection(false); }
  };
  const check = async () => {
    setState('checking');
    try {
      const result = await api.streaming.phantomCheck(metadata);
      if (!result.available) { setState(result.unavailable ? 'error' : 'missing'); return; }
      setOnlineSource(result.source);
      if (movie.mediaType === 'movie') { setVoices(result.voices || []); setTranslationId(result.voices?.[0]?.id || ''); }
      else { const nextSeasons = result.seasons || []; setSeasons(nextSeasons); if (nextSeasons[0] && !await loadVoices(nextSeasons[0], result.source)) return; }
      setState('found');
    } catch { setState('error'); }
  };
  const episodesForSeason = async (targetSeason: number) => {
    const cacheKey = `${onlineSource}:${translationId}:${targetSeason}`;
    const cached = episodeListsRef.current.get(cacheKey); if (cached) return cached;
    const result = await api.streaming.phantomEpisodes({ ...metadata, season: targetSeason, translationId, source: onlineSource });
    setOnlineSource(result.source); episodeListsRef.current.set(`${result.source}:${translationId}:${targetSeason}`, result.episodes); return result.episodes;
  };
  const adjacentEpisode = async (targetSeason: number, targetEpisode: number, direction: -1 | 1) => {
    const current = await episodesForSeason(targetSeason); const index = current.findIndex((item) => item.episode === targetEpisode);
    if (index >= 0 && current[index + direction]) return { season: targetSeason, ...current[index + direction] };
    const orderedSeasons = [...seasons].sort((a, b) => a - b); const seasonIndex = orderedSeasons.indexOf(targetSeason);
    for (let i = seasonIndex + direction; i >= 0 && i < orderedSeasons.length; i += direction) { const candidates = await episodesForSeason(orderedSeasons[i]); if (candidates.length) return { season: orderedSeasons[i], ...(direction > 0 ? candidates[0] : candidates[candidates.length - 1]) }; }
    return undefined;
  };
  const start = async (targetSeason = season, episodeToPlay = episode) => {
    if (switchingRef.current) return;
    onStart();
    switchingRef.current = true; setStarting(true);
    try {
      const currentEpisodes = movie.mediaType === 'tv' ? await episodesForSeason(targetSeason) : []; const current = currentEpisodes.find((item) => item.episode === episodeToPlay);
      const playback = await api.streaming.phantomPlayback({ ...metadata, tmdb_id: movie.id, media_type: movie.mediaType, source: onlineSource, translation_id: translationId || undefined, season: movie.mediaType === 'tv' ? targetSeason : undefined, episode: movie.mediaType === 'tv' ? episodeToPlay : undefined, episode_title: current?.name });
      const previous = movie.mediaType === 'tv' ? await adjacentEpisode(targetSeason, episodeToPlay, -1) : undefined; const next = movie.mediaType === 'tv' ? await adjacentEpisode(targetSeason, episodeToPlay, 1) : undefined;
      if (movie.mediaType === 'tv') { setSeason(targetSeason); setEpisodes(currentEpisodes); setEpisode(episodeToPlay); }
      const label = (item?: { season: number; episode: number; name: string }) => item ? `S${String(item.season).padStart(2, '0')}E${String(item.episode).padStart(2, '0')} — ${item.name}` : undefined;
      onWatch({ playback, resumeKey: `${movie.id}:${movie.mediaType}:${movie.mediaType === 'tv' ? targetSeason : 0}:${movie.mediaType === 'tv' ? episodeToPlay : 0}`, translationId: translationId || undefined, ...(movie.mediaType === 'tv' ? { season: targetSeason, episode: episodeToPlay, episodeTitle: current?.name } : {}), ...(previous ? { onPreviousEpisode: () => start(previous.season, previous.episode), previousEpisodeLabel: label(previous) } : {}), ...(next ? { onNextEpisode: () => start(next.season, next.episode), nextEpisodeLabel: label(next) } : {}) });
    } catch { setState('error'); } finally { switchingRef.current = false; setStarting(false); }
  };
  return <section className="jellyfin-availability" aria-live="polite">
    <div className="jellyfin-availability-heading"><span className="eyebrow">ОНЛАЙН</span>{state === 'found' && <strong>✓ {movie.mediaType === 'tv' ? 'Сериал найден' : 'Фильм найден'}</strong>}</div>
    {state === 'idle' && <button className="secondary-button" onClick={() => void check()}>Проверить онлайн</button>}
    {state === 'checking' && <span className="jellyfin-message">Проверяем онлайн-источник…</span>}
    {state === 'missing' && <span className="jellyfin-message">Онлайн-версия не найдена</span>}
    {state === 'error' && <div className="jellyfin-error"><span>Phantom, VideoHUB и Rezka временно недоступны</span><button className="secondary-button" onClick={() => void check()}>Повторить</button></div>}
    {state === 'found' && movie.mediaType === 'tv' && <div className="jellyfin-selectors">
      <label><span>Сезон</span><select value={season} onChange={(event) => void loadVoices(Number(event.target.value))}>{seasons.map((number) => <option key={number} value={number}>Сезон {number}</option>)}</select></label>
      <label><span>Озвучка</span><select value={translationId} onChange={(event) => { setTranslationId(event.target.value); void loadEpisodes(season, event.target.value); }} disabled={loadingSelection || !voices.length}>{voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}{voice.quality ? ` · ${voice.quality}` : ''}</option>)}</select></label>
      <label><span>Серия</span><select value={episode} onChange={(event) => setEpisode(Number(event.target.value))} disabled={loadingSelection || !episodes.length}>{episodes.map((item) => <option key={item.episode} value={item.episode}>{item.episode}. {item.name}</option>)}</select></label>
    </div>}
    {state === 'found' && movie.mediaType === 'movie' && <div className="jellyfin-selectors"><label><span>Озвучка</span><select value={translationId} onChange={(event) => setTranslationId(event.target.value)}>{voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}{voice.quality ? ` · ${voice.quality}` : ''}</option>)}</select></label></div>}
    {state === 'found' && movie.mediaType === 'movie' && !voices.length && <p className="title-episode-empty">Доступных озвучек пока нет.</p>}
    {state === 'found' && movie.mediaType === 'tv' && <EpisodeRail movie={movie} season={season} items={episodes.map(item => ({ key: String(item.episode), episode: item.episode, name: item.name }))} selected={String(episode)} onSelect={value => setEpisode(Number(value))} approxMinutes={Number(details.episode_run_time?.[0]) || undefined} />}
    {state === 'found' && <button className="primary-button jellyfin-watch" disabled={starting || !translationId || (movie.mediaType === 'tv' && (!season || !episode || loadingSelection))} onClick={() => void start()}><Icon name="play" /> {starting ? 'Запускаем…' : 'Смотреть онлайн'}</button>}
  </section>;
}

function JellyfinAvailability({ movie, onWatch, activePlayback, approxMinutes }: { movie: Movie; onWatch: (item: PlaybackItem) => void; activePlayback: PlaybackItem | null; approxMinutes?: number }) {
  const [state, setState] = useState<'idle' | 'checking' | 'missing' | 'found' | 'error'>('idle');
  const [itemId, setItemId] = useState('');
  const [itemTitle, setItemTitle] = useState('');
  const [seasons, setSeasons] = useState<JellyfinSeason[]>([]);
  const [seasonId, setSeasonId] = useState('');
  const [episodes, setEpisodes] = useState<JellyfinEpisode[]>([]);
  const [episodeId, setEpisodeId] = useState('');
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const episodesRequestRef = useRef(0);

  useEffect(() => {
    setState('idle'); setItemId(''); setItemTitle(''); setSeasons([]); setSeasonId(''); setEpisodes([]); setEpisodeId('');
  }, [movie.id, movie.mediaType]);

  const loadEpisodes = async (seriesId: string, nextSeasonId: string, preferredEpisodeId?: string) => {
    const requestId = ++episodesRequestRef.current;
    setSeasonId(nextSeasonId); setEpisodes([]); setEpisodeId(''); setLoadingEpisodes(true);
    try {
      const result = await api.streaming.jellyfinEpisodes(seriesId, nextSeasonId, movie.id);
      if (requestId !== episodesRequestRef.current) return;
      setEpisodes(result.episodes);
      setEpisodeId(result.episodes.some((episode) => episode.id === preferredEpisodeId) ? preferredEpisodeId! : (result.episodes[0]?.id || ''));
    } catch {
      if (requestId === episodesRequestRef.current) setState('error');
    } finally { if (requestId === episodesRequestRef.current) setLoadingEpisodes(false); }
  };

  useEffect(() => {
    if (!activePlayback?.seriesId || activePlayback.seriesId !== itemId || !activePlayback.seasonId) return;
    if (activePlayback.seasonId === seasonId) {
      setEpisodeId(activePlayback.id);
    } else {
      void loadEpisodes(itemId, activePlayback.seasonId, activePlayback.id);
    }
  }, [activePlayback?.id, activePlayback?.seasonId, activePlayback?.seriesId]);

  const check = async () => {
    setState('checking'); setItemId(''); setSeasons([]); setEpisodes([]); setEpisodeId('');
    try {
      const result = await api.streaming.checkJellyfin({ tmdbId: movie.id, mediaType: movie.mediaType, title: movie.title, originalTitle: movie.originalTitle, year: movie.year });
      if (!result.found || !result.itemId) { setState('missing'); return; }
      setItemId(result.itemId); setItemTitle(result.title || movie.title); setState('found');
      if (movie.mediaType === 'tv') {
        const seasonResult = await api.streaming.jellyfinSeasons(result.itemId, movie.id);
        setSeasons(seasonResult.seasons);
        if (seasonResult.seasons[0]) await loadEpisodes(result.itemId, seasonResult.seasons[0].id);
      }
    } catch { setState('error'); }
  };

  const selectedEpisode = episodes.find((episode) => episode.id === episodeId);
  const watchId = movie.mediaType === 'movie' ? itemId : episodeId;
  const watchTitle = movie.mediaType === 'movie' ? itemTitle : selectedEpisode?.name || movie.title;

  return <section className="jellyfin-availability" aria-live="polite">
    <div className="jellyfin-availability-heading"><span className="eyebrow">JELLYFIN</span>{state === 'found' && <strong>✓ {movie.mediaType === 'tv' ? 'Сериал найден' : 'Фильм найден'}</strong>}</div>
    {state === 'idle' && <button className="secondary-button" onClick={() => void check()}>Проверить в Jellyfin</button>}
    {state === 'checking' && <span className="jellyfin-message">Проверяем…</span>}
    {state === 'missing' && <span className="jellyfin-message">Нет в Jellyfin</span>}
    {state === 'error' && <div className="jellyfin-error"><span>Не удалось подключиться к Jellyfin</span><button className="secondary-button" onClick={() => void check()}>Повторить</button></div>}
    {state === 'found' && movie.mediaType === 'tv' && <div className="jellyfin-selectors">
      <label><span>Сезон</span><select value={seasonId} onChange={(event) => void loadEpisodes(itemId, event.target.value)} disabled={!seasons.length || loadingEpisodes}>{seasons.length ? seasons.map((season) => <option key={season.id} value={season.id}>{season.name}</option>) : <option>Нет доступных сезонов</option>}</select></label>
      <label><span>Серия</span><select value={episodeId} onChange={(event) => setEpisodeId(event.target.value)} disabled={loadingEpisodes || !episodes.length}><option value="">{loadingEpisodes ? 'Загружаем серии…' : 'Выберите серию'}</option>{episodes.map((episode) => <option key={episode.id} value={episode.id}>{episodeLabel(episode)}</option>)}</select></label>
    </div>}
    {state === 'found' && movie.mediaType === 'tv' && !loadingEpisodes && <EpisodeRail movie={movie} season={seasons.find(item => item.id === seasonId)?.number || selectedEpisode?.season || 0} items={episodes.map(item => ({ key: item.id, episode: item.episode, name: item.name }))} selected={episodeId} onSelect={setEpisodeId} approxMinutes={approxMinutes} />}
    {state === 'found' && <button className="primary-button jellyfin-watch" disabled={!watchId || loadingEpisodes} onClick={() => onWatch({ id: watchId, title: watchTitle, seriesId: movie.mediaType === 'tv' ? itemId : undefined, seasonId: selectedEpisode?.seasonId, season: selectedEpisode?.season, episode: selectedEpisode?.episode })}><Icon name="play" /> Смотреть</button>}
  </section>;
}

function episodeLabel(episode: JellyfinEpisode) {
  return `S${String(episode.season).padStart(2, '0')}E${String(episode.episode).padStart(2, '0')} — ${episode.name}`;
}

export function ProfilePage() { const { user, setUser, logout } = useAuth(); const navigate = useNavigate(); const [stats, setStats] = useState<{ total: number; counts: Record<string, number>; avgRating: number } | null>(null); const [editing, setEditing] = useState(false); const [username, setUsername] = useState(user?.username || ''); const [email, setEmail] = useState(user?.email || ''); const [currentPassword, setCurrentPassword] = useState(''); const [newPassword, setNewPassword] = useState(''); const [message, setMessage] = useState(''); const [theme, setTheme] = useState(localStorage.getItem('kinolike-theme') || 'dark'); useEffect(() => { api.stats.overview().then(setStats).catch(() => setStats({ total: 0, counts: {}, avgRating: 0 })); document.documentElement.dataset.theme = theme; localStorage.setItem('kinolike-theme', theme); }, [theme]); if (!user) return null; const save = async (event: FormEvent) => { event.preventDefault(); try { const result = await api.auth.updateProfile({ username: username.trim(), email: email.trim() }); setUser(result.user); setEditing(false); setMessage('Профиль сохранён'); } catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось сохранить профиль'); } }; const setStreamingSource = async (preferred_streaming_source: 'phantom' | 'videohub' | 'rezka') => { try { const result = await api.auth.updateProfile({ preferred_streaming_source }); setUser(result.user); setMessage('Источник онлайн-просмотра сохранён'); } catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось сохранить источник'); } }; const exportData = async () => { const data = await api.lists.exportAll(); const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `kinolike-export-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url); }; const changePassword = async (event: FormEvent) => { event.preventDefault(); try { await api.auth.changePassword(currentPassword, newPassword); setCurrentPassword(''); setNewPassword(''); setMessage('Пароль изменён'); } catch (error) { setMessage(error instanceof Error ? error.message : 'Не удалось изменить пароль'); } }; const importData = async (event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (!file) return; try { const text = await file.text(); const items = JSON.parse(text); const result = await api.lists.importAll(items); setMessage(`Импортировано ${result.count} записей`); } catch (error) { setMessage(error instanceof Error ? error.message : 'Ошибка импорта'); } }; return <div className="profile-page glass-panel"><h1>Профиль</h1>{message && <p className="form-message">{message}</p>}<div className="profile-stats"><p>Фильмов и сериалов в списке: <strong>{stats?.total || 0}</strong></p>{stats && stats.avgRating > 0 && <p>Средняя оценка: <strong>{stats.avgRating.toFixed(1)}</strong></p>}</div>{editing ? <form onSubmit={save} className="profile-form"><label>Имя<input value={username} onChange={(e) => setUsername(e.target.value)} /></label><label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" /></label><div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setEditing(false)}>Отмена</button><button type="submit" className="primary-button">Сохранить</button></div></form> : <div className="profile-info"><p><strong>{user.username}</strong></p><p>{user.email}</p><button className="secondary-button" onClick={() => setEditing(true)}>Редактировать</button></div>}<section className="profile-form streaming-source-setting"><h3>Источник онлайн-просмотра</h3><p className="muted">Если выбранный источник недоступен, KinoLike автоматически попробует следующий.</p><div className="streaming-source-options" role="radiogroup" aria-label="Источник онлайн-просмотра">{([['phantom', 'Phantom'], ['videohub', 'VideoHUB'], ['rezka', 'Rezka · 720p']] as const).map(([value, label]) => <label key={value} className={user.preferred_streaming_source === value ? 'selected' : ''}><input type="radio" name="streaming-source" value={value} checked={user.preferred_streaming_source === value} onChange={() => void setStreamingSource(value)} /> <strong>{label}</strong>{value === 'phantom' && <small>По умолчанию</small>}</label>)}</div></section><form onSubmit={changePassword} className="profile-form"><h3>Изменить пароль</h3><label>Текущий пароль<input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></label><label>Новый пароль<input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></label><button type="submit" className="primary-button" disabled={!currentPassword || !newPassword}>Изменить пароль</button></form><div className="profile-data"><h3>Данные</h3><button className="secondary-button" onClick={() => void exportData()}>Экспорт данных</button><label className="secondary-button" style={{cursor:'pointer'}}>Импорт данных<input type="file" accept=".json" onChange={importData} style={{display:'none'}} /></label></div><button className="secondary-button" onClick={() => { logout(); navigate('/'); }} style={{marginTop:16,color:'var(--error)'}}>Выйти</button></div>; }

type PersonFilter = 'all' | MediaType;
type PersonSort = 'popular' | 'new' | 'old' | 'imdb';

function personWorkKey(work: PersonWork) {
  return work.tmdb_id && work.media_type
    ? `${work.media_type}:${work.tmdb_id}`
    : `imdb:${work.imdb_title_id || work.credit_id}`;
}

function personStatusLabel(status?: ListStatus | null) {
  if (status === 'watched') return 'Просмотрено';
  if (status === 'want_to_watch') return 'Хочу посмотреть';
  return 'Не добавлено';
}

function PersonWorkCard({ work, busy, onStatus }: {
  work: PersonWork;
  busy: boolean;
  onStatus: (work: PersonWork, status: ListStatus) => Promise<void>;
}) {
  const movie = personWorkToMovie(work);
  return <div className="person-work-card">
    <MovieCard movie={movie} compact showActions={false} />
    <div className="person-work-footer">
      <span className={`person-work-status ${work.status || 'none'}`}>{personStatusLabel(work.status)}</span>
      {work.can_add ? <div className="person-work-actions">
        <button className={work.status === 'want_to_watch' ? 'active' : ''} disabled={busy} onClick={() => void onStatus(work, 'want_to_watch')}>Хочу</button>
        <button className={work.status === 'watched' ? 'active' : ''} disabled={busy} onClick={() => void onStatus(work, 'watched')}>Просмотрено</button>
      </div> : <small>Точная связь с TMDB пока не найдена</small>}
    </div>
  </div>;
}

export function PersonPage() {
  const { id } = useParams();
  const [person, setPerson] = useState<Raw | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<PersonFilter>('all');
  const [sort, setSort] = useState<PersonSort>('popular');
  const [visibleCount, setVisibleCount] = useState(60);
  const [busyKey, setBusyKey] = useState('');
  const [statusOverrides, setStatusOverrides] = useState<Record<string, { status: ListStatus; list_id: number }>>({});

  useEffect(() => {
    setPerson(null);
    setError('');
    setStatusOverrides({});
    api.tmdb.person(Number(id)).then(setPerson).catch((requestError) => {
      setError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить персону');
    });
  }, [id]);
  useEffect(() => setVisibleCount(60), [filter, sort]);

  const applyOverride = (work: PersonWork): PersonWork => {
    const override = statusOverrides[personWorkKey(work)];
    return override ? { ...work, ...override } : work;
  };
  const filmography = useMemo(() => {
    const works = ((person?.filmography || []) as PersonWork[])
      .map(applyOverride)
      .filter((work) => filter === 'all' || work.media_type === filter);
    return works.sort((left, right) => {
      if (sort === 'new') return (right.year || -1) - (left.year || -1);
      if (sort === 'old') return (left.year || Number.MAX_SAFE_INTEGER) - (right.year || Number.MAX_SAFE_INTEGER);
      if (sort === 'imdb') return (right.imdb_rating || -1) - (left.imdb_rating || -1)
        || (right.imdb_votes || 0) - (left.imdb_votes || 0);
      return right.work_score - left.work_score || (right.imdb_votes || 0) - (left.imdb_votes || 0);
    });
  }, [person, statusOverrides, filter, sort]);

  const setWorkStatus = async (work: PersonWork, status: ListStatus) => {
    if (!work.tmdb_id || !work.media_type) return;
    const key = personWorkKey(work);
    setBusyKey(key);
    setError('');
    try {
      const result = work.list_id
        ? await api.lists.update(work.list_id, { status, watched_at: status === 'watched' ? new Date().toISOString() : undefined })
        : await api.lists.add(work.tmdb_id, work.media_type, status);
      setStatusOverrides((current) => ({
        ...current,
        [key]: { status: result.item.status, list_id: Number(result.item.id) },
      }));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Не удалось обновить список');
    } finally {
      setBusyKey('');
    }
  };

  if (error && !person) return <div className="empty-page glass-panel"><h2>Персона недоступна</h2><p>{error}</p></div>;
  if (!person) return <div className="empty-page glass-panel"><span className="empty-icon">◌</span><p>Загружаем информацию…</p></div>;
  const visibleWorks = filmography.slice(0, visibleCount);

  return <div className="person-page">
    <div className="person-header glass-panel">
      {person.profile_path ? <img src={`/api/tmdb/image?path=${encodeURIComponent(person.profile_path)}&size=w342`} alt={person.name} /> : <span className="person-placeholder">👤</span>}
      <div><p className="eyebrow">АКТЁР / СОЗДАТЕЛЬ</p><h1>{person.name}</h1><p>{person.birthday ? `Родился: ${person.birthday}` : ''}{person.place_of_birth ? ` · ${person.place_of_birth}` : ''}</p>{person.imdb_id && <p className="person-imdb-id">IMDb ID: {person.imdb_id}</p>}<div className="person-bio">{person.biography || 'Биография отсутствует.'}</div></div>
    </div>
    {error && <p className="error-message detail-error">{error}</p>}
    <section className="person-filmography">
      <div className="section-heading"><h2>Фильмография</h2><span className="muted">{filmography.length} работ</span></div>
      <GlassPanel className="person-filmography-toolbar">
        <div className="recs-tabs" aria-label="Фильтр фильмографии">{([['all', 'Все'], ['movie', 'Фильмы'], ['tv', 'Сериалы']] as [PersonFilter, string][]).map(([value, label]) => <button key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{label}</button>)}</div>
        <label>Сортировка<select value={sort} onChange={(event) => setSort(event.target.value as PersonSort)}><option value="popular">Популярные</option><option value="new">Новые</option><option value="old">Старые</option><option value="imdb">IMDb</option></select></label>
      </GlassPanel>
      {visibleWorks.length > 0 ? <div className="person-work-grid">{visibleWorks.map((work) => <PersonWorkCard key={personWorkKey(work)} work={work} busy={busyKey === personWorkKey(work)} onStatus={setWorkStatus} />)}</div> : <div className="empty-page glass-panel"><p>Для выбранного фильтра работ нет.</p></div>}
      {visibleCount < filmography.length && <div className="load-more"><button className="secondary-button" onClick={() => setVisibleCount((count) => count + 60)}>Показать ещё</button></div>}
    </section>
  </div>;
}
