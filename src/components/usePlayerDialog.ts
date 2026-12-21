import { useEffect, useRef, useState, type RefObject } from 'react';
import type Artplayer from 'artplayer';

type IosFullscreenVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
};

/** Shared keyboard and focus contract for the two Artplayer dialogs. */
export function usePlayerDialog(onClose: () => void | Promise<void>, player: RefObject<Artplayer | null>, blocked = false) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<'episodes' | 'settings' | null>(null);
  const [visible, setVisible] = useState(true);
  const [playing, setPlaying] = useState(false);
  const keyboardNavigationRef = useRef(false);
  const [fullscreenFallback, setFullscreenFallback] = useState(false);
  const [fullscreenNative, setFullscreenNative] = useState(false);
  const [iosVideoFullscreen, setIosVideoFullscreen] = useState(false);
  const [iosFullscreen, setIosFullscreen] = useState(false);
  const [iosRotated, setIosRotated] = useState(false);
  const iosFullscreenRef = useRef(false);
  const iosVideoFullscreenRef = useRef(false);
  iosFullscreenRef.current = iosFullscreen;
  iosVideoFullscreenRef.current = iosVideoFullscreen;
  const fallbackRef = useRef(false);
  fallbackRef.current = fullscreenFallback;
  const menuRef = useRef(menu);
  const lastMenuRef = useRef<typeof menu>(null);
  const closeRef = useRef(onClose);
  menuRef.current = menu;
  closeRef.current = onClose;
  // Итоговая видимость контролов: используется и для класса controls-hidden,
  // и для «первое касание только показывает плашку».
  const controlsVisible = visible || !playing || Boolean(menu) || blocked;
  const visibleRef = useRef(controlsVisible);
  visibleRef.current = controlsVisible;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>('.jellyfin-player-close')?.focus();
    const keydown = (event: KeyboardEvent) => {
      setVisible(true);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (menuRef.current) { setMenu(null); return; }
        if (document.fullscreenElement) { void document.exitFullscreen(); return; }
        if (iosVideoFullscreenRef.current) {
          (player.current?.video as IosFullscreenVideo | undefined)?.webkitExitFullscreen?.();
          setIosVideoFullscreen(false);
          return;
        }
        if (iosFullscreenRef.current) { setIosFullscreen(false); return; }
        if (fallbackRef.current) { setFullscreenFallback(false); return; }
        if (player.current?.fullscreenWeb) { player.current.fullscreenWeb = false; return; }
        void closeRef.current();
      }
      if (event.key !== 'Tab' || !dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(element => element.getClientRects().length > 0);
      if (!controls.length) return;
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); }
      else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); }
    };
    document.addEventListener('keydown', keydown, true);
    return () => {
      document.removeEventListener('keydown', keydown, true);
      requestAnimationFrame(() => {
        const fallback = document.querySelector<HTMLElement>('.jellyfin-watch');
        const target = previousFocus?.isConnected && previousFocus !== document.body ? previousFocus : fallback;
        target?.focus();
      });
    };
  }, [player]);

  useEffect(() => {
    const sync = () => setFullscreenNative(document.fullscreenElement === dialogRef.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useEffect(() => {
    const onNativeExit = () => setIosVideoFullscreen(false);
    document.addEventListener('webkitendfullscreen', onNativeExit, true);
    return () => document.removeEventListener('webkitendfullscreen', onNativeExit, true);
  }, []);

  useEffect(() => {
    if (!iosFullscreen) return;
    const dialog = dialogRef.current;
    const viewport = window.visualViewport;
    const update = () => {
      if (!dialog) return;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      dialog.style.setProperty('--player-viewport-width', `${width}px`);
      dialog.style.setProperty('--player-viewport-height', `${height}px`);
      dialog.style.setProperty('--player-viewport-left', `${viewport?.offsetLeft ?? 0}px`);
      dialog.style.setProperty('--player-viewport-top', `${viewport?.offsetTop ?? 0}px`);
      setIosRotated(width < height);
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      for (const property of ['--player-viewport-width', '--player-viewport-height', '--player-viewport-left', '--player-viewport-top']) dialog?.style.removeProperty(property);
    };
  }, [iosFullscreen]);

  const toggleFullscreen = async () => {
    if (document.fullscreenElement === dialogRef.current) { await document.exitFullscreen(); return; }
    if (iosVideoFullscreen) {
      (player.current?.video as IosFullscreenVideo | undefined)?.webkitExitFullscreen?.();
      setIosVideoFullscreen(false);
      return;
    }
    if (iosFullscreen) { setIosFullscreen(false); return; }
    if (fullscreenFallback) { setFullscreenFallback(false); return; }
    const dialog = dialogRef.current;
    if (!dialog) return;
    // iPhone Safari cannot fullscreen the dialog. Native video fullscreen
    // hides browser chrome and rotates correctly; CSS rotation cannot do that.
    if (/iPhone|iPod/i.test(navigator.userAgent) && navigator.maxTouchPoints > 0) {
      const video = player.current?.video as IosFullscreenVideo | undefined;
      if (video?.webkitEnterFullscreen) {
        try {
          video.webkitEnterFullscreen();
          setIosVideoFullscreen(true);
          return;
        } catch (reason) {
          console.warn('[Player fullscreen] iOS native fullscreen unavailable', reason instanceof Error ? reason.name : 'unknown');
        }
      }
      // Keep the page controls usable on browsers without native video fullscreen.
      setVisible(true);
      setIosFullscreen(true);
      return;
    }
    try {
      if (!dialog.requestFullscreen) throw new Error('Fullscreen API unavailable');
      await dialog.requestFullscreen();
    } catch { setFullscreenFallback(true); }
  };

  useEffect(() => {
    if (menu) lastMenuRef.current = menu;
    const frame = requestAnimationFrame(() => {
      if (menu) dialogRef.current?.querySelector<HTMLElement>('.player-menu-close')?.focus();
      else if (lastMenuRef.current) dialogRef.current?.querySelector<HTMLElement>(`[data-player-menu="${lastMenuRef.current}"]`)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [menu]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const finePointer = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? false;
    // На телефоне контролы тоже прячутся: раньше автоскрытие было только для
    // мыши, и на тач-экране плашка «JELLYFIN / название / ×» висела весь сеанс.
    const mayHide = playing && !menu && !blocked;
    const hideDelay = finePointer ? 3000 : 4500;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!mayHide) return;
      timer = window.setTimeout(() => {
        // A keyboard user must never lose a focused control while tabbing.
        if (keyboardNavigationRef.current && dialog?.contains(document.activeElement)) return;
        setVisible(false);
      }, hideDelay);
    };
    const activity = () => { setVisible(true); schedule(); };
    const pointerActivity = () => { keyboardNavigationRef.current = false; activity(); };
    let suppressInputUntil = 0;
    // Первое касание по скрытым контролам только показывает их: без этого тап
    // уходил в плеер и ставил видео на паузу. Клик приходит следом за
    // pointerdown, поэтому гасим ввод коротким окном.
    const revealOnly = (event: Event) => {
      const now = Date.now();
      if (visibleRef.current && now > suppressInputUntil) return;
      if (!visibleRef.current) {
        suppressInputUntil = now + 600;
        pointerActivity();
      }
      event.stopPropagation();
      event.preventDefault();
    };
    const keyActivity = (event: KeyboardEvent) => {
      if (event.key === 'Tab') keyboardNavigationRef.current = true;
      activity();
    };
    const focusActivity = () => { setVisible(true); schedule(); };
    const videoState = (event: Event) => {
      if (!(event.target instanceof HTMLVideoElement)) return;
      if (event.type === 'playing') setPlaying(true);
      else if (['pause', 'ended', 'waiting', 'stalled', 'error'].includes(event.type)) setPlaying(false);
    };
    activity();
    dialog?.addEventListener('pointermove', pointerActivity);
    dialog?.addEventListener('pointerdown', revealOnly, true);
    dialog?.addEventListener('click', revealOnly, true);
    dialog?.addEventListener('pointerdown', pointerActivity);
    dialog?.addEventListener('focusin', focusActivity);
    for (const event of ['playing', 'pause', 'ended', 'waiting', 'stalled', 'error']) dialog?.addEventListener(event, videoState, true);
    document.addEventListener('keydown', keyActivity, true);
    return () => {
      window.clearTimeout(timer);
      dialog?.removeEventListener('pointermove', pointerActivity);
      dialog?.removeEventListener('pointerdown', revealOnly, true);
      dialog?.removeEventListener('click', revealOnly, true);
      dialog?.removeEventListener('pointerdown', pointerActivity);
      dialog?.removeEventListener('focusin', focusActivity);
      for (const event of ['playing', 'pause', 'ended', 'waiting', 'stalled', 'error']) dialog?.removeEventListener(event, videoState, true);
      document.removeEventListener('keydown', keyActivity, true);
    };
  }, [menu, blocked, playing]);

  return { dialogRef, menu, setMenu, visible: controlsVisible, fullscreen: fullscreenNative || fullscreenFallback || iosFullscreen || iosVideoFullscreen, fullscreenFallback, iosFullscreen, iosRotated, toggleFullscreen };
}
