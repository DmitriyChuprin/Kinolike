import { startTransition, useEffect, useRef, useState } from 'react';
import { GenreCard, HeroMovie, MemoizedMovieRow as MovieRow } from '../components/ui';
import { Icon } from '../components/Icon';
import { Link, useNavigate } from 'react-router-dom';
import { api, imageUrl, listItemToMovie, recommendationToMovie, tmdbListToMovies, toMovie, type NewEpisode, type PhantomContinuePosition, type PremiereSection, type StreamingTrending } from '../services/api';
import { useAuth } from '../App';
import type { Genre, Movie } from '../types';

type ContinueItem = PhantomContinuePosition & { movie: Movie };
type StreamingService = StreamingTrending['service'];
const streamingServices: { id: StreamingService; label: string }[] = [{ id: 'kion', label: 'KION' }, { id: 'wink', label: 'Wink' }, { id: 'premier', label: 'PREMIER' }];
const premiereSections: { id: PremiereSection; title: string }[] = [{ id: 'movies', title: 'Новые фильмы' }, { id: 'series', title: 'Новые сериалы' }, { id: 'russian', title: 'Российские новинки' }, { id: 'upcoming', title: 'Скоро выйдут' }];
const premiereDateLabel = (date: string) => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
function preloadHeroImage(movie: Movie | undefined) {
  const source = movie?.backdrop || movie?.poster;
  if (!source) return;
  const image = new Image();
  image.fetchPriority = 'high';
  image.src = source;
}

function formatTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds)); const hours = Math.floor(total / 3600); const minutes = Math.floor((total % 3600) / 60);
  return hours ? `${hours} ч ${String(minutes).padStart(2, '0')} мин` : `${minutes} мин`;
}

