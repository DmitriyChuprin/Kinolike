import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef, useState } from 'react';
import type Artplayer from 'artplayer';
import { usePlayerDialog } from './usePlayerDialog';

function DialogFixture() {
  const player = useRef<Artplayer | null>(null);
  const [blocked, setBlocked] = useState(false);
  const { dialogRef, menu, setMenu, visible } = usePlayerDialog(() => {}, player, blocked);
  return <div ref={dialogRef} data-testid="player" data-visible={visible}>
    <button className="jellyfin-player-close">Закрыть</button>
    <video data-testid="video" />
    <button onClick={() => setMenu(menu ? null : 'settings')}>Настройки</button>
    <button onClick={() => setBlocked(value => !value)}>Ошибка</button>
  </div>;
}

describe('player controls idle state', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('hides after exactly three idle seconds and returns on mouse or keyboard activity', () => {
    render(<DialogFixture />);
    const dialog = screen.getByTestId('player');
    const video = screen.getByTestId('video');
    fireEvent.playing(video);
    act(() => vi.advanceTimersByTime(2999));
    expect(dialog.dataset.visible).toBe('true');
    act(() => vi.advanceTimersByTime(1));
    expect(dialog.dataset.visible).toBe('false');
    fireEvent.pointerMove(dialog);
    expect(dialog.dataset.visible).toBe('true');
    act(() => vi.advanceTimersByTime(3000));
    expect(dialog.dataset.visible).toBe('false');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(dialog.dataset.visible).toBe('true');
  });

  it('keeps controls visible while paused, buffering, blocked or in a menu', () => {
    render(<DialogFixture />);
    const dialog = screen.getByTestId('player');
    const video = screen.getByTestId('video');
    fireEvent.playing(video);
    fireEvent.pause(video);
    act(() => vi.advanceTimersByTime(4000));
    expect(dialog.dataset.visible).toBe('true');
    fireEvent.playing(video);
    fireEvent.waiting(video);
    act(() => vi.advanceTimersByTime(4000));
    expect(dialog.dataset.visible).toBe('true');
    fireEvent.click(screen.getByText('Ошибка'));
    fireEvent.playing(video);
    act(() => vi.advanceTimersByTime(4000));
    expect(dialog.dataset.visible).toBe('true');
    fireEvent.click(screen.getByText('Ошибка'));
    fireEvent.click(screen.getByText('Настройки'));
    act(() => vi.advanceTimersByTime(4000));
    expect(dialog.dataset.visible).toBe('true');
  });
});
