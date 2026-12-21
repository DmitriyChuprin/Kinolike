import '../recommendations-netflix.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { MovieCard, MovieRow, RecommendationPrompt } from '../components/ui';
import { ApiRequestError, api, recommendationToMovie, type FranchisePart, type NoveltyMode, type RecommendationItem } from '../services/api';
import type { MediaType, Movie } from '../types';

const negativeReasons = [['too_old', 'Слишком старое'], ['too_new', 'Слишком новое'], ['disliked_genre', 'Не нравится жанр'], ['disliked_actor', 'Не нравится актёр'], ['disliked_director', 'Не нравится режиссёр'], ['unknown', 'Малоизвестное'], ['already_seen', 'Уже видел'], ['not_now', 'Не подходит сейчас'], ['other', 'Другое']];
const componentLabels: [string, string][] = [
  ['personal_match', 'Совпадение с вкусом'],
  ['taste_island', 'Остров вкуса'],
  ['entity_affinity', 'Репутация франшизы, студии и авторов'],
  ['positive_similarity', 'Похоже на любимое'],
  ['negative_similarity', 'Похоже на то, что не зашло'],
  ['quality_score', 'Оценка зрителей'],
  ['imdb_quality_score', 'Рейтинг IMDb'],
  ['mainstream_score', 'Популярность'],
  ['freshness_score', 'Свежесть'],
];
const overlayPhrases = ['Подкручиваем кинорадар…', 'Калибруем баланс знакомого и нового…', 'Сверяемся с вашим вкусом…', 'Пересчитываем подборку…'];
const noveltyOptions: [NoveltyMode, string][] = [['all', 'Всё подряд'], ['fresh', 'Свежие'], ['deep', 'Поглубже']];
const partKey = (part: { tmdb_id: number; media_type: MediaType }) => `${part.media_type}:${part.tmdb_id}`;
type FeedbackAction = 'want_to_watch' | 'watched' | 'not_interested' | 'hide';
type QualityAction = 'relevant' | 'irrelevant';
type BusyKind = 'initial' | 'refresh' | 'ask' | 'more' | null;
type ErrorState = { message: string; timeout: boolean; operation: Exclude<BusyKind, null> };
type Collection = { key: string; title: string; media_type?: MediaType; items: RecommendationItem[] };

function requestError(error: unknown, operation: Exclude<BusyKind, null>): ErrorState {
  const timeout = error instanceof ApiRequestError && [408, 504].includes(error.status);
  return { message: error instanceof Error ? error.message : 'Не удалось получить рекомендации', timeout, operation };
}

