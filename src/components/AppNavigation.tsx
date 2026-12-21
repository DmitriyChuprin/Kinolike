/* eslint-disable @typescript-eslint/no-unused-expressions */
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { NavLink, Link, useNavigate } from 'react-router-dom';
import type { User } from '../types';
import { Icon, type IconName } from './Icon';
import { api, imageUrl } from '../services/api';
import { clearSearchHistory, getSearchHistory, saveSearchHistory, SEARCH_HISTORY_EVENT } from '../services/searchHistory';
import { ThemePicker } from '../theme';

const navItems = [
  { to: '/', label: 'Главная', icon: 'home', end: true },
  { to: '/premieres', label: 'Новинки', icon: 'film' },
  { to: '/want', label: 'Хочу посмотреть', icon: 'bookmark' },
  { to: '/watched', label: 'Просмотрено', icon: 'check' },
  { to: '/recommendations', label: 'Рекомендации', icon: 'star' },
  { to: '/taste-profile', label: 'Мои вкусы', icon: 'user' },
];

export function Sidebar({ user, onNavigate, onLogout }: { user: User | null; onNavigate?: () => void; onLogout?: () => void }) {
  const initial = user?.username?.[0]?.toUpperCase() || '?';
  return (
    <aside className="sidebar glass-panel">
      <Link className="brand" to="/" onClick={onNavigate}>
        <span className="brand-mark">K</span>
        <span><strong>KinoLike</strong><small>Больше, чем просто фильмы</small></span>
      </Link>
      <nav className="sidebar-nav" aria-label="Основная навигация">
        {navItems.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} onClick={onNavigate} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            <span className="nav-icon"><Icon name={item.icon as IconName} /></span><span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-quote">«Хорошие фильмы<br />делают жизнь лучше»<i>—</i></div>
      <ThemePicker compact />
      {user?.is_admin && <NavLink to="/admin/users" onClick={onNavigate} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}><span className="nav-icon"><Icon name="user" /></span><span>Пользователи</span></NavLink>}
      {user ? <><Link className="sidebar-user" to="/profile" onClick={onNavigate}><span className="avatar">{initial}</span><span>{user.username}<small>Мой профиль</small></span><span className="user-chevron"><Icon name="right" /></span></Link><button className="sidebar-logout" onClick={() => { onLogout?.(); onNavigate?.(); }}>Выйти</button></> : <Link className="sidebar-user" to="/login" onClick={onNavigate}><span className="avatar">?</span><span>Войти<small>В личный кабинет</small></span><span className="user-chevron"><Icon name="right" /></span></Link>}
    </aside>
  );
}

export function SearchBar({ value = '', onChange, onSubmit, userId = null }: { value?: string; onChange?: (value: string) => void; onSubmit?: (value: string) => void; userId?: number | null }) {
  const [internal, setInternal] = useState(value);
  const [suggestions, setSuggestions] = useState<{ id: number; title: string; type: string; year: string; poster: string }[]>([]);
  const [historyState, setHistoryState] = useState(() => ({ owner: userId, items: getSearchHistory(userId) }));
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();
  const current = onChange ? value : internal;
  const history = historyState.owner === userId ? historyState.items : [];
  const recent = current.trim().length < 2;
  const options = recent ? history.map(title => ({ id: 0, title, type: 'recent', year: '', poster: '' })) : suggestions;
  useEffect(() => {
    const refresh = () => setHistoryState({ owner: userId, items: getSearchHistory(userId) });
    refresh();
    setSuggestions([]);
    window.addEventListener(SEARCH_HISTORY_EVENT, refresh);
    return () => window.removeEventListener(SEARCH_HISTORY_EVENT, refresh);
  }, [userId]);
  useEffect(() => {
    const focusSearch = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); inputRef.current?.focus(); inputRef.current?.select(); }
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setSuggestions([]); setActive(-1);
    setSearchError(false);
    setSearching(false);
    if (current.trim().length < 2) return;
    const timer = window.setTimeout(() => {
      setSearching(true);
      api.tmdb.search(current.trim(), 'multi', 1, {}, controller.signal).then(data => {
        if (!cancelled) {
          const seen = new Set<string>();
          setSuggestions(data.results.filter(item => {
            const key = `${item.media_type || (item.name ? 'person' : 'movie')}:${item.id}`;
            if (seen.has(key)) return false;
            seen.add(key); return true;
          }).slice(0, 6).map(item => ({ id: item.id, title: item.title || item.name || 'Без названия', type: item.media_type || (item.name ? 'person' : 'movie'), year: String(item.release_date || item.first_air_date || '').slice(0, 4), poster: imageUrl(item.poster_path || item.profile_path, 'w92') })));
        }
      }).catch(() => { if (!cancelled) setSearchError(true); }).finally(() => { if (!cancelled) setSearching(false); });
    }, 300);
    return () => { cancelled = true; controller.abort(); window.clearTimeout(timer); };
  }, [current]);
  const clear = () => { setInternal(''); setSuggestions([]); setActive(-1); setOpen(false); };
  const submitQuery = (query: string) => { saveSearchHistory(userId, query); onSubmit ? onSubmit(query) : navigate(`/search?q=${encodeURIComponent(query)}`); clear(); };
  const select = (item: typeof options[number]) => { if (item.type === 'recent') { submitQuery(item.title); return; } saveSearchHistory(userId, current); clear(); navigate(`/${item.type}/${item.id}`); };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') setOpen(false);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive(index => Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))); }
    if (event.key === 'Enter' && open && active >= 0 && options[active]) { event.preventDefault(); select(options[active]); }
  };
  const dropdown = open && (options.length > 0 || searching || searchError || (!recent && !searching));
  return <form className="search-bar glass-panel" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onSubmit={event => { event.preventDefault(); if (current.trim().length >= 2) submitQuery(current.trim()); }}>
    <Icon name="search" className="search-icon" />
    <input ref={inputRef} value={current} onChange={event => { onChange ? onChange(event.target.value) : setInternal(event.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={keys} placeholder="Фильмы, сериалы, актёры…" aria-label="Поиск" role="combobox" aria-autocomplete="list" aria-expanded={dropdown} aria-controls="search-suggestions" aria-activedescendant={dropdown && active >= 0 ? `suggestion-${active}` : undefined} maxLength={200} />
    <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd>
    {dropdown && <div className="search-suggestions" id="search-suggestions" role="listbox">{recent && history.length > 0 && <div className="search-suggestions-heading"><span>Недавние запросы</span><button type="button" onMouseDown={event => event.preventDefault()} onClick={() => clearSearchHistory(userId)}>Очистить</button></div>}{options.map((item, index) => <button type="button" role="option" aria-selected={index === active} id={`suggestion-${index}`} key={`${item.type}-${item.id}-${item.title}`} onMouseDown={event => event.preventDefault()} onClick={() => select(item)}>{item.poster && <img src={item.poster} alt="" loading="lazy" />}<span>{item.title}<small>{item.type === 'recent' ? 'Недавний запрос' : [item.year, item.type === 'tv' ? 'сериал' : item.type === 'person' ? 'персона' : 'фильм'].filter(Boolean).join(' · ')}</small></span></button>)}{searching && <p role="status">Ищем…</p>}{searchError && <p role="alert">Подсказки недоступны. Нажмите Enter для поиска.</p>}{!recent && !searching && !searchError && !options.length && <p>Ничего не найдено — нажмите Enter для полного поиска.</p>}</div>}
  </form>;
}
