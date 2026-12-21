import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Genre, Movie } from '../types';
import { Icon } from './Icon';

export function GlassPanel({ children, className = '', as: Tag = 'section' }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'aside' }) {
  return <Tag className={`glass-panel ${className}`}>{children}</Tag>;
}

export function Rating({ value, user = false }: { value: number; user?: boolean }) {
  return <span className={`rating ${user ? 'user-rating' : ''}`}><Icon name="star" className="rating-star" />{value.toFixed(1)}</span>;
}

export function MovieCard({ movie, compact = false, showActions = true, onRemove, onAdd, onOpen, badge, isAdded }: { movie: Movie; compact?: boolean; showActions?: boolean; onRemove?: (movie: Movie) => void; onAdd?: (movie: Movie) => void | Promise<void>; onOpen?: (movie: Movie) => void; badge?: string; isAdded?: boolean }) {
  const [adding, setAdding] = useState(false);
  const [localAdded, setLocalAdded] = useState(Boolean(movie.status));
  useEffect(() => { setLocalAdded(Boolean(movie.status)); }, [movie.id, movie.mediaType, movie.status]);
  const added = isAdded ?? localAdded;
  const add = async (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); if (!onAdd || adding || added) return; setAdding(true); try { await onAdd(movie); if (isAdded === undefined) setLocalAdded(true); } catch (error) { window.alert(error instanceof Error ? error.message : 'Не удалось добавить фильм'); } finally { setAdding(false); } };
  const cardBody = <><div className="poster-wrap">{movie.poster ? <img src={movie.poster} alt={movie.title} loading="lazy" decoding="async" /> : <span className="poster-placeholder"><Icon name="film" /></span>}{badge && <span className="movie-card-rank">{badge}</span>}<div className="poster-shine" /></div><div className="movie-card-body"><h3>{movie.title}</h3><div className="movie-meta"><span>{movie.year || '—'}</span>{movie.rating > 0 && <><span>•</span><Rating value={movie.rating} /></>}</div>{movie.imdbRating !== undefined && <div className="movie-imdb"><b>IMDb {movie.imdbRating.toFixed(1)}</b><span>{movie.imdbVotes ? `${movie.imdbVotes.toLocaleString('ru-RU')} голосов` : ''}</span></div>}{movie.character && <div className="movie-character">{movie.character}</div>}{movie.genres && <div className="movie-genres">{movie.genres.slice(0, 2).join(' · ')}</div>}</div></>;
  return <article className={`movie-card ${compact ? 'compact' : ''} ${showActions ? 'has-actions' : ''}`}>
    {movie.id > 0 ? <Link to={`/${movie.mediaType}/${movie.id}`} className="movie-card-link" onClick={() => onOpen?.(movie)}>{cardBody}</Link> : <div className="movie-card-link" aria-label={`${movie.title}: точная связь с TMDB пока не найдена`}>{cardBody}</div>}
    {onRemove && <button className="card-remove" onClick={() => onRemove(movie)} aria-label={`Удалить ${movie.title}`}><Icon name="close" /></button>}
    {showActions && <div className="card-actions"><Link className="card-watch" to={`/${movie.mediaType}/${movie.id}`} onClick={(event) => { event.stopPropagation(); onOpen?.(movie); }}><Icon name="right" /> Подробнее</Link>{onAdd ? <button className="card-add" onClick={add} disabled={adding || added}><Icon name={added ? 'check' : 'plus'} />{adding ? 'Добавляем…' : added ? 'В списке' : 'Добавить'}</button> : <Link className="card-add card-add-link" to="/login" onClick={(event) => event.stopPropagation()}><Icon name="plus" /> Добавить</Link>}</div>}
  </article>;
}

export function MovieRow({ title, movies: items, action, actionTo = '/recommendations', className = '', showActions = true, onAdd, isAdded, headingExtra, cardBadge, cardFooter, trackLabel }: { title: string; movies: Movie[]; action?: string; actionTo?: string; className?: string; showActions?: boolean; onAdd?: (movie: Movie) => void | Promise<void>; isAdded?: (movie: Movie) => boolean; headingExtra?: ReactNode; cardBadge?: (movie: Movie, index: number) => string | undefined; cardFooter?: (movie: Movie) => ReactNode; trackLabel?: string }) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [scrollState, setScrollState] = useState({ hasOverflow: false, atStart: true, atEnd: true });
  const updateScrollState = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const hasOverflow = maxScroll > 2;
    const atStart = track.scrollLeft <= 2;
    const atEnd = track.scrollLeft >= maxScroll - 2;
    setScrollState(previous => previous.hasOverflow === hasOverflow && previous.atStart === atStart && previous.atEnd === atEnd
      ? previous : { hasOverflow, atStart, atEnd });
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const frame = window.requestAnimationFrame(updateScrollState);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollState);
    observer?.observe(track);
    window.addEventListener('resize', updateScrollState);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', updateScrollState);
    };
  }, [items.length, updateScrollState]);

  const scroll = (direction: -1 | 1) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: direction * Math.max(240, track.clientWidth * 0.82), behavior: 'smooth' });
  };
  const handleTrackKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      scroll(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };

  return <section className={`movie-row ${className}`} aria-label={title}><div className="section-heading"><h2>{title}</h2>{headingExtra}<div className="movie-row-heading-actions">{action && <Link to={actionTo} className="section-action">{action} <Icon name="right" /></Link>}{scrollState.hasOverflow && <div className="movie-row-controls" role="group" aria-label={`Прокрутка ряда «${title}»`}><button type="button" onClick={() => scroll(-1)} disabled={scrollState.atStart} aria-label={`Прокрутить «${title}» назад`}><Icon name="left" /></button><button type="button" onClick={() => scroll(1)} disabled={scrollState.atEnd} aria-label={`Прокрутить «${title}» вперёд`}><Icon name="right" /></button></div>}</div></div><div ref={trackRef} className="movie-row-track" onScroll={updateScrollState} onKeyDown={handleTrackKeyDown} tabIndex={scrollState.hasOverflow ? 0 : -1} role="region" aria-label={trackLabel || `Фильмы: ${title}`}>{items.map((movie, index) => cardFooter ? <div className="movie-row-item" key={`${movie.mediaType}-${movie.id}`}><MovieCard movie={movie} compact showActions={showActions} onAdd={onAdd} isAdded={isAdded?.(movie)} badge={cardBadge?.(movie, index)} />{cardFooter(movie)}</div> : <MovieCard key={`${movie.mediaType}-${movie.id}`} movie={movie} compact showActions={showActions} onAdd={onAdd} isAdded={isAdded?.(movie)} badge={cardBadge?.(movie, index)} />)}</div></section>;
}

