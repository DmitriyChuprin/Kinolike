import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from './components/Icon';
import { Sidebar, SearchBar } from './components/AppNavigation';
import { api, invalidateSessionRequests } from './services/api';
import type { User } from './types';

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  sessionVersion: number;
  login: (email: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setUser: (user: User | null) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionVersion, setSessionVersion] = useState(0);
  const sessionVersionRef = useRef(0);
  const currentUserId = useRef<number | null>(null);
  const authOperationVersion = useRef(0);
  const authMutation = useRef<AbortController | null>(null);
  const changeUser = (next: User | null, initial = false) => {
    const nextId = next?.id ?? null;
    if (currentUserId.current !== nextId) {
      if (!initial) invalidateSessionRequests();
      currentUserId.current = nextId;
      sessionVersionRef.current += 1;
      setSessionVersion(sessionVersionRef.current);
    }
    setUser(next);
  };

  useEffect(() => {
    let cancelled = false;
    const initialVersion = authOperationVersion.current;
    const expired = () => {
      authOperationVersion.current += 1;
      authMutation.current?.abort();
      authMutation.current = null;
      invalidateSessionRequests();
      changeUser(null);
      setLoading(false);
    };
    window.addEventListener('kinolike:auth-expired', expired);
    const isCurrent = () => !cancelled && initialVersion === authOperationVersion.current;
    api.auth.me().then(({ user: currentUser }) => { if (isCurrent()) changeUser(currentUser, true); })
      .catch(() => { if (isCurrent()) changeUser(null, true); })
      .finally(() => { if (isCurrent()) setLoading(false); });
    return () => { cancelled = true; window.removeEventListener('kinolike:auth-expired', expired); };
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user, loading, sessionVersion, setUser: next => { if (sessionVersion === sessionVersionRef.current) changeUser(next); },
    async login(email, password) {
      const version = ++authOperationVersion.current;
      authMutation.current?.abort();
      const controller = new AbortController();
      authMutation.current = controller;
      try {
        const result = await api.auth.login(email, password, controller.signal);
        if (version !== authOperationVersion.current) throw new DOMException('Session changed', 'AbortError');
        localStorage.removeItem('authToken'); changeUser(result.user);
      } finally {
        if (authMutation.current === controller) authMutation.current = null;
        if (version === authOperationVersion.current) setLoading(false);
      }
    },
    async register(username, email, password) {
      const version = ++authOperationVersion.current;
      authMutation.current?.abort();
      const controller = new AbortController();
      authMutation.current = controller;
      try {
        const result = await api.auth.register(username, email, password, controller.signal);
        if (version !== authOperationVersion.current) throw new DOMException('Session changed', 'AbortError');
        localStorage.removeItem('authToken'); changeUser(result.user);
      } finally {
        if (authMutation.current === controller) authMutation.current = null;
        if (version === authOperationVersion.current) setLoading(false);
      }
    },
    async logout() {
      const previousUser = user;
      authOperationVersion.current += 1;
      authMutation.current?.abort();
      authMutation.current = null;
      setLoading(true);
      invalidateSessionRequests();
      changeUser(null);
      try {
        await api.auth.logout();
        localStorage.removeItem('authToken');
      } catch {
        // An HttpOnly cookie cannot be cleared locally. Keep the account state
        // consistent with the still-active server session and allow a retry.
        changeUser(previousUser);
      } finally { setLoading(false); }
    },
  }), [user, loading, sessionVersion]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth должен использоваться внутри AuthProvider');
  return context;
}

export function SessionAppLayout() {
  const { sessionVersion, loading } = useAuth();
  return loading ? <LoadingPage /> : <AppLayout key={sessionVersion} />;
}

export function ProtectedRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingPage />;
  return user ? <Outlet /> : <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
}