function ContinueWatching({ items, loading, onRemove, onPlay, openingKey }: { items: ContinueItem[]; loading: boolean; onRemove: (item: ContinueItem) => void; onPlay: (item: ContinueItem) => void; openingKey: string | null }) {
  return <section className="movie-row continue-section" aria-label="Продолжить просмотр">
    <div className="section-heading"><div><span className="netflix-home-kicker">ВАША ИСТОРИЯ</span><h2>Продолжить просмотр</h2></div></div>
    {loading ? <p className="netflix-home-inline-state" role="status">Загружаем историю просмотров…</p> : items.length === 0 ? <p className="netflix-home-inline-state">Здесь появятся фильмы и сериалы, которые вы начали смотреть.</p> :
    <div className="movie-row-track continue-row-track">
      {items.map((item) => {
        const percent = item.duration > 0 ? Math.max(0, Math.min(100, item.position / item.duration * 100)) : 0;
        const episode = item.mediaType === 'tv' && item.season && item.episode ? `${item.season} сезон · ${item.episode} серия` : '';
        const time = item.duration > 0 ? `Осталось ${formatTime(item.duration - item.position)}` : `На ${formatTime(item.position)}`;
        const key = `${item.mediaType}-${item.tmdbId}-${item.season || 0}-${item.episode || 0}`;
        const opening = openingKey === key;
        const artwork = item.movie.backdropPath ? imageUrl(item.movie.backdropPath, 'w780')
          : item.movie.posterPath ? imageUrl(item.movie.posterPath, 'w342') : item.movie.backdrop || item.movie.poster;
        return <article className="continue-card" key={key}>
          <button className="continue-remove" type="button" onClick={() => onRemove(item)} aria-label={`Убрать «${item.movie.title}» из продолжения просмотра`}>×</button>
          <button className="continue-card-link" type="button" onClick={() => onPlay(item)} disabled={opening} aria-busy={opening} aria-label={`Продолжить: ${item.movie.title}${episode ? `, ${episode}` : ''}`}>
          <div className="continue-image">{artwork ? <img src={artwork} alt="" loading="lazy" decoding="async" /> : <span className="poster-placeholder"><Icon name="film" /></span>}<span className="play-float"><Icon name="play" /></span><span className="watch-progress" role="progressbar" aria-label={`Просмотрено: ${item.movie.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><i style={{ width: `${percent}%` }} /></span></div>
          <div className="continue-copy"><strong>{item.movie.title}</strong><small>{[episode, time].filter(Boolean).join(' · ')}</small><span className="continue-watch">{opening ? 'Открываем…' : <>Смотреть дальше <Icon name="right" /></>}</span></div>
          </button>
        </article>;
      })}
    </div>}
  </section>;
}

function NewEpisodes({ items, onPlay, openingKey }: { items: NewEpisode[]; onPlay: (item: NewEpisode) => void; openingKey: string | null }) {
  if (!items.length) return null;
  return <section className="movie-row new-episodes-section" aria-label="Новые серии">
    <div className="section-heading"><div><span className="netflix-home-kicker">ПРОДОЛЖЕНИЕ ИСТОРИИ</span><h2>Новые серии</h2></div></div>
    <div className="movie-row-track new-episodes-track" aria-roledescription="carousel" aria-label="Вышедшие непросмотренные серии">
      {items.map(item => {
        const key = `${item.tmdbId}-${item.season}-${item.episode}`;
        const opening = openingKey === key;
        const date = new Date(`${item.airDate}T12:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
        return <button className="new-episode-card" key={key} type="button" onClick={() => onPlay(item)} disabled={opening} aria-busy={opening} aria-label={`${item.title}, сезон ${item.season}, серия ${item.episode}, вышла ${date}`}>
          <span className="new-episode-image">{item.backdropPath || item.posterPath ? <img src={imageUrl(item.backdropPath || item.posterPath, 'w780')} alt="" loading="lazy" decoding="async" /> : <span className="poster-placeholder"><Icon name="film" /></span>}<span className="play-float"><Icon name="play" /></span></span>
          <span className="new-episode-copy"><strong>{item.title}</strong><span>Сезон {item.season} · Серия {item.episode}</span><small>{item.episodeTitle || `Серия ${item.episode}`} · {date}</small></span>
        </button>;
      })}
    </div>
  </section>;
}

export function HomePage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [heroRetry, setHeroRetry] = useState(0);
  const [heroes, setHeroes] = useState<Movie[]>([]);
  const [heroLoading, setHeroLoading] = useState(true);
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroEpoch, setHeroEpoch] = useState(0);
  const [heroInteracting, setHeroInteracting] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const heroPauseUntil = useRef(0);
  const heroHasChanged = useRef(false);
  const heroTouchStart = useRef<{ x: number; y: number } | null>(null);
  const [popular, setPopular] = useState<Movie[]>([]);
  const [cinema, setCinema] = useState<Movie[]>([]);
  const [topRated, setTopRated] = useState<Movie[]>([]);
  const [tvTrending, setTvTrending] = useState<Movie[]>([]);
  const [premieres, setPremieres] = useState<Record<PremiereSection, { movie: Movie; date: string }[]>>({ movies: [], series: [], russian: [], upcoming: [] });
  const [trendingService, setTrendingService] = useState<StreamingService>(() => {
    const saved = localStorage.getItem('streamingTrendingService') as StreamingService;
    return streamingServices.some(service => service.id === saved) ? saved : 'kion';
  });
  const [streamingTrending, setStreamingTrending] = useState<Movie[]>([]);
  const [streamingLoading, setStreamingLoading] = useState(true);
  const [streamingUnavailable, setStreamingUnavailable] = useState(false);
  const [want, setWant] = useState<Movie[]>([]);
  const [continueWatching, setContinueWatching] = useState<ContinueItem[]>([]);
  const [newEpisodes, setNewEpisodes] = useState<NewEpisode[]>([]);
  const [continueLoading, setContinueLoading] = useState(false);
  const [recommended, setRecommended] = useState<Movie[]>([]);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [heroError, setHeroError] = useState('');
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const openingRef = useRef(false);
  const hero = heroes[heroIndex] || null;
  const selectHero = (index: number, manual = true) => {
    if (!heroes.length) return;
    if (manual) heroPauseUntil.current = Date.now() + 30_000;
    heroHasChanged.current = true;
    setHeroIndex((index + heroes.length) % heroes.length);
    setHeroEpoch(value => value + 1);
  };
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  const removeContinue = async (item: ContinueItem) => {
    try {
      await api.streaming.removeContinue({ tmdbId: item.tmdbId, mediaType: item.mediaType, ...(item.mediaType === 'tv' ? { season: item.season || undefined, episode: item.episode || undefined } : {}) });
      setContinueWatching(current => current.filter((candidate) => candidate.tmdbId !== item.tmdbId || candidate.mediaType !== item.mediaType || candidate.season !== item.season || candidate.episode !== item.episode));
    } catch { /* Keep the card visible when the server did not confirm deletion. */ }
  };
  const playContinue = (item: ContinueItem) => {
    // This ref closes the gap before React renders `disabled`, which matters
    // for double taps on touch screens as well as rapid mouse clicks.
    if (openingRef.current) return;
    openingRef.current = true;
    const key = `${item.mediaType}-${item.tmdbId}-${item.season || 0}-${item.episode || 0}`;
    setOpeningKey(key);
    navigate(`/${item.mediaType}/${item.tmdbId}`, {
      state: { continuePlayback: { tmdbId: item.tmdbId, mediaType: item.mediaType, season: item.season, episode: item.episode, translationId: item.translationId, source: item.source } },
    });
  };
  const playNewEpisode = (item: NewEpisode) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpeningKey(`${item.tmdbId}-${item.season}-${item.episode}`);
    navigate(`/tv/${item.tmdbId}`, { state: { newEpisodePlayback: {
      tmdbId: item.tmdbId, mediaType: 'tv', season: item.season, episode: item.episode,
      source: item.source, translationId: item.translationId,
    } } });
  };

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setHeroError('');
    setHeroLoading(true);
    setHeroes([]);
    setHeroIndex(0);
    heroHasChanged.current = false;
    let coreFailures = 0;
    let coreSettled = 0;
    let hasFeatured = false;
    const coreFinished = () => { coreSettled += 1; if (coreSettled === 2 && !cancelled) setHeroLoading(false); };
    const setFallbackHero = (movies: Movie[]) => {
      if (!movies.length || cancelled) return;
      if (!hasFeatured) preloadHeroImage(movies[0]);
      setHeroes(current => current.length ? current : movies.slice(0, 1));
    };
    const coreFailed = (requestError: unknown) => {
      coreFailures += 1;
      if (coreFailures === 2 && !cancelled && !hasFeatured) setHeroError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить каталог');
    };

    void api.home.featured(user?.id ?? null).then(data => {
      if (!cancelled && data.results.length) {
        hasFeatured = true;
        setHeroError('');
        const next = tmdbListToMovies(data.results).slice(0, 7);
        preloadHeroImage(next[0]);
        setHeroes(next);
      }
    }).catch(() => {});
    void api.tmdb.trending('movie').then(data => setFallbackHero(tmdbListToMovies(data.results, 'movie'))).catch(coreFailed).finally(coreFinished);
    void api.tmdb.popular().then(data => {
      if (cancelled) return;
      const movies = tmdbListToMovies(data.results, 'movie');
      startTransition(() => setPopular(current => cancelled ? current : movies.slice(0, 10)));
      setFallbackHero(movies);
      void api.tmdb.genres().then(genreData => {
        if (!cancelled) startTransition(() => setGenres(current => cancelled ? current : (genreData.movie || []).slice(0, 8).map(genre => ({ id: String(genre.id), name: genre.name, image: toMovie(data.results.find(item => item.genre_ids?.includes(genre.id))).poster, href: `/catalog?type=movie&genre=${genre.id}` }))));
      }).catch(() => {});
    }).catch(coreFailed).finally(coreFinished);
    void api.tmdb.trending('tv').then(data => { if (!cancelled) startTransition(() => setTvTrending(current => cancelled ? current : tmdbListToMovies(data.results, 'tv').slice(0, 10))); }).catch(() => {});
    void api.tmdb.nowPlaying().then(data => { if (!cancelled) startTransition(() => setCinema(current => cancelled ? current : tmdbListToMovies(data.results, 'movie').slice(0, 10))); }).catch(() => {});
    void api.tmdb.topRated().then(data => { if (!cancelled) startTransition(() => setTopRated(current => cancelled ? current : tmdbListToMovies(data.results, 'movie').slice(0, 10))); }).catch(() => {});
    return () => { cancelled = true; };
  }, [heroRetry, user?.id, authLoading]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setPremieres({ movies: [], series: [], russian: [], upcoming: [] });
    for (const { id } of premiereSections) {
      void api.home.premieres(id).then(data => {
        if (!cancelled) startTransition(() => setPremieres(current => cancelled ? current : ({ ...current, [id]: (data.items || []).slice(0, 8).map(item => ({
          movie: toMovie(item, item.media_type), date: String(item.release_date || item.first_air_date || ''),
        })) })));
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [user?.id, authLoading]);

  useEffect(() => {
    if (heroes.length < 2 || heroInteracting || reducedMotion) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => selectHero(heroIndex + 1, false), Math.max(12_000, heroPauseUntil.current - Date.now()));
    };
    const onVisibilityChange = () => schedule();
    document.addEventListener('visibilitychange', onVisibilityChange);
    schedule();
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibilityChange); };
  }, [heroes.length, heroIndex, heroEpoch, heroInteracting, reducedMotion]);

  useEffect(() => {
    if (heroes.length < 2) return;
    const next = heroes[(heroIndex + 1) % heroes.length];
    const source = next.backdrop || next.poster;
    if (source) { const image = new Image(); image.src = source; }
  }, [heroes, heroIndex]);

  useEffect(() => {
    let cancelled = false;
    setStreamingLoading(true); setStreamingUnavailable(false);
    localStorage.setItem('streamingTrendingService', trendingService);
    void api.trending.streaming(trendingService).then(async (data) => {
      if (data.items.length === 0) {
        if (!cancelled) {
          setStreamingTrending([]); setStreamingUnavailable(true);
        }
        return;
      }
      const resolved = await Promise.all(data.items.map(async item => {
        try { return { item, movie: toMovie(await api.tmdb.detail(item.mediaType, item.tmdbId), item.mediaType) }; } catch { return null; }
      }));
      if (!cancelled) {
        const rows = resolved.filter((row): row is { item: StreamingTrending['items'][number]; movie: Movie } => row !== null);
        setStreamingTrending(rows.map(row => row.movie));
        setStreamingUnavailable(rows.length === 0 || Boolean(data.unavailable));
      }
    }).catch(() => { if (!cancelled) { setStreamingTrending([]); setStreamingUnavailable(true); } }).finally(() => { if (!cancelled) setStreamingLoading(false); });
    return () => { cancelled = true; };
  }, [trendingService]);

  useEffect(() => {
    let cancelled = false;
    if (!user) {
      setRecommended([]);
      setWant([]);
      setContinueWatching([]);
      setNewEpisodes([]);
      setContinueLoading(false);
      return () => { cancelled = true; };
    }
    setRecommended([]);
    let recommendationTimer: number | undefined;
    const loadRecommendations = (attempt = 0) => {
      void api.recommendations.get(false, 'home').then(recs => {
        if (cancelled) return;
        const seen = new Set<string>();
        const items = (recs.recommendations || []).map(recommendationToMovie).filter(item => {
          const key = `${item.mediaType}:${item.id}`;
          if (item.id <= 0 || seen.has(key)) return false;
          seen.add(key);
          return true;
        }).slice(0, 20);
        startTransition(() => setRecommended(current => cancelled ? current : items));
        if (recs.pending && attempt < 6) recommendationTimer = window.setTimeout(() => loadRecommendations(attempt + 1), 5000);
      }).catch(() => { if (!cancelled) setRecommended([]); });
    };
    loadRecommendations();
    void api.lists.get('want_to_watch', { compact: 1 }).then(data => { if (!cancelled) startTransition(() => setWant(current => cancelled ? current : data.items.map(listItemToMovie).slice(0, 10))); }).catch(() => {});
    void api.home.newEpisodes().then(data => { if (!cancelled) startTransition(() => setNewEpisodes(current => cancelled ? current : Array.isArray(data.items) ? data.items : [])); }).catch(() => { if (!cancelled) setNewEpisodes([]); });
    setContinueLoading(true);
    void api.streaming.phantomContinue().then(async ({ items }) => {
      const resolved = await Promise.all(items.map(async (item) => {
        try { return { ...item, movie: toMovie(await api.tmdb.detail(item.mediaType, item.tmdbId), item.mediaType) }; } catch { return null; }
      }));
      if (!cancelled) setContinueWatching(resolved.filter((item): item is ContinueItem => item !== null));
    }).catch(() => { if (!cancelled) setContinueWatching([]); }).finally(() => { if (!cancelled) setContinueLoading(false); });
    return () => { cancelled = true; window.clearTimeout(recommendationTimer); };
  }, [user]);

  return <div className={`home-page netflix-home${!hero && !heroLoading ? ' home-no-hero' : ''}`}>
    {!hero && heroLoading && <div className="netflix-home-loading" role="status"><div /><p>Загружаем каталог…</p></div>}
    {!hero && !heroLoading && <div className="netflix-home-hero-status" role="status"><span>{heroError ? 'Новинки временно недоступны.' : 'Пока нет подборок.'}</span><button type="button" onClick={() => setHeroRetry(value => value + 1)}>Повторить</button></div>}
    {hero && <div className="hero-carousel" aria-roledescription="carousel" aria-label="Новинки кино и сериалов"
      onPointerEnter={() => setHeroInteracting(true)} onPointerLeave={() => setHeroInteracting(false)}
      onFocusCapture={() => setHeroInteracting(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setHeroInteracting(false); }}
      onTouchStart={event => { heroTouchStart.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; heroPauseUntil.current = Date.now() + 30_000; setHeroEpoch(value => value + 1); }}
      onTouchEnd={event => { const start = heroTouchStart.current; heroTouchStart.current = null; if (!start) return; const dx = event.changedTouches[0].clientX - start.x; const dy = event.changedTouches[0].clientY - start.y; if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) selectHero(heroIndex + (dx < 0 ? 1 : -1)); }}>
      <HeroMovie movie={hero} className={heroHasChanged.current ? 'hero-transition' : ''} key={`${hero.mediaType}-${hero.id}`} />
      {heroes.length > 1 && <><div className="hero-carousel-arrows" role="group" aria-label="Переключение новинок"><button type="button" onClick={() => selectHero(heroIndex - 1)} aria-label="Предыдущий фильм"><Icon name="left" /></button><button type="button" onClick={() => selectHero(heroIndex + 1)} aria-label="Следующий фильм"><Icon name="right" /></button></div><div className="hero-carousel-dots" role="tablist" aria-label="Выбор фильма">{heroes.map((movie, index) => <button key={`${movie.mediaType}-${movie.id}`} type="button" role="tab" aria-selected={heroIndex === index} className={heroIndex === index ? 'active' : ''} onClick={() => selectHero(index)} aria-label={`Показать: ${movie.title}`} />)}</div></>}
    </div>}
    {user && <ContinueWatching items={continueWatching} loading={continueLoading} onRemove={(item) => void removeContinue(item)} onPlay={playContinue} openingKey={openingKey} />}
    {user && <NewEpisodes items={newEpisodes} onPlay={playNewEpisode} openingKey={openingKey} />}
    {user && recommended.length > 0 && <MovieRow title="Для вас" movies={recommended} action="Смотреть все" actionTo="/recommendations" className="for-you-row" trackLabel="Фильмы и сериалы: Для вас" showActions={false} cardFooter={movie => <p className="for-you-reason">{movie.recommendationReason || 'Рекомендуем посмотреть'}</p>} />}
    {user && <Link className="today-cta glass-panel" to="/recommendations?today=1"><span className="prompt-orb">✦</span><span><small>ПЕРСОНАЛЬНЫЙ ПОДБОР</small><strong>Что посмотреть сегодня?</strong><em>Опишите настроение — KinoLike предложит пять сильных вариантов</em></span><b>Подобрать →</b></Link>}
    {want.length > 0 && <MovieRow title="Из вашего списка" movies={want} action="Весь список" actionTo="/want" showActions={false} />}
    <section className="streaming-trending movie-row" aria-label="Что смотрят сейчас">
      <div className="section-heading"><h2>Что смотрят сейчас</h2><div className="streaming-tabs" role="tablist" aria-label="Стриминговый сервис">{streamingServices.map(service => <button key={service.id} type="button" role="tab" aria-selected={trendingService === service.id} className={trendingService === service.id ? 'active' : ''} onClick={() => setTrendingService(service.id)}>{service.label}</button>)}</div></div>
      {streamingLoading ? <p className="streaming-trending-state">Загружаем рейтинг…</p> : streamingTrending.length > 0 ? <MovieRow title={`Популярное на ${streamingServices.find(service => service.id === trendingService)?.label}`} movies={streamingTrending} className="streaming-trending-row" showActions={false} /> : <p className="streaming-trending-state">{streamingUnavailable ? 'Рейтинг этого сервиса пока недоступен. Попробуйте выбрать другой.' : 'В рейтинге пока нет подходящих фильмов и сериалов.'}</p>}
    </section>
    {popular.length > 0 && <MovieRow title="Популярное сейчас" movies={popular} action="Все фильмы" actionTo="/catalog?collection=popular" showActions={false} />}
    {premiereSections.map(({ id, title }) => premieres[id].length > 0 && <MovieRow key={id} title={title} movies={premieres[id].map(entry => entry.movie)} action="Смотреть все" actionTo="/premieres" className="premiere-home-row" showActions={false} cardFooter={movie => <p className="premiere-date">{premiereDateLabel(premieres[id].find(entry => entry.movie.id === movie.id && entry.movie.mediaType === movie.mediaType)!.date)}</p>} />)}
    {cinema.length > 0 && <MovieRow title="Сейчас в кино" movies={cinema} action="Все фильмы" actionTo="/catalog?collection=cinema" showActions={false} />}
    {tvTrending.length > 0 && <MovieRow title="Сериалы в тренде" movies={tvTrending} action="Все сериалы" actionTo="/catalog?collection=tv" showActions={false} />}
    {genres.length > 0 && <section className="genres-section"><div className="section-heading"><h2>По настроению и жанру</h2><Link className="section-action" to="/catalog">Все жанры</Link></div><div className="genre-grid">{genres.map(genre => <GenreCard genre={genre} key={genre.id} />)}</div></section>}
    {topRated.length > 0 && <MovieRow title="Фильмы с высоким рейтингом" movies={topRated} action="Все фильмы" actionTo="/catalog?collection=top" showActions={false} />}
  </div>;
}
