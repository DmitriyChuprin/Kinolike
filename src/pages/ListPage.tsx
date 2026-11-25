import '../lists-netflix.css';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { MovieCard } from '../components/ui';
import { api, listItemToMovie } from '../services/api';
import type { ListStatus, MediaType, Movie } from '../types';

type Entry = { movie: Movie; addedAt: string };
type Progress = { position: number; duration: number; season?: number | null; episode?: number | null };
type Sort = 'date' | 'rating' | 'title';
const keyFor = (movie: Movie) => `${movie.mediaType}:${movie.id}`;
const scoreFor = (movie: Movie) => movie.userRating || movie.rating || 0;
const countLabel = (count: number) => count % 10 === 1 && count % 100 !== 11 ? 'название' : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? 'названия' : 'названий';

export function ListPage({ watched = false, status }: { watched?: boolean; status?: ListStatus }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('date');
  const [mediaType, setMediaType] = useState<'all' | MediaType>('all');
  const [year, setYear] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [retry, setRetry] = useState(0);
  const [removing, setRemoving] = useState<Movie | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(''); setActionError('');
    const request = watched ? api.watched.get({ compact: 1 }) : api.lists.get(status || 'want_to_watch', { compact: 1 });
    void request.then(({ items }) => {
      if (!cancelled) setEntries(items.map(item => ({ movie: listItemToMovie(item), addedAt: String(item.added_at || '') })));
    }).catch(cause => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : 'Не удалось загрузить список');
    }).finally(() => { if (!cancelled) setLoading(false); });
    void api.streaming.phantomContinue().then(data => {
      if (cancelled) return;
      const next: Record<string, Progress> = {};
      for (const item of data.items || []) next[`${item.mediaType}:${item.tmdbId}`] = item;
      setProgress(next);
    }).catch(() => { if (!cancelled) setProgress({}); });
    return () => { cancelled = true; };
  }, [watched, status, retry]);

  const filtered = useMemo(() => entries.filter(({ movie }) =>
    movie.title.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')) &&
    (mediaType === 'all' || movie.mediaType === mediaType) && (!year || String(movie.year) === year)
  ).sort((a, b) => {
    if (sort === 'title') return a.movie.title.localeCompare(b.movie.title, 'ru');
    if (sort === 'rating') return scoreFor(b.movie) - scoreFor(a.movie) || b.addedAt.localeCompare(a.addedAt);
    return b.addedAt.localeCompare(a.addedAt);
  }), [entries, query, sort, mediaType, year]);

  const remove = async () => {
    if (!removing?.listId) return;
    const id = removing.listId;
    setBusyId(id); setActionError('');
    try {
      await api.lists.remove(id);
      setEntries(current => current.filter(entry => entry.movie.listId !== id));
      setRemoving(null);
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Не удалось удалить из списка'); }
    finally { setBusyId(null); }
  };
  const markWatched = async (movie: Movie) => {
    if (!movie.listId) return;
    setBusyId(movie.listId); setActionError('');
    try {
      await api.lists.update(movie.listId, { status: 'watched', watched_at: new Date().toISOString() });
      setEntries(current => current.filter(entry => entry.movie.listId !== movie.listId));
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Не удалось обновить статус'); }
    finally { setBusyId(null); }
  };

  const title = watched ? 'Просмотрено' : 'Хочу посмотреть';
  const hasFilters = Boolean(query || year || mediaType !== 'all');
  return <div className="list-page netflix-lists-page">
    <header className="lists-hero"><p className="lists-kicker">ВАША КОЛЛЕКЦИЯ · KINOLIKE</p><h1>{title}</h1><p>{watched ? 'Истории, которые вы уже посмотрели. Оценки и заметки всегда под рукой.' : 'Сохранённые фильмы и сериалы для следующего вечера.'}</p><span className="lists-count">{entries.length} {countLabel(entries.length)}</span></header>
    <div className="lists-content">
      <nav className="lists-status-tabs" aria-label="Мои списки"><Link to="/want" aria-current={!watched ? 'page' : undefined}>Хочу посмотреть</Link><Link to="/watched" aria-current={watched ? 'page' : undefined}>Просмотрено</Link></nav>
      <div className="lists-toolbar"><div className="lists-media-tabs" role="group" aria-label="Тип контента">{([['all', 'Все'], ['movie', 'Фильмы'], ['tv', 'Сериалы']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={mediaType === value} onClick={() => setMediaType(value)}>{label}</button>)}</div><div className="lists-fields"><label className="lists-search"><Icon name="search" /><input aria-label="Поиск в списке" value={query} onChange={event => setQuery(event.target.value)} placeholder="Найти в списке" /></label><label className="lists-year"><input aria-label="Год выпуска" value={year} onChange={event => setYear(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Год" inputMode="numeric" /></label><label className="lists-sort">Сортировка<select value={sort} onChange={event => setSort(event.target.value as Sort)}><option value="date">По дате добавления</option><option value="rating">По рейтингу</option><option value="title">По названию</option></select></label></div></div>
      {actionError && !removing && <p className="lists-action-error" role="alert">{actionError}</p>}
      {loading ? <div className="lists-state" role="status"><span className="lists-spinner" />Загружаем список…</div> : error ? <div className="lists-state" role="alert"><h2>Не удалось загрузить список</h2><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Повторить</button></div> : filtered.length ? <div className="list-grid lists-grid">{filtered.map(({ movie }) => {
        const itemProgress = progress[keyFor(movie)];
        const percent = itemProgress && itemProgress.duration > 0 ? Math.max(0, Math.min(100, itemProgress.position / itemProgress.duration * 100)) : 0;
        return <div className="list-card-wrap" key={movie.listId || keyFor(movie)}><MovieCard movie={movie} showActions={false} /><div className="lists-card-info">{itemProgress && percent > 0 && percent < 100 && <div className="lists-progress"><div className="lists-progress-track" role="progressbar" aria-label={`Прогресс просмотра: ${movie.title}`} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percent}%` }} /></div><small>{movie.mediaType === 'tv' && itemProgress.season && itemProgress.episode ? `${itemProgress.season} сезон · ${itemProgress.episode} серия · ` : ''}{Math.round(percent)}% просмотрено</small></div>}{watched && <><div className="watched-details"><span>Просмотрено {movie.watchedAt || '—'}</span><span>{movie.userRating ? `★ ${movie.userRating}/10` : 'Без оценки'}</span></div>{movie.notes?.trim() && <details className="watched-review"><summary>Заметка / отзыв</summary><p>{movie.notes}</p></details>}</>}{!watched && !itemProgress && <small className="lists-added">{movie.mediaType === 'tv' ? 'Сериал' : 'Фильм'} · {movie.year || 'Год неизвестен'}</small>}<div className="list-item-actions">{!watched && <button type="button" onClick={() => void markWatched(movie)} disabled={busyId === movie.listId}><Icon name="check" /> Просмотрено</button>}<button type="button" onClick={() => { setActionError(''); setRemoving(movie); }} disabled={busyId === movie.listId} aria-label={`Удалить ${movie.title} из списка`}><Icon name="close" /> Удалить</button></div></div></div>;
      })}</div> : <div className="lists-state"><h2>{hasFilters ? 'Совпадений не найдено' : watched ? 'Пока ничего не просмотрено' : 'Список пока пуст'}</h2><p>{hasFilters ? 'Попробуйте изменить поиск или фильтры.' : watched ? 'Добавьте просмотренный фильм или сериал из его карточки.' : 'Добавьте фильм или сериал из каталога — он появится здесь.'}</p>{hasFilters ? <button type="button" onClick={() => { setQuery(''); setYear(''); setMediaType('all'); }}>Сбросить фильтры</button> : <Link to="/catalog">Открыть каталог</Link>}</div>}
    </div>
    {removing && <Modal title="Удалить из списка?" onClose={() => { if (!busyId) setRemoving(null); }}><p>«{removing.title}» будет удалён из раздела «{title}».</p><div className="lists-dialog-actions"><button type="button" className="secondary-button" onClick={() => setRemoving(null)} disabled={Boolean(busyId)}>Отмена</button><button type="button" className="primary-button" onClick={() => void remove()} disabled={Boolean(busyId)}>{busyId ? 'Удаляем…' : 'Удалить'}</button></div>{actionError && <p role="alert">{actionError}</p>}</Modal>}
  </div>;
}