export function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const search = (query: string) => { if (query) navigate(`/search?q=${encodeURIComponent(query)}`); };
  useEffect(() => { setMenuOpen(false); }, [location.pathname]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  const initial = user?.username?.[0]?.toUpperCase() || '?';

  const isHome = location.pathname === '/';
  const isTitle = /^\/(movie|tv)\/\d+$/.test(location.pathname);
  const isPerson = /^\/person\/\d+$/.test(location.pathname);
  const isSearch = location.pathname === '/search';
  const isRecommendations = location.pathname === '/recommendations';
  const isLists = location.pathname === '/want' || location.pathname === '/watched';
  const isProfile = location.pathname === '/profile';
  const isPremieres = location.pathname === '/premieres';
  const isCinematic = isHome || isTitle || isPerson || isSearch || isRecommendations || isLists || isProfile || isPremieres;
  return <div className={`app-shell ${isCinematic ? 'netflix-home-shell' : ''} ${isTitle ? 'netflix-title-shell' : ''} ${isPerson ? 'netflix-person-shell' : ''} ${isSearch ? 'netflix-search-shell' : ''} ${isRecommendations ? 'netflix-recommendations-shell' : ''} ${isLists ? 'netflix-lists-shell' : ''} ${isProfile ? 'netflix-profile-shell' : ''}`}>
    <div className={`mobile-scrim ${menuOpen ? 'visible' : ''}`} onClick={() => setMenuOpen(false)} />
    <div className={`sidebar-wrap ${menuOpen ? 'open' : ''}`}>{(menuOpen || !isCinematic) && <Sidebar user={user} onNavigate={() => setMenuOpen(false)} onLogout={logout} />}</div>
    <main className="page-shell">
      <header className="topbar"><button className="mobile-menu-button" onClick={() => setMenuOpen(open => !open)} aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"} aria-expanded={menuOpen}><Icon name="menu" /></button>{isCinematic && <><Link className="netflix-home-brand" to="/" aria-label="KinoLike — главная"><span className="netflix-home-brand-mark">K</span><span>KinoLike</span></Link><nav className="netflix-home-nav" aria-label="Разделы"><NavLink to="/" end>Главная</NavLink><NavLink to="/premieres">Новинки</NavLink><Link to="/catalog?type=movie">Фильмы</Link><Link to="/catalog?type=tv">Сериалы</Link><Link to="/recommendations">Для вас</Link></nav></>}{!isSearch && <SearchBar onSubmit={search} userId={user?.id} />}<div className="topbar-actions">{user ? <Link to="/profile" className="profile-chip"><span className="avatar">{initial}</span><span className="profile-name">{user.username}</span></Link> : <Link to="/login" className="secondary-button topbar-login">Войти</Link>}</div></header>
      <div className="route-breadcrumb">{location.pathname !== '/' && <Link to="/">Главная</Link>}{location.pathname !== '/' && <span> / </span>}<span>{location.pathname === '/' ? 'Главная' : isPremieres ? 'Новинки' : location.pathname.startsWith('/taste-profile') ? 'Мои вкусы' : location.pathname.startsWith('/wrapped') ? 'Мой киногод' : location.pathname.startsWith('/stats') ? 'Статистика' : location.pathname.startsWith('/recommendations') ? 'Рекомендации' : location.pathname.startsWith('/watched') ? 'Просмотрено' : location.pathname.startsWith('/want') ? 'Хочу посмотреть' : location.pathname.startsWith('/search') ? 'Поиск' : location.pathname.startsWith('/catalog') ? 'Каталог' : location.pathname.startsWith('/profile') ? 'Профиль' : location.pathname.startsWith('/person') ? 'Персона' : 'О фильме'}</span></div>
      <div className="page-content"><Outlet /></div>
    </main>
    <nav className="mobile-bottom-nav" aria-label="Навигация"><NavLink to="/" end><Icon name="home" /><small>Главная</small></NavLink><NavLink to="/want"><Icon name="bookmark" /><small>Хочу</small></NavLink><NavLink to="/watched"><Icon name="check" /><small>Просмотрено</small></NavLink><NavLink to="/recommendations"><Icon name="star" /><small>Для вас</small></NavLink></nav>
  </div>;
}

export function LoadingPage() { return <div className="empty-page glass-panel"><span className="empty-icon">◌</span><p>Загружаем KinoLike…</p></div>; }
export function NotFoundPage() { return <div className="empty-page glass-panel"><span className="empty-icon">◌</span><h1>Страница не найдена</h1><p>Но хорошее кино всегда где-то рядом.</p><Link className="primary-button" to="/">Вернуться домой</Link></div>; }
