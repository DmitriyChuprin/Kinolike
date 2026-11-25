import '../person-details-netflix.css';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { MovieCard } from '../components/ui';
import { api, imageUrl, personWorkToMovie } from '../services/api';
import { ThemePicker } from '../theme';
import type { ListStatus, MediaType, PersonWork } from '../types';

type PersonFilter = 'all' | MediaType;
type PersonSort = 'popular' | 'new' | 'old' | 'imdb';
type PersonResponse = {
  name: string;
  profile_path?: string | null;
  birthday?: string | null;
  deathday?: string | null;
  place_of_birth?: string | null;
  known_for_department?: string | null;
  imdb_id?: string | null;
  biography?: string | null;
  filmography?: PersonWork[];
};

function parsePerson(data: unknown): PersonResponse {
  if (!data || typeof data !== 'object' || !('name' in data) || typeof data.name !== 'string' || !data.name.trim()) {
    throw new Error('Сервис вернул некорректные данные персоны');
  }
  const raw = data as Partial<PersonResponse>;
  return { ...raw, name: data.name, filmography: Array.isArray(raw.filmography) ? raw.filmography : [] };
}

function workKey(work: PersonWork) {
  if (Number(work.tmdb_id) > 0 && work.media_type) return `${work.media_type}:${work.tmdb_id}`;
  if (work.imdb_title_id) return `imdb:${work.imdb_title_id}`;
  return `title:${work.media_type || 'unknown'}:${(work.title || '').trim().toLocaleLowerCase('ru-RU')}:${work.year || ''}`;
}

export function dedupePersonWorks(works: PersonWork[]): PersonWork[] {
  const unique: PersonWork[] = [];
  const byTmdb = new Map<string, number>();
  const byImdb = new Map<string, number>();
  const byTitle = new Map<string, number>();
  for (const raw of works) {
    if (!raw || !raw.title) continue;
    // TMDB fallback uses `character`, while IMDb enrichment uses `characters`.
    const work = { ...raw, characters: raw.characters || (raw as PersonWork & { character?: string }).character || undefined };
    const tmdb = Number(work.tmdb_id) > 0 && work.media_type ? `${work.media_type}:${work.tmdb_id}` : '';
    const imdb = work.imdb_title_id || '';
    const title = `${work.media_type || 'unknown'}:${work.title.trim().toLocaleLowerCase('ru-RU')}:${work.year || ''}`;
    const titleMatch = byTitle.get(title);
    const index = (tmdb ? byTmdb.get(tmdb) : undefined) ?? (imdb ? byImdb.get(imdb) : undefined)
      ?? (titleMatch !== undefined && (!tmdb || !unique[titleMatch].tmdb_id) ? titleMatch : undefined);
    if (index === undefined) {
      unique.push(work);
    } else {
      const previous = unique[index];
      const score = (item: PersonWork) => Number(Boolean(item.poster_path)) * 2 + Number(Boolean(item.tmdb_id)) * 8 + Number(Boolean(item.overview)) + Number(Boolean(item.characters));
      const best = score(work) > score(previous) ? work : previous;
      const other = best === work ? previous : work;
      unique[index] = { ...other, ...best, tmdb_id: best.tmdb_id || other.tmdb_id, media_type: best.media_type || other.media_type, imdb_title_id: best.imdb_title_id || other.imdb_title_id, poster_path: best.poster_path || other.poster_path, characters: best.characters || other.characters, status: best.status || other.status, list_id: best.list_id || other.list_id, can_add: best.can_add || other.can_add, work_score: Math.max(Number(best.work_score) || 0, Number(other.work_score) || 0) };
    }
    const resolved = index === undefined ? unique.length - 1 : index;
    if (tmdb) byTmdb.set(tmdb, resolved);
    if (imdb) byImdb.set(imdb, resolved);
    byTitle.set(title, resolved);
  }
  return unique;
}

function isoDate(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export function personAge(birthday?: string | null, deathday?: string | null, today = new Date()) {
  const birth = isoDate(birthday);
  const end = deathday ? isoDate(deathday) : today;
  if (!birth || !end || end < birth) return null;
  return end.getUTCFullYear() - birth.getUTCFullYear() - Number(end.getUTCMonth() < birth.getUTCMonth() || (end.getUTCMonth() === birth.getUTCMonth() && end.getUTCDate() < birth.getUTCDate()));
}

function displayDate(value?: string | null) {
  return isoDate(value)?.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) || value || '';
}

function statusLabel(status?: ListStatus | null) {
  return status === 'watched' ? 'Просмотрено' : status === 'want_to_watch' ? 'Хочу посмотреть' : 'Не добавлено';
}

