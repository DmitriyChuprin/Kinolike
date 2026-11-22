import { useEffect, useRef, useState, type RefObject } from 'react';
import type Artplayer from 'artplayer';

type IosFullscreenVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
};

/** Shared keyboard and focus contract for the two Artplayer dialogs. */
export function usePlayerDialog(onClose: () => void | Promise<void>, player: RefObject<Artplayer | null>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<'episodes' | 'settings' | null>(null);
  const [visible, setVisible] = useState(true);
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
    let timer: number;
    const activity = () => { setVisible(true); window.clearTimeout(timer); if (!menu) timer = window.setTimeout(() => setVisible(false), 3500); };
    activity();
    const dialog = dialogRef.current;
    dialog?.addEventListener('pointermove', activity);
    dialog?.addEventListener('pointerdown', activity);
    dialog?.addEventListener('focusin', activity);
    return () => { window.clearTimeout(timer); dialog?.removeEventListener('pointermove', activity); dialog?.removeEventListener('pointerdown', activity); dialog?.removeEventListener('focusin', activity); };
  }, [menu]);

  return { dialogRef, menu, setMenu, visible, fullscreen: fullscreenNative || fullscreenFallback || iosFullscreen || iosVideoFullscreen, fullscreenFallback, iosFullscreen, iosRotated, toggleFullscreen };
}
