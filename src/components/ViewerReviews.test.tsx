import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, api, type ViewerReviewPage } from '../services/api';
import { ViewerReviewsGate, mergeReviewPages, safeReviewUrl } from './ViewerReviews';

const review = (sourceId: string, content = `Отзыв ${sourceId}`) => ({ sourceId, author: '<img src=x onerror=alert(1)>', createdAt: '2024-01-02T00:00:00Z', rating: null, content, originalUrl: 'https://www.themoviedb.org/review/original', spoiler: null });
const page = (number: number, ids: string[], totalPages = 2): ViewerReviewPage => ({ source: 'tmdb', language: 'en-US', page: number, totalPages, totalResults: 4, reviews: ids.map(id => review(id)) });
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('viewer reviews', () => {
  it('never mounts the feed when disabled, and shows both media types when enabled', async () => {
    const status = vi.spyOn(api.tmdb, 'reviewsFeedStatus').mockResolvedValue({ enabled: false });
    const fetch = vi.spyOn(api.tmdb, 'reviews').mockResolvedValue(page(1, ['a'], 1));
    const view = render(<ViewerReviewsGate mediaType="movie" id={550} />);
    await waitFor(() => expect(status).toHaveBeenCalledOnce());
    expect(screen.queryByRole('region', { name: 'Отзывы зрителей' })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    view.unmount();
    status.mockResolvedValue({ enabled: true });
    render(<ViewerReviewsGate mediaType="tv" id={1399} />);
    expect(await screen.findByRole('region', { name: 'Отзывы зрителей' })).toBeVisible();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('tv', 1399, 1, undefined, expect.any(AbortSignal)));
    expect(screen.getByText('TMDB', { selector: '.viewer-review-card-meta span' })).toBeVisible();
    expect(screen.queryByText('Отзыв a')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать отзыв' }));
    expect(screen.getByText('Отзыв a')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Скрыть отзыв' }));
    expect(screen.queryByText('Отзыв a')).toBeNull();
    expect(screen.queryByText(/★ 0/)).toBeNull();
  });

  it('deduplicates across pages by source and ID, while allowing a fully duplicate page', async () => {
    vi.spyOn(api.tmdb, 'reviewsFeedStatus').mockResolvedValue({ enabled: true });
    const fetch = vi.spyOn(api.tmdb, 'reviews').mockImplementation(async (_type, _id, number) => number === 1 ? page(1, ['a', 'b'], 3) : number === 2 ? page(2, ['a', 'b'], 3) : page(3, ['b', 'c'], 3));
    render(<ViewerReviewsGate mediaType="movie" id={550} />);
    await screen.findByRole('button', { name: 'Загрузить ещё' });
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить ещё' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await screen.findByRole('button', { name: 'Загрузить ещё' });
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить ещё' }));
    await screen.findByText('Все отзывы загружены');
    expect(screen.getAllByRole('button', { name: 'Показать отзыв' })).toHaveLength(3);
    expect(fetch).toHaveBeenNthCalledWith(2, 'movie', 550, 2, 'en-US', expect.any(AbortSignal));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(mergeReviewPages({ 1: page(1, ['x']), 2: { ...page(2, ['x']), source: 'other' } })).toHaveLength(2);
  });

  it('blocks rapid repeated clicks and ignores delayed responses after a title change', async () => {
    vi.spyOn(api.tmdb, 'reviewsFeedStatus').mockResolvedValue({ enabled: true });
    const second = deferred<ViewerReviewPage>();
    const fetch = vi.spyOn(api.tmdb, 'reviews').mockImplementation((_type, id, number) => id === 1399 ? Promise.resolve(page(1, ['new'], 1)) : number === 1 ? Promise.resolve(page(1, ['old'], 2)) : second.promise);
    const view = render(<ViewerReviewsGate mediaType="movie" id={550} />);
    await screen.findByRole('button', { name: 'Загрузить ещё' });
    const more = screen.getByRole('button', { name: 'Загрузить ещё' });
    fireEvent.click(more); fireEvent.click(more); fireEvent.click(more);
    expect(fetch).toHaveBeenCalledTimes(2);
    view.rerender(<ViewerReviewsGate mediaType="tv" id={1399} />);
    expect(fetch.mock.calls[1]?.[4]?.aborted).toBe(true);
    await waitFor(() => expect(screen.getByText('Все отзывы загружены')).toBeVisible());
    await act(async () => second.resolve(page(2, ['stale'], 2)));
    expect(screen.getAllByRole('button', { name: 'Показать отзыв' })).toHaveLength(1);
    expect(screen.queryByText('stale')).toBeNull();
  });

  it('renders malicious content as text and rejects unsafe external URLs', async () => {
    vi.spyOn(api.tmdb, 'reviewsFeedStatus').mockResolvedValue({ enabled: true });
    vi.spyOn(api.tmdb, 'reviews').mockResolvedValue({ ...page(1, ['a'], 1), reviews: [{ ...review('a', '<script>alert(1)</script>'), originalUrl: 'https://www.themoviedb.org.evil.test/review/a', spoiler: true }] });
    render(<ViewerReviewsGate mediaType="movie" id={550} />);
    const button = await screen.findByRole('button', { name: 'Показать отзыв' });
    expect(screen.getByText(/Содержит спойлеры/)).toBeVisible();
    fireEvent.click(button);
    expect(screen.getByText('<script>alert(1)</script>')).toBeVisible();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.queryByRole('link', { name: /Оригинал/ })).toBeNull();
    expect(safeReviewUrl('https://www.themoviedb.org/review/a')).toContain('themoviedb.org');
  });

  it('shows empty, local error, retry and rate-limit states without hiding the section', async () => {
    vi.spyOn(api.tmdb, 'reviewsFeedStatus').mockResolvedValue({ enabled: true });
    const fetch = vi.spyOn(api.tmdb, 'reviews').mockRejectedValueOnce(new ApiRequestError('Сбой', 502, null)).mockResolvedValueOnce(page(1, [], 1));
    const view = render(<ViewerReviewsGate mediaType="movie" id={550} />);
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText('Отзывов пока нет.');
    view.unmount();
    fetch.mockRejectedValueOnce(new ApiRequestError('Лимит', 429, null, undefined, 1)).mockResolvedValueOnce(page(1, ['ok'], 1));
    render(<ViewerReviewsGate mediaType="movie" id={551} />);
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Повторить' })).toBeEnabled(), { timeout: 2200 });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByRole('button', { name: 'Показать отзыв' });
  });

  it('hides the entire section if the flag turns off between status and page fetch', async () => {
    vi.spyOn(api.tmdb, 'reviewsFeedStatus').mockResolvedValue({ enabled: true });
    const fetch = vi.spyOn(api.tmdb, 'reviews').mockRejectedValue(new ApiRequestError('Не найдено', 404, null));
    render(<ViewerReviewsGate mediaType="movie" id={550} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Отзывы зрителей' })).toBeNull());
  });
});
