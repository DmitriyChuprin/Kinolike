import '../search-netflix.css';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MovieCard } from '../components/ui';
import { Icon } from '../components/Icon';
import { api, imageUrl, toMovie, type TmdbItem } from '../services/api';
import { useAuth } from '../App';
import { clearSearchHistory, getSearchHistory, saveSearchHistory, SEARCH_HISTORY_EVENT } from '../services/searchHistory';
import type { Movie } from '../types';

const searchTypes = [
  { value: 'multi', label: 'Все' },
  { value: 'movie', label: 'Фильмы' },
  { value: 'tv', label: 'Сериалы' },
  { value: 'person', label: 'Персоны' },
];

function PersonSearchCard({ item }: { item: TmdbItem }) {
  const [broken, setBroken] = useState(false);
  const photo = !broken && item.profile_path ? imageUrl(item.profile_path, 'w342') : '';
  return <Link className="person-search-card" to={`/person/${item.id}`}>
    <span className="person-search-photo">{photo ? <img src={photo} alt="" loading="lazy" onError={() => setBroken(true)} /> : <span className="poster-placeholder"><Icon name="user" /></span>}</span>
    <span className="person-search-copy"><strong>{item.name || 'Имя не указано'}</strong><small>{item.known_for_department === 'Acting' ? 'Актёр / актриса' : item.known_for_department === 'Directing' ? 'Режиссёр' : item.known_for_department || 'Персона'}</small></span>
  </Link>;
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const query = params.get('q') || '';
  const type = params.get('type') || 'multi';
  const year = params.get('year') || '';
  const sort = params.get('sort') || 'relevance';
  const [input, setInput] = useState(query);
  const [yearInput, setYearInput] = useState(year);
  const [results, setResults] = useState<TmdbItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [historyState, setHistoryState] = useState(() => ({ owner: user?.id ?? null, items: getSearchHistory(user?.id) }));
  const history = historyState.owner === (user?.id ?? null) ? historyState.items : [];
  const inputRef = useRef<HTMLInputElement>(null);
  const key = JSON.stringify([query, type, year, sort]);
  const [loadedKey, setLoadedKey] = useState(key);
  useEffect(() => { setInput(query); }, [query]);
  useEffect(() => { setYearInput(year); }, [year]);
  useEffect(() => {
    const refresh = () => setHistoryState({ owner: user?.id ?? null, items: getSearchHistory(user?.id) });
    refresh();
    window.addEventListener(SEARCH_HISTORY_EVENT, refresh);
    return () => window.removeEventListener(SEARCH_HISTORY_EVENT, refresh);
  }, [user?.id]);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); inputRef.current?.focus(); inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);
  useEffect(() => {
    const nextQuery = input.trim();
    if (nextQuery === query) return;
    const timer = window.setTimeout(() => {
      const next = new URLSearchParams(params);
      if (nextQuery.length >= 2) next.set('q', nextQuery);
      else next.delete('q');
      if (next.toString() !== params.toString()) setParams(next, { replace: true });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [input, query, params, setParams]);
  useEffect(() => { setResults([]); setTotal(0); setPage(1); setLoadedKey(key); }, [key]);
  useEffect(() => {
    if (loadedKey !== key) return;
    if (query.trim().length < 2) { setLoading(false); setTotalPages(0); setError(''); return; }
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true); setError('');
    api.tmdb.search(query, type, page, { year, sort }, controller.signal).then(data => {
      if (cancelled) return;
      const valid = data.results.map(item => ({
        ...item,
        media_type: item.media_type || (type === 'movie' || type === 'tv' || type === 'person' ? type : item.known_for_department ? 'person' : item.title ? 'movie' : 'tv'),
      })).filter(item => ['movie', 'tv', 'person'].includes(item.media_type));
      setResults(current => (page === 1 ? valid : [...current, ...valid]).filter((item, index, all) => all.findIndex(other => other.id === item.id && other.media_type === item.media_type) === index));
      setTotal(data.total_results); setTotalPages(data.total_pages);
    }).catch(error => { if (!cancelled) setError(error instanceof Error ? error.message : 'Ошибка поиска'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [query, type, page, year, sort, retry, key, loadedKey]);
  const update = (values: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(params);
    if (input.trim() !== query) {
      if (input.trim().length >= 2) next.set('q', input.trim());
      else next.delete('q');
    }
    Object.entries(values).forEach(([name, value]) => value ? next.set(name, value) : next.delete(name));
    if (next.toString() !== params.toString()) setParams(next, { replace });
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (input.trim().length >= 2) { saveSearchHistory(user?.id, input); update({ q: input.trim() }); } };
  const clear = () => { setInput(''); update({ q: '' }, true); inputRef.current?.focus(); };
  const requireLogin = () => { navigate(`/login?next=${encodeURIComponent('/search?' + params.toString())}`); };
  const add = async (movie: Movie) => { if (!user) { requireLogin(); return; } await api.lists.add(movie.id, movie.mediaType); };
  const pendingInput = input.trim() !== query;
  const currentResults = loadedKey === key && !pendingInput ? results : [];
  const busy = query.trim().length >= 2 && (loading || pendingInput || loadedKey !== key);
  const shortcutKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  return <div className="search-page netflix-search-page">
    <section className="search-hero" aria-labelledby="search-title">
      <p className="eyebrow">ОТКРОЙТЕ СВОЁ КИНО</p><h1 id="search-title">Поиск</h1>
      <p className="search-intro">Фильмы, сериалы и люди, благодаря которым их хочется смотреть.</p>
      <form className="search-page-form" role="search" onSubmit={submit}>
        <Icon name="search" className="search-page-icon" />
        <input ref={inputRef} value={input} onChange={event => setInput(event.target.value)} placeholder="Название, имя или фраза…" aria-label="Поисковый запрос" minLength={2} maxLength={200} autoFocus autoComplete="off" />
        {input && <button type="button" className="search-clear" onClick={clear} aria-label="Очистить поиск">×</button>}
        <button type="submit" className="search-submit">Найти</button>
      </form>
      <p className="search-shortcut">Нажмите <kbd>{shortcutKey}</kbd> + <kbd>K</kbd>, чтобы вернуться к поиску</p>
      {!query && !input && history.length > 0 && <div className="search-history" aria-label="Недавние запросы"><div><strong>Недавние запросы</strong><button type="button" onClick={() => clearSearchHistory(user?.id)}>Очистить историю</button></div><div className="search-history-items">{history.map(item => <button type="button" key={item} onClick={() => { setInput(item); saveSearchHistory(user?.id, item); update({ q: item }); }}>{item}</button>)}</div></div>}
    </section>
    <section className="search-content" aria-label="Результаты поиска">
      <div className="search-controls">
        <div className="search-type-tabs" role="group" aria-label="Тип результата">{searchTypes.map(item => <button type="button" key={item.value} aria-pressed={type === item.value} className={type === item.value ? 'active' : ''} onClick={() => update({ type: item.value === 'multi' ? '' : item.value, ...(item.value === 'person' ? { year: '', sort: 'relevance' } : {}) })}>{item.label}</button>)}</div>
        <div className="search-filters">
          {type !== 'person' && <input className="year-filter" value={yearInput} onChange={event => { const value = event.target.value.replace(/\D/g, '').slice(0, 4); setYearInput(value); if (!value || /^[1-9]\d{3}$/.test(value)) update({ year: value }); }} placeholder="Год" aria-label="Год выхода" inputMode="numeric" />}
          <select aria-label="Сортировка" value={sort} onChange={event => update({ sort: event.target.value })}><option value="relevance">По совпадению</option><option value="popularity">По популярности</option>{type !== 'person' && <><option value="rating">По рейтингу</option><option value="year">По дате выхода</option></>}</select>
          {(year || type !== 'multi' || sort !== 'relevance') && <button type="button" className="filter-reset" onClick={() => { setYearInput(''); update({ year: '', type: '', sort: '' }); }}>Сбросить фильтры</button>}
        </div>
      </div>
      {yearInput && yearInput !== year && <p className="form-message">Введите год полностью — четыре цифры.</p>}
      <div className="search-results-heading"><h2>{query ? `Результаты по запросу «${query}»` : 'Найдите историю для себя'}</h2><p role="status">{busy ? 'Ищем совпадения…' : query ? `Найдено: ${total.toLocaleString('ru-RU')} · показано: ${currentResults.length}` : 'Введите название фильма, сериала или имя актёра'}</p></div>
      {!pendingInput && error && <div className="search-state" role="alert"><Icon name="search" /><h3>Не удалось выполнить поиск</h3><p>{error}</p><button type="button" className="secondary-button" onClick={() => setRetry(value => value + 1)}>Повторить</button></div>}
      <div className="list-grid search-results" aria-busy={busy}>{currentResults.map(item => item.media_type === 'person'
        ? <PersonSearchCard item={item} key={`person-${item.id}`} />
        : <MovieCard movie={toMovie(item)} key={`${item.media_type}-${item.id}`} onAdd={add} />)}</div>
      {busy && currentResults.length === 0 && <div className="search-skeletons" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <span key={index} />)}</div>}
      {loading && currentResults.length > 0 && <p className="loading-status" role="status">Загружаем…</p>}
      {!busy && !error && query.length >= 2 && !currentResults.length && <div className="search-state"><Icon name="search" /><h3>Ничего не найдено</h3><p>Попробуйте другую фразу или сбросьте фильтры.</p></div>}
      {!query && !pendingInput && <div className="search-state search-empty-prompt"><Icon name="film" /><h3>Что посмотрим сегодня?</h3><p>Начните вводить название, имя или любимую фразу.</p></div>}
      {page < totalPages && !error && !pendingInput && <div className="load-more"><button type="button" className="secondary-button" onClick={() => setPage(value => value + 1)} disabled={loading}>{loading ? 'Загружаем…' : 'Загрузить ещё'}</button></div>}
    </section>
  </div>;
}

export function AuthPage({ register = false }: { register?: boolean }) {
  const { user, login, register: createAccount } = useAuth(); const navigate = useNavigate(); const [params] = useSearchParams(); const next = params.get('next') || '/'; const [username, setUsername] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (user) navigate(next.startsWith('/') ? next : '/', { replace: true }); }, [user, navigate, next]);
  const submit = async (event: FormEvent) => { event.preventDefault(); setError(''); setBusy(true); try { if (register) await createAccount(username.trim(), email.trim(), password); else await login(email.trim(), password); navigate(next.startsWith('/') ? next : '/', { replace: true }); } catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Не удалось выполнить запрос'); } finally { setBusy(false); } };
  return <div className="auth-page glass-panel"><span className="brand-mark">✣</span><p className="eyebrow">KINOLIKE</p><h1>{register ? 'Создать аккаунт' : 'С возвращением'}</h1><p>{register ? 'Соберите свою личную коллекцию' : 'Войдите, чтобы продолжить'}</p><form onSubmit={submit}>{register && <input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Имя пользователя" required minLength={2} autoComplete="username" />}<input value={email} onChange={(event) => setEmail(event.target.value)} type="email" placeholder="Email" required autoComplete="email" /><input value={password} onChange={(event) => setPassword(event.target.value)} type="password" placeholder="Пароль" required minLength={6} autoComplete={register ? 'new-password' : 'current-password'} />{error && <p className="error-message">{error}</p>}<button className="primary-button" type="submit" disabled={busy}>{busy ? 'Подождите…' : register ? 'Зарегистрироваться' : 'Войти'} <span>→</span></button></form><Link to={register ? '/login' : '/register'}>{register ? 'Уже есть аккаунт' : 'Создать аккаунт'}</Link></div>;
}
