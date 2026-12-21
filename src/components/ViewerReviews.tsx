import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, api, type ReviewSummary, type ViewerReview, type ViewerReviewPage } from '../services/api';
import type { MediaType } from '../types';

export function mergeReviewPages(pages: Record<number, ViewerReviewPage>): ViewerReview[] {
  const seen = new Set<string>();
  return Object.values(pages).sort((a, b) => a.page - b.page).flatMap(page => page.reviews.filter(review => {
    const key = JSON.stringify([page.source, review.sourceId]);
    if (!review.sourceId || seen.has(key)) return false;
    seen.add(key);
    return true;
  }));
}

export function safeReviewUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['www.themoviedb.org', 'themoviedb.org'].includes(url.hostname)
      && !url.username && !url.password && !url.port && /^\/review\/[^/]+\/?$/.test(url.pathname)
      ? url.toString() : null;
  } catch { return null; }
}

// «На основе 1 отзыва» / «На основе 8 отзывов» — родительный падеж числительных.
function reviewCountLabel(count: number) {
  return `${count} ${count % 10 === 1 && count % 100 !== 11 ? 'отзыва' : 'отзывов'}`;
}

// Сводка приходит обычным текстом: короткие заголовки вроде «Сильные стороны»
// стоят отдельной строкой, абзацы разделены пустой строкой.
function SummaryBody({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).map(block => block.trim()).filter(Boolean);
  return <div className="review-summary-body">{blocks.map((block, index) => {
    const lines = block.split('\n').map(line => line.trim()).filter(Boolean);
    const [first, ...rest] = lines;
    const isHeading = rest.length > 0 && first.length <= 40 && !/[.!?…:]$/.test(first);
    return <div className="review-summary-block" key={`${index}-${first.slice(0, 24)}`}>
      {isHeading ? <><strong>{first}</strong><p>{rest.join(' ')}</p></> : <p>{lines.join(' ')}</p>}
    </div>;
  })}</div>;
}

// Блок сводки живёт отдельно от ленты отзывов: права на публикацию отзывов
// (REVIEWS_FEED_ENABLED) к внутренней AI-сводке отношения не имеют.
export function ReviewSummarySection({ mediaType, id }: { mediaType: MediaType; id: number }) {
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setSummary(null);
    void api.tmdb.reviewSummary(mediaType, id, controller.signal)
      .then(result => { if (!controller.signal.aborted) setSummary(result); })
      .catch(() => { if (!controller.signal.aborted) setSummary({ summary: null, sourceCount: 0 }); });
    return () => controller.abort();
  }, [mediaType, id]);
  if (!summary) return <p className="review-summary-loading" role="status">Собираем сводку отзывов…</p>;
  if (!summary.summary) return null;
  return <aside className="review-summary" aria-label="Сводка отзывов">
    <div className="review-summary-head"><span className="title-section-kicker">СВОДКА ОТЗЫВОВ</span><h3>Что говорят зрители</h3></div>
    <SummaryBody text={summary.summary} />
    <p className="review-summary-credit">{summary.sourceCount > 0 ? `На основе ${reviewCountLabel(summary.sourceCount)}` : 'На основе отзывов зрителей'} · сводка сгенерирована ИИ</p>
  </aside>;
}

function ReviewCard({ review }: { review: ViewerReview }) {
  const [expanded, setExpanded] = useState(false);
  const original = safeReviewUrl(review.originalUrl);
  const date = review.createdAt && !Number.isNaN(Date.parse(review.createdAt))
    ? new Date(review.createdAt).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) : null;
  return <article className="viewer-review-card">
    <header className="viewer-review-card-head"><div><strong>{review.author}</strong><div className="viewer-review-card-meta">{date && <time dateTime={review.createdAt || undefined}>{date}</time>}<span>TMDB</span></div></div>{review.rating !== null && <span className="viewer-review-card-rating" aria-label={`Оценка ${review.rating} из 10`}>★ {review.rating}/10</span>}</header>
    <p className="viewer-review-spoiler">{review.spoiler === true ? 'Содержит спойлеры' : 'Возможны спойлеры'} · текст скрыт</p>
    {expanded && <p className="viewer-review-content">{review.content}</p>}
    <div className="viewer-review-card-actions"><button type="button" className="secondary-button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Скрыть отзыв' : 'Показать отзыв'}</button>{original && <a href={original} target="_blank" rel="noopener noreferrer">Оригинал на TMDB ↗</a>}</div>
  </article>;
}

