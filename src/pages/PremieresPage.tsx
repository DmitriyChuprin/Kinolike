import '../premieres-netflix.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../App';
import { MovieCard, MovieRow } from '../components/ui';
import { api, toMovie, type PremiereItem, type PremiereSection } from '../services/api';
import type { MediaType, Movie } from '../types';

const sections: { id: PremiereSection; title: string }[] = [
  { id: 'movies', title: 'Новые фильмы' },
  { id: 'series', title: 'Новые сериалы' },
  { id: 'russian', title: 'Российские новинки' },
  { id: 'upcoming', title: 'Скоро выйдут' },
];
const empty: Record<PremiereSection, PremiereItem[]> = { movies: [], series: [], russian: [], upcoming: [] };

export function premiereDate(item: PremiereItem) {
  return String(item.release_date || item.first_air_date || '');
}
export function formatPremiereDate(date: string) {
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`));
}
function asMovie(item: PremiereItem, wanted: Set<string>): Movie {
  const movie = toMovie(item, item.media_type);
  return { ...movie, status: wanted.has(`${item.media_type}:${item.id}`) ? 'want_to_watch' : undefined };
}

export function PremieresPage() {
  const { user } = useAuth();
  const activeUserId = useRef(user?.id);
  activeUserId.current = user?.id;
  const localOverrides = useRef(new Map<string, boolean>());
  const [items, setItems] = useState<Record<PremiereSection, PremiereItem[]>>(empty);
  const [loading, setLoading] = useState<Record<PremiereSection, boolean>>({ movies: true, series: true, russian: true, upcoming: true });
  const [wanted, setWanted] = useState<Set<string>>(new Set());
  const [type, setType] = useState<'all' | MediaType>('all');
  const [country, setCountry] = useState<'all' | 'ru' | 'foreign'>('all');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    for (const { id } of sections) {
      setLoading(current => ({ ...current, [id]: true }));
      void api.home.premieres(id).then(data => {
        if (!cancelled) setItems(current => ({ ...current, [id]: Array.isArray(data.items) ? data.items : [] }));
      }).catch(() => {
        if (!cancelled) setItems(current => ({ ...current, [id]: [] }));
      }).finally(() => {
        if (!cancelled) setLoading(current => ({ ...current, [id]: false }));
      });
    }
    return () => { cancelled = true; };
  }, [retry]);

  useEffect(() => {
    let cancelled = false;
    localOverrides.current.clear();
    setWanted(new Set());
    if (!user) return;
    void api.lists.get('want_to_watch', { compact: 1 }).then(data => {
      if (cancelled) return;
      const next = new Set(data.items.map(item => `${item.media_type}:${item.tmdb_id}`));
      // A GET started before a mutation must not overwrite its newer result.
      for (const [key, present] of localOverrides.current) {
        if (present) next.add(key);
        else next.delete(key);
      }
      setWanted(next);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [user?.id]);

  const filtered = useMemo(() => Object.fromEntries(sections.map(({ id }) => [id,
    items[id].filter(item => (type === 'all' || item.media_type === type)
      && (country === 'all' || item._premiere_country === country))
      .map(item => ({ item, movie: asMovie(item, wanted) })),
  ])) as Record<PremiereSection, { item: PremiereItem; movie: Movie }[]>, [items, type, country, wanted]);

  const upcomingByDate = useMemo(() => {
    const grouped = new Map<string, { item: PremiereItem; movie: Movie }[]>();
    for (const entry of filtered.upcoming) {
      const date = premiereDate(entry.item);
      grouped.set(date, [...(grouped.get(date) || []), entry]);
    }
    return [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [filtered.upcoming]);

  const addToWant = async (movie: Movie) => {
    const userId = user?.id;
    if (!userId) return;
    const key = `${movie.mediaType}:${movie.id}`;
    const wasWanted = wanted.has(key);
    localOverrides.current.set(key, true);
    setWanted(current => new Set(current).add(key));
    try {
      await api.lists.add(movie.id, movie.mediaType, 'want_to_watch');
    } catch (error) {
      if (activeUserId.current === userId) {
        localOverrides.current.set(key, wasWanted);
        setWanted(current => {
          const next = new Set(current);
          if (wasWanted) next.add(key);
          else next.delete(key);
          return next;
        });
      }
      throw error;
    }
  };
  const pending = Object.values(loading).some(Boolean);
  const hasResults = sections.some(({ id }) => filtered[id].length > 0);
  const footer = (movie: Movie, entries: { item: PremiereItem; movie: Movie }[]) => {
    const item = entries.find(entry => entry.movie.id === movie.id && entry.movie.mediaType === movie.mediaType)?.item;
    return item ? <p className="premiere-date">{item.release_date || item.first_air_date ? formatPremiereDate(premiereDate(item)) : ''}</p> : null;
  };

  return <div className="premieres-page">
    <div className="premieres-intro"><span className="netflix-home-kicker">KinoLike</span><h1>Новинки и премьеры</h1><p>Фильмы и сериалы с подтверждёнными датами выхода. Дата премьеры не означает доступность видеопотока.</p></div>
    <div className="premieres-filters">
      <label>Тип <select aria-label="Тип контента" value={type} onChange={event => setType(event.target.value as typeof type)}><option value="all">Все</option><option value="movie">Фильмы</option><option value="tv">Сериалы</option></select></label>
      <label>Страна <select aria-label="Страна" value={country} onChange={event => setCountry(event.target.value as typeof country)}><option value="all">Все</option><option value="ru">Россия</option><option value="foreign">Зарубежные</option></select></label>
    </div>
    {sections.map(({ id, title }) => filtered[id].length > 0 && <MovieRow key={id} title={title} movies={filtered[id].map(entry => entry.movie)} className={id === 'upcoming' ? 'premiere-row premiere-upcoming-row' : 'premiere-row'} showActions={id === 'upcoming'} onAdd={id === 'upcoming' && user ? addToWant : undefined} isAdded={id === 'upcoming' ? movie => wanted.has(`${movie.mediaType}:${movie.id}`) : undefined} cardFooter={movie => footer(movie, filtered[id])} />)}
    {upcomingByDate.length > 0 && <section className="premiere-calendar" aria-label="Календарь премьер"><div className="section-heading"><h2>Календарь премьер</h2></div>{upcomingByDate.map(([date, entries]) => <div className="premiere-calendar-day" key={date}><h3>{formatPremiereDate(date)}</h3><div className="premiere-calendar-grid">{entries.map(({ item, movie }) => <div className="premiere-calendar-card" key={`${item.media_type}:${item.id}`}><MovieCard movie={movie} compact showActions onAdd={user ? addToWant : undefined} isAdded={wanted.has(`${movie.mediaType}:${movie.id}`)} /></div>)}</div></div>)}</section>}
    {!pending && !hasResults && <div className="premieres-empty" role="status"><p>Сейчас нет доступных подборок по выбранным фильтрам.</p><button type="button" onClick={() => setRetry(value => value + 1)}>Повторить загрузку</button></div>}
    {pending && !hasResults && <p className="premieres-loading" role="status">Загружаем новинки…</p>}
    <Link className="premieres-back" to="/">← На главную</Link>
  </div>;
}