export function RecommendationsPage() {
  const [params] = useSearchParams();
  const [type, setType] = useState<'all' | MediaType>('all');
  const [recommendations, setRecommendations] = useState<Movie[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [busy, setBusy] = useState<BusyKind>('initial');
  const [error, setError] = useState<ErrorState | null>(null);
  const [lastQuery, setLastQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<string[]>([]);
  const [pendingCatalog, setPendingCatalog] = useState(false);
  const [notice, setNotice] = useState('');
  const [reasonPicker, setReasonPicker] = useState<{ movie: Movie; action: 'not_interested' | 'hide' } | null>(null);
  const [feedbackPending, setFeedbackPending] = useState('');
  const [feedbackError, setFeedbackError] = useState<Record<string, string>>({});
  const [feedbackDone, setFeedbackDone] = useState<Record<string, FeedbackAction>>({});
  const [qualityLabels, setQualityLabels] = useState<Record<string, QualityAction>>({});
  const [breakdownKey, setBreakdownKey] = useState('');
  const [overlay, setOverlay] = useState('');
  const [novelty, setNovelty] = useState<NoveltyMode>('all');
  const [noveltyBusy, setNoveltyBusy] = useState(false);
  const [franchise, setFranchise] = useState<{ movie: Movie; name: string; parts: FranchisePart[]; selected: string[] } | null>(null);
  const requestVersion = useRef(0);

  // Клик по карточке = «открыл». Это единственный онлайн-сигнал интереса:
  // показы пишутся в recommendation_events, открытие — в opened_at.
  const openedRef = useRef(new Set<string>());
  const trackOpen = (movie: Movie) => {
    const key = `${movie.mediaType}:${movie.id}`;
    if (openedRef.current.has(key)) return;
    openedRef.current.add(key);
    void api.recommendations.feedback({ tmdb_id: movie.id, media_type: movie.mediaType, recommendation_id: movie.recommendationId, action: 'open' })
      .catch(() => { openedRef.current.delete(key); });
  };

  // Короткий блокирующий оверлей: гасит случайные двойные клики, когда
  // карточка схлопывается и следующая подпрыгивает под палец.
  const showOverlay = () => {
    setOverlay(overlayPhrases[Math.floor(Math.random() * overlayPhrases.length)]);
    window.setTimeout(() => setOverlay(''), 500);
  };

  const load = async (refresh = false) => {
    const version = ++requestVersion.current;
    setBusy(refresh ? 'refresh' : 'initial'); setError(null); setNotice('');
    try {
      const [recData, smartData] = await Promise.all([api.recommendations.get(refresh), api.recommendations.collections().catch(() => ({ collections: [] }))]);
      if (version !== requestVersion.current) return;
      setRecommendations((recData.recommendations || []).map(recommendationToMovie).filter(movie => movie.id > 0));
      setCollections(smartData.collections || []);
      setPendingCatalog(Boolean(recData.pending));
      setLastQuery(''); setActiveFilters([]); setFeedbackDone({});
      return Boolean(recData.pending);
    } catch (cause) {
      if (version === requestVersion.current) setError(requestError(cause, refresh ? 'refresh' : 'initial'));
    } finally {
      if (version === requestVersion.current) setBusy(null);
    }
  };

  useEffect(() => { void load(); return () => { requestVersion.current += 1; }; }, []);

  useEffect(() => {
    let alive = true;
    api.tasteProfile.preferences()
      .then(response => { if (alive && response.preferences?.novelty) setNovelty(response.preferences.novelty); })
      .catch(() => { /* режим новизны не критичен для загрузки ленты */ });
    return () => { alive = false; };
  }, []);

  const changeNovelty = async (mode: NoveltyMode) => {
    if (mode === novelty || noveltyBusy) return;
    const previous = novelty;
    setNovelty(mode); setNoveltyBusy(true); setNotice('');
    try {
      await api.tasteProfile.update({ novelty: mode });
      // Пересчёт идёт в фоне: если подборка ещё готовится, пробуем забрать её пару раз.
      let pending = await load(true);
      for (let attempt = 0; pending && attempt < 3; attempt += 1) {
        await new Promise(resolve => { window.setTimeout(resolve, 2500); });
        pending = await load(true);
      }
    } catch (cause) {
      setNovelty(previous);
      setNotice(cause instanceof Error ? cause.message : 'Не удалось изменить режим подборки');
    } finally { setNoveltyBusy(false); }
  };

  // «Смотрел» по фильму франшизы: спрашиваем остальные части и даём отметить их
  // пакетно (source='batch', в модель вкуса они не попадают).
  const watchedWithFranchise = async (movie: Movie) => {
    try {
      const response = await api.lists.collection(movie.id, movie.mediaType);
      const others = (response.parts || []).filter(part => !(part.tmdb_id === movie.id && part.media_type === movie.mediaType));
      if (!response.collection || !others.length) { void sendFeedback(movie, 'watched'); return; }
      setFranchise({ movie, name: response.collection.name || 'Франшиза', parts: others, selected: others.map(partKey) });
    } catch { void sendFeedback(movie, 'watched'); }
  };

  const togglePart = (key: string) => setFranchise(current => current
    ? { ...current, selected: current.selected.includes(key) ? current.selected.filter(item => item !== key) : [...current.selected, key] }
    : current);

  const confirmFranchise = async () => {
    if (!franchise) return;
    const { movie, parts, selected } = franchise;
    const picked = parts.filter(part => selected.includes(partKey(part)));
    setFranchise(null);
    if (picked.length) {
      try {
        await api.lists.batch({ items: picked.map(part => ({ tmdb_id: part.tmdb_id, media_type: part.media_type })), status: 'watched' });
        const pickedKeys = new Set(picked.map(partKey));
        setRecommendations(current => current.filter(item => !pickedKeys.has(`${item.mediaType}:${item.id}`)));
        setNotice(`Отмечено частей франшизы: ${picked.length}`);
      } catch (cause) {
        setNotice(cause instanceof Error ? cause.message : 'Не удалось отметить части франшизы');
      }
    }
    void sendFeedback(movie, 'watched');
  };

  const custom = async (query: string) => {
    const version = ++requestVersion.current;
    setSubmittedQuery(query); setBusy('ask'); setError(null); setNotice(''); setPendingCatalog(false);
    setRecommendations([]); setActiveFilters([]);
    try {
      const result = await api.recommendations.ask(query);
      if (version !== requestVersion.current) return;
      setLastQuery(query);
      setActiveFilters(result.filters || []);
      setRecommendations((result.recommendations || []).map(recommendationToMovie).filter(movie => movie.id > 0));
      setFeedbackDone({});
    } catch (cause) {
      if (version === requestVersion.current) setError(requestError(cause, 'ask'));
    } finally {
      if (version === requestVersion.current) setBusy(null);
    }
  };

  const more = async () => {
    if (!lastQuery) return;
    const version = ++requestVersion.current;
    setBusy('more'); setError(null); setNotice('');
    try {
      const result = await api.recommendations.more(lastQuery, recommendations.map(movie => ({ tmdb_id: movie.id, media_type: movie.mediaType })));
      if (version !== requestVersion.current) return;
      setActiveFilters(result.filters || activeFilters);
      setRecommendations((result.recommendations || []).map(recommendationToMovie).filter(movie => movie.id > 0));
      setFeedbackDone({});
    } catch (cause) {
      if (version === requestVersion.current) setError(requestError(cause, 'more'));
    } finally {
      if (version === requestVersion.current) setBusy(null);
    }
  };

  const cancel = () => { requestVersion.current += 1; setBusy(null); setNotice('Ожидание остановлено. Вы можете изменить запрос.'); };
  const retry = () => {
    if (!error) return;
    if (error.operation === 'ask') void custom(submittedQuery);
    else if (error.operation === 'more') void more();
    else void load(true);
  };
  const filtered = useMemo(() => type === 'all' ? recommendations : recommendations.filter(movie => movie.mediaType === type), [recommendations, type]);

  const sendFeedback = async (movie: Movie, action: FeedbackAction, reason?: string) => {
    const key = `${movie.mediaType}:${movie.id}`;
    showOverlay();
    setFeedbackPending(key); setFeedbackError(current => ({ ...current, [key]: '' }));
    try {
      await api.recommendations.feedback({ tmdb_id: movie.id, media_type: movie.mediaType, recommendation_id: movie.recommendationId, action, reason });
      setReasonPicker(null);
      setFeedbackDone(current => ({ ...current, [key]: action }));
      if (['hide', 'not_interested', 'watched'].includes(action)) setRecommendations(current => current.filter(item => item.id !== movie.id || item.mediaType !== movie.mediaType));
    } catch (cause) {
      setFeedbackError(current => ({ ...current, [key]: cause instanceof Error ? cause.message : 'Не удалось сохранить реакцию' }));
    } finally { setFeedbackPending(''); }
  };
  const labelQuality = async (movie: Movie, action: QualityAction) => {
    const key = `${movie.mediaType}:${movie.id}`;
    setFeedbackPending(key); setFeedbackError(current => ({ ...current, [key]: '' }));
    try {
      await api.recommendations.feedback({ tmdb_id: movie.id, media_type: movie.mediaType, recommendation_id: movie.recommendationId, action });
      setQualityLabels(current => ({ ...current, [key]: action }));
    } catch (cause) {
      setFeedbackError(current => ({ ...current, [key]: cause instanceof Error ? cause.message : 'Не удалось сохранить оценку' }));
    } finally { setFeedbackPending(''); }
  };
  const react = (movie: Movie, action: FeedbackAction) => action === 'hide' || action === 'not_interested' ? setReasonPicker({ movie, action }) : action === 'watched' ? void watchedWithFranchise(movie) : void sendFeedback(movie, action);
  const selectedCollection = collections.find(collection => collection.key === params.get('collection'));

  return <div className="recommendations-page netflix-recommendations-page">
    <div className="recommendations-hero"><div className="recommendations-hero-copy"><p className="eyebrow">KINOLIKE · AI-ПОДБОР</p><h1>Найдите кино под настроение</h1><p>Расскажите, что хочется увидеть. Подбор сохранит ваши условия и покажет, почему подходит каждый результат.</p></div><span className="recommendations-hero-symbol" aria-hidden="true">✦</span></div>
    <div className="recommendations-content">
      <RecommendationPrompt onSubmit={custom} busy={busy === 'ask'} onCancel={busy === 'ask' ? cancel : undefined} />
      {busy && <div className="recommendations-progress" role="status"><span className="recommendations-progress-bar" aria-hidden="true" /><strong>{busy === 'ask' ? 'Проверяем условия и ищем совпадения…' : busy === 'more' ? 'Ищем другие варианты…' : 'Готовим персональную подборку…'}</strong><small>Это может занять до 20 секунд.</small></div>}
      {notice && <p className="recommendations-notice" role="status">{notice}</p>}
      {error && <div className="recommendations-error" role="alert"><Icon name="search" /><div><strong>{error.timeout ? 'Время ожидания истекло' : 'Не удалось загрузить рекомендации'}</strong><p>{error.message}</p></div><button type="button" onClick={retry}>Повторить</button></div>}
      <div className="recommendations-toolbar"><div className="recs-tabs" role="group" aria-label="Тип рекомендаций">{[['all', 'Все'], ['movie', 'Фильмы'], ['tv', 'Сериалы']].map(([value, label]) => <button type="button" aria-pressed={type === value} className={type === value ? 'active' : ''} onClick={() => setType(value as 'all' | MediaType)} key={value}>{label}</button>)}</div><div className="recs-tabs recs-novelty" role="group" aria-label="Новизна подборки">{noveltyOptions.map(([value, label]) => <button type="button" key={value} aria-pressed={novelty === value} className={novelty === value ? 'active' : ''} disabled={noveltyBusy} onClick={() => void changeNovelty(value)}>{label}</button>)}</div><div className="recommendations-toolbar-actions">{lastQuery && <button type="button" onClick={() => void more()} disabled={Boolean(busy)}>Другие варианты</button>}<button type="button" onClick={() => void load(true)} disabled={Boolean(busy)}><Icon name="refresh" /> Обновить</button></div></div>
      {selectedCollection && <MovieRow title={selectedCollection.title} movies={selectedCollection.items.map(recommendationToMovie)} showActions={false} className="recommendations-featured-row" />}
      <section className="recommendation-grid" aria-labelledby="recommendations-heading"><div className="recommendations-section-heading"><div><p className="eyebrow">{lastQuery ? 'ПО ВАШЕМУ ЗАПРОСУ' : 'ПЕРСОНАЛЬНАЯ ПОДБОРКА'}</p><h2 id="recommendations-heading">{lastQuery ? 'AI-подборка' : 'Для вас'}</h2></div><span>{lastQuery ? 'Результаты и объяснения из каталога TMDB' : 'Истории, которые могут понравиться'}</span></div>
        {activeFilters.length > 0 && <div className="active-filters" aria-label="Условия запроса">{activeFilters.map(filter => <span key={filter}>{filter}</span>)}</div>}
        {filtered.length > 0 ? <div className="list-grid recommendations-results">{filtered.map(movie => {
          const key = `${movie.mediaType}:${movie.id}`;
          return <article className="recommendation-card-wrap" key={key}><MovieCard movie={movie} showActions={false} onOpen={trackOpen} /><div className="recommendation-card-detail"><p className="recommendation-reason">{movie.recommendationReason || 'Объяснение пока недоступно.'}</p>{movie.recommendationScore !== undefined && <button type="button" className="recommendation-score-toggle" aria-expanded={breakdownKey === key} onClick={() => setBreakdownKey(current => current === key ? '' : key)}>Совпадение {movie.recommendationScore}%</button>}{breakdownKey === key && <ul className="recommendation-breakdown">{componentLabels.filter(([id]) => movie.scoreComponents?.[id] !== undefined).map(([id, label]) => <li key={id}><span>{label}</span><strong>{movie.scoreComponents?.[id]}</strong></li>)}</ul>}<div className="recommendation-quality" role="group" aria-label={`Оценка рекомендации «${movie.title}»`}><button type="button" aria-pressed={qualityLabels[key] === 'relevant'} className={qualityLabels[key] === 'relevant' ? 'active' : ''} onClick={() => void labelQuality(movie, 'relevant')} disabled={feedbackPending === key}>Подходит</button><button type="button" aria-pressed={qualityLabels[key] === 'irrelevant'} className={qualityLabels[key] === 'irrelevant' ? 'active' : ''} onClick={() => void labelQuality(movie, 'irrelevant')} disabled={feedbackPending === key}>Не подходит</button></div><div className="feedback-actions" role="group" aria-label={`Действия с «${movie.title}»`}><button type="button" className={feedbackDone[key] === 'want_to_watch' ? 'active' : ''} onClick={() => react(movie, 'want_to_watch')} disabled={feedbackPending === key}>Хочу</button><button type="button" onClick={() => react(movie, 'watched')} disabled={feedbackPending === key}>Смотрел</button><button type="button" onClick={() => react(movie, 'not_interested')} disabled={feedbackPending === key}>Не интересно</button><button type="button" onClick={() => react(movie, 'hide')} disabled={feedbackPending === key}>Скрыть</button></div>{feedbackError[key] && <p className="recommendation-feedback-error" role="alert">{feedbackError[key]}</p>}</div></article>;
        })}</div> : !busy && !error && <div className="recommendations-empty"><Icon name="film" /><h3>{pendingCatalog ? 'Подборка ещё готовится' : recommendations.length > 0 ? 'В этом разделе пока нет результатов' : 'Подходящих тайтлов не найдено'}</h3><p>{pendingCatalog ? 'Попробуйте обновить подборку чуть позже.' : lastQuery ? 'Условия запроса сохранены. Попробуйте изменить фразу, жанр, год или тип контента.' : 'Опишите настроение или обновите персональную подборку.'}</p></div>}
      </section>
      {collections.length > 0 && <section className="recommendations-collections"><div className="recommendations-section-heading"><div><p className="eyebrow">ЕЩЁ БОЛЬШЕ ИДЕЙ</p><h2>Умные коллекции</h2></div></div><div className="smart-collections">{collections.map(collection => <button type="button" key={collection.key} onClick={() => { requestVersion.current += 1; setBusy(null); setError(null); setLastQuery(''); setActiveFilters([]); setRecommendations(collection.items.map(recommendationToMovie)); }}>{collection.title}<small>{collection.items.length} вариантов</small></button>)}</div></section>}
    </div>
    {overlay && <div className="recommendations-overlay" role="status" aria-live="polite"><span>{overlay}</span></div>}
    {franchise && <Modal title="Отметить остальные части?" className="feedback-dialog franchise-dialog" onClose={() => setFranchise(null)}><p className="muted">{franchise.name}: если смотрели что-то ещё из этой франшизы — отметим, чтобы не показывать в ленте. В подбор вкуса эти отметки не попадут.</p><ul className="franchise-parts">{franchise.parts.map(part => { const key = partKey(part); return <li key={key}><label><input type="checkbox" checked={franchise.selected.includes(key)} onChange={() => togglePart(key)} /><span>{part.title || 'Без названия'}{part.release_year ? ` · ${part.release_year}` : ''}</span></label></li>; })}</ul><div className="franchise-actions"><button type="button" className="primary-button" onClick={() => void confirmFranchise()}>Отметить выбранные</button><button type="button" className="secondary-button" onClick={() => { const movie = franchise.movie; setFranchise(null); void sendFeedback(movie, 'watched'); }}>Только этот фильм</button></div></Modal>}
    {reasonPicker && <Modal title="Почему не подходит?" className="feedback-dialog" onClose={() => setReasonPicker(null)}><p className="muted">Причину можно не выбирать.</p><div>{negativeReasons.map(([value, label]) => <button type="button" key={value} onClick={() => void sendFeedback(reasonPicker.movie, reasonPicker.action, value)} disabled={Boolean(feedbackPending)}>{label}</button>)}</div><button type="button" className="secondary-button" onClick={() => void sendFeedback(reasonPicker.movie, reasonPicker.action)} disabled={Boolean(feedbackPending)}>Пропустить</button>{feedbackError[`${reasonPicker.movie.mediaType}:${reasonPicker.movie.id}`] && <p role="alert">{feedbackError[`${reasonPicker.movie.mediaType}:${reasonPicker.movie.id}`]}</p>}</Modal>}
  </div>;
}