function WorkCard({ work, busy, onStatus }: { work: PersonWork; busy: boolean; onStatus: (work: PersonWork, status: ListStatus) => Promise<void> }) {
  return <div className="person-work-card"><MovieCard movie={personWorkToMovie(work)} compact showActions={false} /><div className="person-work-footer"><span className={`person-work-status ${work.status || 'none'}`}>{statusLabel(work.status)}</span>{work.can_add ? <div className="person-work-actions"><button type="button" className={work.status === 'want_to_watch' ? 'active' : ''} disabled={busy} onClick={() => void onStatus(work, 'want_to_watch')}>Хочу</button><button type="button" className={work.status === 'watched' ? 'active' : ''} disabled={busy} onClick={() => void onStatus(work, 'watched')}>Просмотрено</button></div> : <small>Точная связь с TMDB пока не найдена</small>}</div></div>;
}

export function PersonPage() {
  const { id } = useParams();
  const [person, setPerson] = useState<PersonResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [request, setRequest] = useState(0);
  const [portraitFailed, setPortraitFailed] = useState(false);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [filter, setFilter] = useState<PersonFilter>('all');
  const [sort, setSort] = useState<PersonSort>('popular');
  const [visibleCount, setVisibleCount] = useState(40);
  const [busyKey, setBusyKey] = useState('');
  const [overrides, setOverrides] = useState<Record<string, { status: ListStatus; list_id: number }>>({});
  const trackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    setPerson(null); setLoadError(''); setActionError(''); setOverrides({}); setPortraitFailed(false); setBioExpanded(false);
    api.tmdb.person(Number(id)).then(data => { if (active) setPerson(parsePerson(data)); }).catch(reason => { if (active) setLoadError(reason instanceof Error ? reason.message : 'Не удалось загрузить персону'); });
    return () => { active = false; };
  }, [id, request]);
  useEffect(() => { setVisibleCount(40); trackRef.current?.scrollTo({ left: 0 }); }, [filter, sort]);

  const allWorks = useMemo(() => dedupePersonWorks(person?.filmography || []).map(work => ({ ...work, ...overrides[workKey(work)] })), [person, overrides]);
  const filmography = useMemo(() => allWorks.filter(work => filter === 'all' || work.media_type === filter).sort((left, right) => {
    if (sort === 'new') return (right.year || -1) - (left.year || -1);
    if (sort === 'old') return (left.year || Number.MAX_SAFE_INTEGER) - (right.year || Number.MAX_SAFE_INTEGER);
    if (sort === 'imdb') return (right.imdb_rating || -1) - (left.imdb_rating || -1) || (right.imdb_votes || 0) - (left.imdb_votes || 0);
    return (right.work_score || 0) - (left.work_score || 0) || (right.imdb_votes || 0) - (left.imdb_votes || 0);
  }), [allWorks, filter, sort]);

  const setStatus = async (work: PersonWork, status: ListStatus) => {
    if (!work.tmdb_id || !work.media_type) return;
    const key = workKey(work); setBusyKey(key); setActionError('');
    try {
      const result = work.list_id ? await api.lists.update(work.list_id, { status, watched_at: status === 'watched' ? new Date().toISOString() : undefined }) : await api.lists.add(work.tmdb_id, work.media_type, status);
      setOverrides(current => ({ ...current, [key]: { status: result.item.status, list_id: Number(result.item.id) } }));
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : 'Не удалось обновить список'); }
    finally { setBusyKey(''); }
  };

  if (loadError && !person) return <div className="person-page person-state" role="alert"><span className="person-kicker">KinoLike · Персона</span><h1>Персона недоступна</h1><p>{loadError}</p><button type="button" className="primary-button" onClick={() => setRequest(value => value + 1)}>Повторить</button></div>;
  if (!person) return <div className="person-page person-state" role="status"><span className="person-kicker">KinoLike · Персона</span><div className="person-loading-bar" /><p>Загружаем информацию…</p></div>;

  const biography = person.biography?.trim() || '';
  const isLongBio = biography.length > 420;
  const preview = isLongBio ? `${biography.slice(0, 420).trimEnd().replace(/\s+\S*$/, '')}…` : biography;
  const age = personAge(person.birthday, person.deathday);
  const portrait = person.profile_path && !portraitFailed ? imageUrl(person.profile_path, 'w500') : '';
  const visible = filmography.slice(0, visibleCount);
  const scroll = (direction: -1 | 1) => trackRef.current?.scrollBy({ left: direction * Math.max(240, trackRef.current.clientWidth * .8), behavior: 'smooth' });
  const onTrackKeyDown = (event: KeyboardEvent<HTMLDivElement>) => { if (event.target === event.currentTarget && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); scroll(event.key === 'ArrowLeft' ? -1 : 1); } };
  const department = person.known_for_department === 'Acting' ? 'АКТЁРСКОЕ МАСТЕРСТВО' : person.known_for_department === 'Directing' ? 'РЕЖИССУРА' : person.known_for_department === 'Writing' ? 'СЦЕНАРИЙ' : 'ПЕРСОНА';

  return <div className="person-page">
    <section className="person-hero" aria-label={`О персоне ${person.name}`}>
      {portrait && <img className="person-hero-backdrop" src={portrait} alt="" aria-hidden="true" onError={() => setPortraitFailed(true)} />}
      <div className="person-hero-shade" />
      <div className="person-hero-inner">
        <div className="person-portrait">{portrait ? <img src={portrait} alt={person.name} onError={() => setPortraitFailed(true)} /> : <Icon name="user" />}</div>
        <div className="person-hero-copy"><span className="person-kicker"><span className="person-kicker-mark">K</span> {department}</span><h1>{person.name}</h1><div className="person-facts">{person.birthday && <span>{person.deathday ? 'Родился' : 'Дата рождения'}: {displayDate(person.birthday)}</span>}{age !== null && <span>{person.deathday ? 'Лет жизни' : 'Возраст'}: {age}</span>}{person.deathday && <span>Дата смерти: {displayDate(person.deathday)}</span>}{person.place_of_birth && <span>{person.place_of_birth}</span>}</div><p className="person-hero-note">{allWorks.length ? `${allWorks.length} ${allWorks.length === 1 ? 'работа' : 'работ в фильмографии'}` : 'Фильмография пока не заполнена'}</p></div>
      </div>
    </section>

    <div className="person-content">
      <section className="person-about" aria-label="Биография"><div><span className="person-section-kicker">ИСТОРИЯ</span><h2>Биография</h2>{biography ? <><p id="person-biography" className="person-bio">{bioExpanded ? biography : preview}</p>{isLongBio && <button type="button" className="person-bio-toggle" aria-controls="person-biography" aria-expanded={bioExpanded} onClick={() => setBioExpanded(value => !value)}>{bioExpanded ? 'Свернуть' : 'Читать полностью'}</button>}</> : <p className="person-empty">Биография пока недоступна.</p>}</div><aside className="person-about-meta">{person.imdb_id && <p><span>IMDb ID</span><strong>{person.imdb_id}</strong></p>}<div className="person-theme"><span>Тема интерфейса</span><ThemePicker compact /></div></aside></section>
      <section className="person-filmography" aria-label="Фильмография"><div className="person-section-heading"><div><span className="person-section-kicker">НА ЭКРАНЕ</span><h2>Фильмография</h2><p>{filmography.length} работ</p></div><div className="person-rail-controls"><button type="button" aria-label="Прокрутить фильмографию назад" onClick={() => scroll(-1)}><Icon name="left" /></button><button type="button" aria-label="Прокрутить фильмографию вперёд" onClick={() => scroll(1)}><Icon name="right" /></button></div></div>
        <div className="person-filmography-toolbar"><div className="person-filter" role="group" aria-label="Фильтр фильмографии">{([['all', 'Все'], ['movie', 'Фильмы'], ['tv', 'Сериалы']] as [PersonFilter, string][]).map(([value, label]) => <button type="button" key={value} className={filter === value ? 'active' : ''} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div><label>Сортировка<select value={sort} onChange={event => setSort(event.target.value as PersonSort)}><option value="popular">По популярности</option><option value="new">Сначала новые</option><option value="old">Сначала старые</option><option value="imdb">По рейтингу IMDb</option></select></label></div>
        {actionError && <p className="person-action-error" role="alert">{actionError}</p>}
        {visible.length ? <div ref={trackRef} className="person-work-track" role="region" aria-label="Работы в фильмографии" tabIndex={0} onKeyDown={onTrackKeyDown}>{visible.map(work => <WorkCard key={workKey(work)} work={work} busy={busyKey === workKey(work)} onStatus={setStatus} />)}</div> : <p className="person-empty person-empty-works">{allWorks.length ? 'Для выбранного фильтра работ нет.' : 'Фильмография пока не заполнена.'}</p>}
        {visibleCount < filmography.length && <button type="button" className="person-more" onClick={() => setVisibleCount(count => count + 40)}>Показать ещё</button>}
      </section>
    </div>
  </div>;
}