function ReviewsFeed({ mediaType, id, onDisabled }: { mediaType: MediaType; id: number; onDisabled: () => void }) {
  const [pages, setPages] = useState<Record<number, ViewerReviewPage>>({});
  const [lastPage, setLastPage] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loadingPage, setLoadingPage] = useState<number | null>(null);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [retryUntil, setRetryUntil] = useState(0);
  const [clock, setClock] = useState(Date.now());
  const languageRef = useRef<string | undefined>(undefined);
  const loadedRef = useRef(new Set<number>());
  const pendingRef = useRef<number | null>(null);
  const generationRef = useRef(0);
  const controllersRef = useRef(new Set<AbortController>());

  const loadPage = useCallback(async (page: number) => {
    if (pendingRef.current !== null || loadedRef.current.has(page)) return;
    pendingRef.current = page;
    setLoadingPage(page);
    setFailedPage(null);
    setError('');
    const controller = new AbortController();
    controllersRef.current.add(controller);
    const generation = generationRef.current;
    try {
      const result = await api.tmdb.reviews(mediaType, id, page, languageRef.current, controller.signal);
      if (controller.signal.aborted || generation !== generationRef.current) return;
      if (!Array.isArray(result.reviews) || !Number.isInteger(result.totalPages) || result.page !== page || !result.language) throw new Error('Сервис вернул некорректную страницу отзывов');
      languageRef.current = result.language;
      loadedRef.current.add(page);
      setPages(previous => ({ ...previous, [page]: result }));
      setLastPage(page);
      setTotalPages(result.totalPages);
      setRetryUntil(0);
    } catch (reason) {
      if (controller.signal.aborted || generation !== generationRef.current) return;
      if (reason instanceof ApiRequestError && reason.status === 404) { onDisabled(); return; }
      setFailedPage(page);
      if (reason instanceof ApiRequestError && reason.status === 429) {
        const delay = reason.retryAfter ?? 5;
        setRetryUntil(Date.now() + delay * 1000);
        setError('TMDB ограничил запросы отзывов. Повторите после паузы.');
      } else setError(reason instanceof Error ? reason.message : 'Не удалось загрузить отзывы');
    } finally {
      controllersRef.current.delete(controller);
      if (generation === generationRef.current) { pendingRef.current = null; setLoadingPage(null); }
    }
  }, [mediaType, id, onDisabled]);

  useEffect(() => {
    generationRef.current += 1;
    loadedRef.current.clear();
    languageRef.current = undefined;
    pendingRef.current = null;
    setPages({}); setLastPage(0); setTotalPages(0); setFailedPage(null); setRetryUntil(0);
    void loadPage(1);
    return () => {
      generationRef.current += 1;
      controllersRef.current.forEach(controller => controller.abort());
      controllersRef.current.clear();
      pendingRef.current = null;
    };
  }, [loadPage]);

  useEffect(() => {
    if (!retryUntil) return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [retryUntil]);

  const reviews = useMemo(() => mergeReviewPages(pages), [pages]);
  const retrySeconds = retryUntil ? Math.max(0, Math.ceil((retryUntil - clock) / 1000)) : 0;
  return <section className="viewer-reviews" aria-label="Отзывы зрителей">
    <div className="title-section-heading"><div><span className="title-section-kicker">МНЕНИЯ ЗРИТЕЛЕЙ</span><h2>Отзывы зрителей</h2></div></div>
    {loadingPage === 1 && <div className="viewer-reviews-grid" role="status" aria-label="Загружаем отзывы">{[0, 1].map(index => <div className="viewer-review-skeleton" key={index}><span /><span /><span /></div>)}</div>}
    {reviews.length > 0 && <div className="viewer-reviews-grid">{reviews.map(review => <ReviewCard key={`${pages[1]?.source || 'tmdb'}:${review.sourceId}`} review={review} />)}</div>}
    {lastPage > 0 && reviews.length === 0 && loadingPage === null && !error && <p className="title-empty">Отзывов пока нет.</p>}
    {error && <div className="viewer-reviews-error" role="alert"><p>{error}{retrySeconds > 0 ? ` Повторить через ${retrySeconds} с.` : ''}</p><button className="secondary-button" type="button" disabled={retrySeconds > 0 || loadingPage !== null} onClick={() => void loadPage(failedPage || 1)}>Повторить</button></div>}
    {!error && loadingPage !== 1 && lastPage > 0 && lastPage < totalPages && <button className="secondary-button viewer-reviews-more" type="button" disabled={loadingPage !== null} onClick={() => void loadPage(lastPage + 1)}>{loadingPage !== null ? 'Загружаем…' : 'Загрузить ещё'}</button>}
    {!error && lastPage > 0 && lastPage >= totalPages && reviews.length > 0 && <p className="viewer-reviews-end">Все отзывы загружены</p>}
    <div className="viewer-reviews-credit"><a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer" aria-label="TMDB"><img src="/tmdb-logo.svg" width="72" height="52" alt="Логотип TMDB" loading="lazy" /></a><p>Источник: TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.<br /><small>Логотип: Travis Bell, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>.</small></p></div>
  </section>;
}

export function ViewerReviewsGate({ mediaType, id }: { mediaType: MediaType; id: number }) {
  const identity = `${mediaType}:${id}`;
  const [permission, setPermission] = useState<{ identity: string; enabled: boolean } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setPermission(null);
    void api.tmdb.reviewsFeedStatus(controller.signal).then(result => {
      if (!controller.signal.aborted) setPermission({ identity, enabled: result.enabled === true });
    }).catch(() => { if (!controller.signal.aborted) setPermission({ identity, enabled: false }); });
    return () => controller.abort();
  }, [identity]);
  const hide = useCallback(() => setPermission({ identity, enabled: false }), [identity]);
  if (permission?.identity !== identity || !permission.enabled) return null;
  return <ReviewsFeed key={identity} mediaType={mediaType} id={id} onDisabled={hide} />;
}
