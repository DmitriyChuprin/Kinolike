export function createArtplayerFullscreenControl(onToggle: () => void, onCreate: (button: HTMLButtonElement) => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'player-art-fullscreen';
  button.setAttribute('aria-label', 'Полный экран');
  button.title = 'Полный экран';
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/></svg>';
  onCreate(button);
  return {
    name: 'kinolike-fullscreen',
    position: 'right' as const,
    index: 100,
    html: button,
    click: onToggle,
  };
}

export function updateArtplayerFullscreenControl(button: HTMLButtonElement | null, fullscreen: boolean) {
  if (!button) return;
  const label = fullscreen ? 'Выйти из полноэкранного режима' : 'Полный экран';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.setAttribute('aria-pressed', String(fullscreen));
}
