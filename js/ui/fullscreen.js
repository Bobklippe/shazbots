// "Always fullscreen": browsers only allow fullscreen after a user gesture, so we request it
// on every gesture while not in fullscreen. No fullscreen button.
export function installAutoFullscreen() {
  const request = () => {
    const el = document.documentElement;
    if (document.fullscreenElement || !el.requestFullscreen) return;
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => screen.orientation?.lock?.('landscape').catch(() => {}))
      .catch(() => {});
  };
  // Touch: activation happens on pointerup/touchend; mouse: on pointerdown.
  window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') request(); }, { capture: true });
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') request(); }, { capture: true });
  window.addEventListener('keydown', (e) => { if (e.key !== 'Escape') request(); }, { capture: true });
}
