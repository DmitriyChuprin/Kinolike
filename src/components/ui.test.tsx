import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Movie } from '../types';
import { MovieCard } from './ui';

const movie: Movie = { id: 41, mediaType: 'movie', title: 'Премьера', year: 2026,
  rating: 7, genres: [], poster: '' };

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('MovieCard list state', () => {
  it('follows changed movie.status and an explicit owner state', () => {
    const view = render(<MemoryRouter><MovieCard movie={movie} onAdd={() => undefined} /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'Добавить' })).toBeEnabled();
    view.rerender(<MemoryRouter><MovieCard movie={{ ...movie, status: 'want_to_watch' }} onAdd={() => undefined} /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'В списке' })).toBeDisabled();
    view.rerender(<MemoryRouter><MovieCard movie={movie} onAdd={() => undefined} /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'Добавить' })).toBeEnabled();
    view.rerender(<MemoryRouter><MovieCard movie={movie} isAdded onAdd={() => undefined} /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'В списке' })).toBeDisabled();
    view.rerender(<MemoryRouter><MovieCard movie={movie} isAdded={false} onAdd={() => undefined} /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'Добавить' })).toBeEnabled();
  });

  it('retains local success for catalog cards and rolls back a failed add', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const add = vi.fn().mockRejectedValueOnce(new Error('Save failed')).mockResolvedValueOnce(undefined);
    render(<MemoryRouter><MovieCard movie={movie} onAdd={add} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Save failed'));
    expect(screen.getByRole('button', { name: 'Добавить' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'В списке' })).toBeDisabled());
    expect(add).toHaveBeenCalledTimes(2);
  });
});
