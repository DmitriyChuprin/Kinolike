import '../profile-netflix.css';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../App';
import { api } from '../services/api';
import { ThemePicker } from '../theme';
import type { Statistics, User } from '../types';

type Notice = { text: string; error: boolean } | null;
const sources = [
  { id: 'phantom', name: 'Phantom', detail: 'Онлайн-каталог' },
  { id: 'videohub', name: 'VideoHUB', detail: 'Онлайн-каталог' },
  { id: 'rezka', name: 'Rezka', detail: 'Онлайн-каталог · до 720p' },
] as const;
const recordsLabel = (count: number) => count % 10 === 1 && count % 100 !== 11 ? 'запись' : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? 'записи' : 'записей';

export function ProfilePage() {
  const { user, setUser, logout } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState<Statistics | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState(false);
  const [statsRetry, setStatsRetry] = useState(0);
  const [editing, setEditing] = useState(false);
  const [username, setUsername] = useState(user?.username || '');
  const [email, setEmail] = useState(user?.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [selectedSource, setSelectedSource] = useState(user?.preferred_streaming_source || 'phantom');
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(Boolean(user?.english_subtitles_enabled));

  useEffect(() => {
    if (!editing) { setUsername(user?.username || ''); setEmail(user?.email || ''); }
  }, [user?.username, user?.email, editing]);
  useEffect(() => { setSelectedSource(user?.preferred_streaming_source || 'phantom'); }, [user?.preferred_streaming_source]);
  useEffect(() => { setSubtitlesEnabled(Boolean(user?.english_subtitles_enabled)); }, [user?.english_subtitles_enabled]);
  useEffect(() => {
    let active = true;
    setStatsLoading(true); setStatsError(false);
    void api.watched.stats().then(data => { if (active) setStats(data); })
      .catch(() => { if (active) { setStats(null); setStatsError(true); } })
      .finally(() => { if (active) setStatsLoading(false); });
    return () => { active = false; };
  }, [statsRetry]);
  if (!user) return null;

  const report = (error: unknown, fallback: string) => setNotice({ text: error instanceof Error ? error.message : fallback, error: true });
  const save = async (event: FormEvent) => {
    event.preventDefault(); setNotice(null); setBusy(true);
    try {
      const result = await api.auth.updateProfile({ username: username.trim(), email: email.trim() });
      setUser(result.user); setEditing(false); setNotice({ text: 'Профиль сохранён', error: false });
    } catch (error) { report(error, 'Не удалось сохранить профиль'); }
    finally { setBusy(false); }
  };
  const setStreamingSource = async (preferred_streaming_source: User['preferred_streaming_source']) => {
    setNotice(null); setSelectedSource(preferred_streaming_source); setBusy(true);
    try {
      const result = await api.auth.updateProfile({ preferred_streaming_source });
      setUser(result.user); setNotice({ text: 'Источник онлайн-просмотра сохранён', error: false });
    } catch (error) { setSelectedSource(user.preferred_streaming_source); report(error, 'Не удалось сохранить источник'); }
    finally { setBusy(false); }
  };
  const setEnglishSubtitles = async (english_subtitles_enabled: boolean) => {
    setNotice(null); setSubtitlesEnabled(english_subtitles_enabled); setBusy(true);
    try {
      const result = await api.auth.updateProfile({ english_subtitles_enabled });
      setUser(result.user); setNotice({ text: 'Настройка субтитров сохранена', error: false });
    } catch (error) { setSubtitlesEnabled(Boolean(user.english_subtitles_enabled)); report(error, 'Не удалось сохранить настройку субтитров'); }
    finally { setBusy(false); }
  };
  const changePassword = async (event: FormEvent) => {
    event.preventDefault(); setNotice(null); setBusy(true);
    try {
      await api.auth.changePassword(currentPassword, newPassword);
      setCurrentPassword(''); setNewPassword(''); setNotice({ text: 'Пароль изменён', error: false });
    } catch (error) { report(error, 'Не удалось изменить пароль'); }
    finally { setBusy(false); }
  };
  const exportData = async () => {
    setNotice(null);
    try {
      const data = await api.lists.exportAll();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `kinolike-export-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url);
    } catch (error) { report(error, 'Не удалось экспортировать данные'); }
  };
  const importData = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; if (!file) return;
    setNotice(null); setBusy(true);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) throw new Error('Файл должен содержать массив записей');
      const result = await api.lists.importAll(parsed);
      setNotice({ text: `Импортировано ${result.count} ${recordsLabel(result.count)}`, error: false });
      setStatsRetry(value => value + 1);
    } catch (error) { report(error, 'Ошибка импорта'); }
    finally { event.target.value = ''; setBusy(false); }
  };

  return <div className="netflix-profile-page">
    <header className="profile-hero">
      <p className="profile-kicker">ВАШЕ ПРОСТРАНСТВО · KINOLIKE</p>
      <div className="profile-identity"><span className="profile-avatar" aria-hidden="true">{user.avatar_url ? <img src={user.avatar_url} alt="" /> : user.username?.[0]?.toUpperCase() || '?'}</span><div><p>Личный профиль</p><h1>{user.username}</h1><span>{user.email}</span>{user.is_admin && <small className="profile-role">Администратор</small>}</div></div>
    </header>
    <div className="profile-content">
      {notice && <p className={`profile-notice ${notice.error ? 'is-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      <section className="profile-section" aria-labelledby="profile-stats-title"><div className="profile-section-heading"><div><p className="profile-kicker">ВАША ИСТОРИЯ</p><h2 id="profile-stats-title">Просмотрено</h2></div><Link to="/watched">Открыть список →</Link></div>
        {statsLoading ? <p className="profile-state" role="status">Загружаем статистику…</p> : statsError ? <div className="profile-state" role="alert">Не удалось загрузить статистику. <button type="button" onClick={() => setStatsRetry(value => value + 1)}>Повторить</button></div> : stats && <div className="profile-stats-grid"><div><strong>{stats.movies}</strong><span>Фильмов</span></div><div><strong>{stats.tv}</strong><span>Сериалов</span></div><div><strong>{stats.avgRating > 0 ? stats.avgRating.toFixed(1) : '—'}</strong><span>Средняя оценка</span></div></div>}
      </section>
      <div className="profile-columns"><div className="profile-column">
        <section className="profile-section" aria-labelledby="profile-sources-title"><div className="profile-section-heading"><div><p className="profile-kicker">ПРОСМОТР</p><h2 id="profile-sources-title">Источники</h2></div></div><p className="profile-hint">Выберите предпочитаемый онлайн-источник. Доступность фильма проверяется перед просмотром.</p>
          <div className="profile-source-list" role="radiogroup" aria-label="Источник онлайн-просмотра">{sources.map(source => <label key={source.id} className={`profile-source ${selectedSource === source.id ? 'selected' : ''}`}><input type="radio" name="streaming-source" checked={selectedSource === source.id} disabled={busy} onChange={() => void setStreamingSource(source.id)} /><span><strong>{source.name}</strong><small>{source.detail}</small></span><em>{selectedSource === source.id ? 'Выбран' : 'Выбрать'}</em></label>)}</div>
          {(user.jellyfin_enabled || user.is_admin) && <div className={`profile-jellyfin ${user.jellyfin_enabled ? '' : 'is-disabled'}`}><span className="profile-source-dot" /><div><strong>Jellyfin</strong><small>{user.jellyfin_enabled ? 'Доступ разрешён для вашего аккаунта' : 'Доступ для вашего аккаунта отключён'}</small></div><span>{user.jellyfin_enabled ? 'Доступен' : 'Отключён'}</span></div>}
          {user.is_admin && <Link className="profile-admin-link" to="/admin/users">Управление доступом пользователей →</Link>}
        </section>
        <section className="profile-section" aria-labelledby="profile-preferences-title"><div className="profile-section-heading"><div><p className="profile-kicker">ПРЕДПОЧТЕНИЯ</p><h2 id="profile-preferences-title">Для вашего просмотра</h2></div></div><div className="profile-preference"><strong>Оформление</strong><ThemePicker /></div><label className="profile-preference profile-check"><span><strong>English subtitles</strong><small>Включать автоматически, когда они доступны</small></span><input type="checkbox" checked={subtitlesEnabled} disabled={busy} onChange={event => void setEnglishSubtitles(event.target.checked)} /></label><Link className="profile-admin-link" to="/taste-profile">Мои вкусы и предпочтения →</Link></section>
      </div><div className="profile-column">
        <section className="profile-section" aria-labelledby="profile-account-title"><div className="profile-section-heading"><div><p className="profile-kicker">АККАУНТ</p><h2 id="profile-account-title">Личные данные</h2></div></div>{editing ? <form onSubmit={save} className="profile-form"><label>Имя<input value={username} onChange={event => setUsername(event.target.value)} required /></label><label>Email<input value={email} onChange={event => setEmail(event.target.value)} type="email" required /></label><div className="profile-actions"><button type="button" onClick={() => setEditing(false)} disabled={busy}>Отмена</button><button type="submit" disabled={busy}>Сохранить</button></div></form> : <div className="profile-account"><div><span>Имя</span><strong>{user.username}</strong></div><div><span>Email</span><strong>{user.email}</strong></div><button type="button" onClick={() => setEditing(true)}>Редактировать профиль</button></div>}</section>
        <section className="profile-section" aria-labelledby="profile-security-title"><div className="profile-section-heading"><div><p className="profile-kicker">БЕЗОПАСНОСТЬ</p><h2 id="profile-security-title">Изменить пароль</h2></div></div><form onSubmit={changePassword} className="profile-form"><label>Текущий пароль<input type="password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} autoComplete="current-password" /></label><label>Новый пароль<input type="password" value={newPassword} onChange={event => setNewPassword(event.target.value)} autoComplete="new-password" /></label><button type="submit" disabled={busy || !currentPassword || !newPassword}>Изменить пароль</button></form></section>
        <section className="profile-section" aria-labelledby="profile-data-title"><div className="profile-section-heading"><div><p className="profile-kicker">ВАШИ ДАННЫЕ</p><h2 id="profile-data-title">Экспорт и импорт</h2></div></div><p className="profile-hint">Сохраните копию списков или восстановите записи из JSON.</p><div className="profile-actions"><button type="button" onClick={() => void exportData()}>Экспорт данных</button><label className="profile-import">Импорт данных<input type="file" accept="application/json,.json" onChange={importData} disabled={busy} /></label></div></section>
        <button type="button" className="profile-logout" onClick={() => void logout().finally(() => navigate('/'))}>Выйти из аккаунта</button>
      </div></div>
    </div>
  </div>;
}