export const MemoizedMovieRow = memo(MovieRow);

export function HeroMovie({ movie, onAdd, className = '' }: { movie: Movie; onAdd?: (movie: Movie) => void | Promise<void>; className?: string }) {
  const [pending, setPending] = useState<'add' | null>(null);
  const busy = pending !== null;
  const [added, setAdded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setAdded(Boolean(movie.status)); setError(''); }, [movie.id, movie.status]);
  const run = async (callback: (movie: Movie) => void | Promise<void>) => {
    setPending('add'); setError('');
    try { await callback(movie); setAdded(true); }
    catch (error) { setError(error instanceof Error ? error.message : 'Не удалось выполнить действие'); }
    finally { setPending(null); }
  };
  return <section className={`hero-movie glass-panel ${className}`} style={{ backgroundImage: `url("${movie.backdrop || movie.poster}")` } as CSSProperties}>
    <div className="hero-overlay" />
    <div className="hero-content">
      {movie.genres.length > 0 && <div className="hero-tags">{movie.genres.map(genre => <span key={genre}>{genre}</span>)}</div>}
      <p className="eyebrow">В ЦЕНТРЕ ВНИМАНИЯ</p><h1>{movie.title}</h1>
      <div className="hero-meta">{movie.year > 0 && <span>{movie.year}</span>}{movie.duration && <span>{movie.duration}</span>}{movie.rating > 0 && <Rating value={movie.rating} />}{movie.votes && <span className="votes">{movie.votes}</span>}</div>
      {movie.overview && <p className="hero-description">{movie.overview}</p>}
      <div className="hero-actions">
        <Link className="primary-button" to={`/${movie.mediaType}/${movie.id}`} state={{ focusViewing: true }}><Icon name="play" /> Смотреть</Link>
        <Link className="secondary-button" to={`/${movie.mediaType}/${movie.id}`}>Подробнее <Icon name="right" /></Link>
        {onAdd && <button className="secondary-button" onClick={() => void run(onAdd)} disabled={busy || added}><Icon name={added ? 'check' : 'plus'} />{added ? 'В списке' : pending === 'add' ? 'Добавляем…' : 'В список'}</button>}
      </div>
      {error && <p className="error-message" role="alert">{error}</p>}
    </div>
    {movie.tagline && <div className="hero-side-note"><small>«{movie.tagline}»{movie.director && <><br />— {movie.director}</>}</small></div>}
  </section>;
}

export function GenreCard({ genre }: { genre: Genre }) {
  return <Link className="genre-card glass-panel" to={genre.href || `/recommendations?genre=${genre.id}`}>
    {genre.image && <img src={genre.image} alt="" />}<span className="genre-card-shade" />
    <span className="genre-card-content"><strong>{genre.name}</strong><small>{genre.count === undefined ? 'Смотреть подборку' : `В подборке: ${genre.count}`}</small></span>
    <Icon name="right" className="genre-arrow" />
  </Link>;
}

const recommendationExamples = ['Лёгкая романтическая комедия', 'Фильмы Гая Ричи', 'Научная фантастика после 2020 года'];

export function RecommendationPrompt({ onSubmit: submitQuery, busy = false, onCancel }: { onSubmit?: (query: string) => Promise<void>; busy?: boolean; onCancel?: () => void }) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submit = async (event: FormEvent) => { event.preventDefault(); if (query.trim()) { await submitQuery?.(query.trim()); } };
  return <section className="recommendation-prompt" aria-labelledby="ai-prompt-title"><div className="prompt-orb" aria-hidden="true">✦</div><div className="recommendation-prompt-copy"><p className="eyebrow">ВАШ ПЕРСОНАЛЬНЫЙ КИНОПОДБОРЩИК</p><h2 id="ai-prompt-title">Опишите, что хочется посмотреть</h2><p>Жанр, настроение, год или имя режиссёра — можно написать обычной фразой.</p></div><form onSubmit={submit} role="search"><label className="sr-only" htmlFor="ai-query">Запрос для AI-подбора</label><input ref={inputRef} id="ai-query" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Например, лёгкую романтическую комедию на вечер" maxLength={500} /><button className="primary-button" type="submit" disabled={busy || !query.trim()}>{busy ? 'Подбираем…' : 'Подобрать'} <span>→</span></button>{busy && onCancel && <button className="recommendation-cancel" type="button" onClick={onCancel}>Отменить ожидание</button>}</form><div className="recommendation-examples" aria-label="Примеры запросов"><span>Попробуйте:</span>{recommendationExamples.map(example => <button type="button" key={example} onClick={() => { setQuery(example); inputRef.current?.focus(); }}>{example}</button>)}</div></section>;
}
