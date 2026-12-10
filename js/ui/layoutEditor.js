import { LAYOUT_ELEMENTS, defaultLayout, applyLayout, DEFAULT_OPACITY } from './touchLayout.js';

const $ = (id) => document.getElementById(id);

// In-game editor for the touch layout: drag elements to move them, size slider to scale the
// selected one, one transparency slider for all. Every change is saved immediately.
export class LayoutEditor {
  constructor({ settings, save, onClose }) {
    this.settings = settings;
    this.save = save;
    this.onClose = onClose;
    this.selected = null;
    this.drag = null;

    for (const id of Object.keys(LAYOUT_ELEMENTS)) {
      const el = document.querySelector(`[data-layout="${id}"]`);
      // Capture phase so the game's own touch handlers never see editor drags
      el.addEventListener('pointerdown', (e) => this.onDown(e, id, el), { capture: true });
      el.addEventListener('pointermove', (e) => this.onMove(e), { capture: true });
      el.addEventListener('pointerup', (e) => this.onUp(e), { capture: true });
      el.addEventListener('pointercancel', (e) => this.onUp(e), { capture: true });
    }
    $('touch-layer').addEventListener('pointerdown', () => { if (this.isOpen) this.select(null); });

    $('editor-done').addEventListener('click', () => this.close());
    $('editor-reset').addEventListener('click', () => {
      settings.touchLayout = defaultLayout();
      settings.touchOpacity = DEFAULT_OPACITY;
      this.commit();
      this.select(this.selected);
    });
    $('editor-size').addEventListener('input', (e) => {
      if (!this.selected) return;
      settings.touchLayout[this.selected].s = Number(e.target.value);
      this.commit();
    });
    $('editor-opacity').addEventListener('input', (e) => {
      settings.touchOpacity = Number(e.target.value);
      this.commit();
    });
  }

  get isOpen() {
    return document.body.classList.contains('editing');
  }

  open() {
    document.body.classList.add('editing');
    $('layout-editor').classList.remove('hidden');
    $('editor-opacity').value = this.settings.touchOpacity;
    this.select(null);
    applyLayout(this.settings.touchLayout, this.settings.touchOpacity);
  }

  close() {
    this.select(null);
    document.body.classList.remove('editing');
    $('layout-editor').classList.add('hidden');
    this.save();
    this.onClose();
  }

  select(id) {
    this.selected = id;
    for (const el of document.querySelectorAll('[data-layout]')) el.classList.toggle('selected', el.dataset.layout === id);
    $('editor-title').textContent = id ? LAYOUT_ELEMENTS[id].label : 'Element auswählen';
    $('editor-size-row').classList.toggle('disabled', !id);
    $('editor-size').disabled = !id;
    if (id) $('editor-size').value = this.settings.touchLayout[id].s;
  }

  commit() {
    applyLayout(this.settings.touchLayout, this.settings.touchOpacity);
    this.save();
  }

  onDown(e, id, el) {
    if (!this.isOpen) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    this.select(id);
    const entry = this.settings.touchLayout[id];
    this.drag = { id, pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, x0: entry.x, y0: entry.y };
  }

  onMove(e) {
    const d = this.drag;
    if (!this.isOpen || !d || d.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const entry = this.settings.touchLayout[d.id];
    entry.x = Math.min(1, Math.max(0, d.x0 + (e.clientX - d.sx) / window.innerWidth));
    entry.y = Math.min(1, Math.max(0, d.y0 + (e.clientY - d.sy) / window.innerHeight));
    applyLayout(this.settings.touchLayout, this.settings.touchOpacity);
  }

  onUp(e) {
    const d = this.drag;
    if (!this.isOpen || !d || d.pointerId !== e.pointerId) return;
    e.stopImmediatePropagation();
    this.drag = null;
    // Store the position the element actually ended up at (it is kept on screen)
    const el = document.querySelector(`[data-layout="${d.id}"]`);
    const r = el.getBoundingClientRect();
    const entry = this.settings.touchLayout[d.id];
    entry.x = (r.left + r.width / 2) / window.innerWidth;
    entry.y = (r.top + r.height / 2) / window.innerHeight;
    this.save();
  }
}
