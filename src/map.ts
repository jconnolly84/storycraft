// The story map: a board of passage cards joined by arrows (one arrow for each choice).
// Drag a card to move it, drag its round handle onto another card to join them, drag the
// background to look around and use the mouse wheel to zoom.

import type { Store } from './store';
import type { Passage } from './model';
import { getMedia } from './assets';

export const CARD_W = 210;
const GRID = 20;

type Cb = {
  onConnect: (from: string, to: string | null, at: { x: number; y: number }) => void;
  onEdit: (id: string) => void;
  onNewAt: (at: { x: number; y: number }) => void;
  onMenu: (id: string | null, at: { x: number; y: number }, client: { x: number; y: number }) => void;
  onDrop: (e: DragEvent, id: string | null, at: { x: number; y: number }) => void;
  onZoom: (pct: number) => void;
};

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const NS = 'http://www.w3.org/2000/svg';

export class StoryMap {
  world: HTMLDivElement;
  svg: SVGSVGElement;
  tx = 40; ty = 40; z = 1;
  private sizes = new Map<string, { w: number; h: number }>();
  private drag: { ids: string[]; dx: number; dy: number } | null = null;
  private wire: SVGPathElement | null = null;
  private band: HTMLDivElement | null = null;
  highlight = new Set<string>(); // passages picked out (search, check)

  constructor(public el: HTMLElement, private st: Store, private cb: Cb) {
    el.innerHTML = '';
    this.world = document.createElement('div');
    this.world.className = 'world';
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.classList.add('wires');
    this.svg.innerHTML = `<defs>
      <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#6b6459"/></marker>
      <marker id="arr-lock" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#c98a12"/></marker>
      <marker id="arr-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#1f8a5b"/></marker>
    </defs><g class="links"></g>`;
    this.world.append(this.svg);
    el.append(this.world);
    this.events();
    this.apply();
  }

  // ---- drawing --------------------------------------------------------------------------------
  render() {
    const s = this.st.s;
    const keep = new Set(s.passages.map(p => p.id));
    this.world.querySelectorAll<HTMLElement>('.card').forEach(c => { if (!keep.has(c.dataset.id!)) c.remove(); });
    const targets = new Set<string>();
    s.passages.forEach(p => p.choices.forEach(c => c.to && targets.add(c.to)));
    for (const p of s.passages) {
      let c = this.world.querySelector<HTMLElement>(`.card[data-id="${p.id}"]`);
      if (!c) { c = document.createElement('div'); c.className = 'card'; c.dataset.id = p.id; this.world.append(c); }
      const html = this.cardHtml(p, targets.has(p.id));
      if (c.dataset.html !== html) { c.innerHTML = html; c.dataset.html = html; }
      c.style.left = `${p.x}px`; c.style.top = `${p.y}px`;
      c.style.setProperty('--tag', p.colour || 'transparent');
      c.classList.toggle('sel', this.st.sel.has(p.id));
      c.classList.toggle('start', p.id === s.start);
      c.classList.toggle('hl', this.highlight.has(p.id));
    }
    this.measure();
    this.links();
  }

  private cardHtml(p: Passage, reached: boolean) {
    const s = this.st.s;
    const m = getMedia(p.media);
    let thumb = '';
    if (m?.kind === 'image') thumb = `<div class="thumb"><img src="${m.url}" alt="" draggable="false"></div>`;
    else if (m?.kind === 'video') thumb = `<div class="thumb"><video src="${m.url}#t=0.5" muted preload="metadata"></video><span class="vid">▶ video</span></div>`;
    const words = p.text.replace(/\*+/g, '').trim();
    const gives = p.gives.map(id => s.items.find(i => i.id === id)).filter(Boolean);
    const badge: string[] = [];
    if (p.id === s.start) badge.push('<span class="b start" title="The story starts here">▶ Start</span>');
    for (const it of gives) {
      const pic = getMedia(it!.pic);
      badge.push(`<span class="b item" title="Found here: ${esc(it!.name)}">${pic ? `<img src="${pic.url}" alt="">` : '★'} ${esc(it!.name)}</span>`);
    }
    if (p.sound) badge.push('<span class="b" title="Plays a sound">🔊</span>');
    if (!p.choices.length) badge.push('<span class="b end" title="No choices: the story ends here">🏁 End</span>');
    if (p.id !== s.start && !reached) badge.push('<span class="b warn" title="No choice leads here yet">Nothing leads here</span>');
    return `${thumb}<div class="body"><div class="t">${esc(p.title || 'Untitled')}</div>${words ? `<div class="x">${esc(words.slice(0, 90))}${words.length > 90 ? '…' : ''}</div>` : '<div class="x empty">No words yet</div>'}${badge.length ? `<div class="badges">${badge.join('')}</div>` : ''}</div><button type="button" class="handle" title="Drag onto another passage to add a choice that goes there (or onto empty space to make a new passage)" aria-label="Add a choice from ${esc(p.title)}">+</button>`;
  }

  private measure() {
    this.world.querySelectorAll<HTMLElement>('.card').forEach(c => this.sizes.set(c.dataset.id!, { w: c.offsetWidth || CARD_W, h: c.offsetHeight || 90 }));
  }

  private pos(p: Passage) {
    const d = this.drag && this.drag.ids.includes(p.id) ? this.drag : null;
    const sz = this.sizes.get(p.id) || { w: CARD_W, h: 90 };
    return { x: p.x + (d ? d.dx : 0), y: p.y + (d ? d.dy : 0), w: sz.w, h: sz.h };
  }

  links() {
    const g = this.svg.querySelector('g.links')!;
    const s = this.st.s;
    const byId = new Map(s.passages.map(p => [p.id, p]));
    let out = '';
    for (const p of s.passages) {
      const a = this.pos(p);
      const pairs = new Map<string, number>();
      p.choices.forEach(c => {
        const selected = this.st.sel.has(p.id);
        const lock = !!c.needs;
        const cls = `${lock ? 'lock' : ''} ${selected ? 'sel' : ''}`;
        const marker = selected ? 'arr-sel' : lock ? 'arr-lock' : 'arr';
        const q = c.to ? byId.get(c.to) : undefined;
        if (!q) {
          const x = a.x + a.w, y = a.y + a.h / 2;
          out += `<path class="broken" d="M${x} ${y} h46"/><text class="q" x="${x + 52}" y="${y + 5}">?</text>`;
          return;
        }
        const n = pairs.get(q.id) || 0; pairs.set(q.id, n + 1);
        const b = this.pos(q);
        let d: string, mx: number, my: number;
        if (q.id === p.id) {
          const x = a.x + a.w, y = a.y + 18 + n * 12;
          d = `M${x} ${y} C${x + 60} ${y - 40} ${x + 60} ${y + 50} ${x + 2} ${y + 26}`;
          mx = x + 46; my = y + 8;
        } else {
          const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
          const s1 = edge(a, bc), s2 = edge(b, ac);
          const dx = s2.x - s1.x, dy = s2.y - s1.y, len = Math.hypot(dx, dy) || 1;
          const bend = 18 + n * 22;
          const cx = (s1.x + s2.x) / 2 - (dy / len) * bend, cy = (s1.y + s2.y) / 2 + (dx / len) * bend;
          d = `M${s1.x} ${s1.y} Q${cx} ${cy} ${s2.x} ${s2.y}`;
          mx = (s1.x + 2 * cx + s2.x) / 4; my = (s1.y + 2 * cy + s2.y) / 4;
        }
        out += `<path class="${cls}" d="${d}" marker-end="url(#${marker})"/>`;
        if (lock) {
          const it = s.items.find(i => i.id === c.needs);
          out += `<g class="lockmark" transform="translate(${mx} ${my})"><title>Needs ${esc(it?.name || 'an item')}${c.uses ? ' (uses it up)' : ''}</title><circle r="11"/><text y="4.5">🔒</text></g>`;
        }
      });
    }
    g.innerHTML = out;
  }

  private apply() {
    this.world.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.z})`;
    this.el.style.backgroundPosition = `${this.tx}px ${this.ty}px`;
    this.el.style.backgroundSize = `${GRID * 2 * this.z}px ${GRID * 2 * this.z}px`;
    this.cb.onZoom(Math.round(this.z * 100));
  }

  worldAt(cx: number, cy: number) {
    const r = this.el.getBoundingClientRect();
    return { x: (cx - r.left - this.tx) / this.z, y: (cy - r.top - this.ty) / this.z };
  }

  zoomAt(f: number, cx?: number, cy?: number) {
    const r = this.el.getBoundingClientRect();
    cx ??= r.left + r.width / 2; cy ??= r.top + r.height / 2;
    const w = this.worldAt(cx, cy);
    this.z = Math.min(2, Math.max(0.2, this.z * f));
    this.tx = cx - r.left - w.x * this.z; this.ty = cy - r.top - w.y * this.z;
    this.apply();
  }

  fit() {
    const ps = this.st.s.passages;
    if (!ps.length) return;
    this.measure();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of ps) { const a = this.pos(p); x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h); }
    const r = this.el.getBoundingClientRect();
    const pad = 50;
    this.z = Math.min(1.2, Math.max(0.2, Math.min((r.width - pad * 2) / (x1 - x0 + 80), (r.height - pad * 2) / (y1 - y0))));
    this.tx = (r.width - (x1 - x0 + 60) * this.z) / 2 - x0 * this.z;
    this.ty = (r.height - (y1 - y0) * this.z) / 2 - y0 * this.z;
    this.apply();
  }

  centerOn(id: string) {
    const p = this.st.passage(id);
    if (!p) return;
    const a = this.pos(p);
    const r = this.el.getBoundingClientRect();
    if (this.z < 0.6) this.z = 0.8;
    this.tx = r.width / 2 - (a.x + a.w / 2) * this.z; this.ty = r.height / 2 - (a.y + a.h / 2) * this.z;
    this.apply();
  }

  // Where a new passage can go without sitting on top of another one.
  freeSpot(near?: { x: number; y: number }) {
    const ps = this.st.s.passages;
    let { x, y } = near || this.worldAt(this.el.getBoundingClientRect().left + this.el.clientWidth / 2 - 100, this.el.getBoundingClientRect().top + this.el.clientHeight / 2 - 50);
    x = Math.round(x / GRID) * GRID; y = Math.round(y / GRID) * GRID;
    for (let i = 0; i < 60; i++) {
      if (!ps.some(p => Math.abs(p.x - x) < CARD_W + 10 && Math.abs(p.y - y) < 120)) break;
      y += 140;
      if (i % 4 === 3) { y -= 560; x += CARD_W + 50; }
    }
    return { x, y };
  }

  // ---- pointer, wheel and drop events ------------------------------------------------------
  private events() {
    const el = this.el;
    el.addEventListener('wheel', e => {
      e.preventDefault();
      // Mouse wheel zooms; a touchpad's two-finger scroll (which also moves sideways) looks around.
      const touchpad = e.deltaMode === 0 && e.deltaX !== 0 && Math.abs(e.deltaY) < 50;
      if (touchpad && !e.ctrlKey) { this.tx -= e.deltaX; this.ty -= e.deltaY; this.apply(); return; }
      const dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      this.zoomAt(Math.exp(-Math.max(-300, Math.min(300, dy)) * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
    }, { passive: false });

    el.addEventListener('pointerdown', e => {
      if (e.button === 2) return;
      const t = e.target as HTMLElement;
      const card = t.closest<HTMLElement>('.card');
      const start = { x: e.clientX, y: e.clientY };
      let moved = false;
      el.setPointerCapture(e.pointerId);

      if (card && t.closest('.handle')) {
        // Drag a new choice from this card.
        const from = card.dataset.id!;
        const p = this.st.passage(from)!;
        const a = this.pos(p);
        this.wire = document.createElementNS(NS, 'path');
        this.wire.setAttribute('class', 'wire');
        this.wire.setAttribute('marker-end', 'url(#arr-sel)');
        this.svg.append(this.wire);
        const move = (ev: PointerEvent) => {
          const w = this.worldAt(ev.clientX, ev.clientY);
          const x = a.x + a.w, y = a.y + a.h / 2;
          this.wire!.setAttribute('d', `M${x} ${y} C${x + 60} ${y} ${w.x - 60} ${w.y} ${w.x} ${w.y}`);
          this.world.querySelectorAll('.card.target').forEach(c => c.classList.remove('target'));
          (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement)?.closest('.card')?.classList.add('target');
        };
        const up = (ev: PointerEvent) => {
          el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
          this.wire?.remove(); this.wire = null;
          this.world.querySelectorAll('.card.target').forEach(c => c.classList.remove('target'));
          if (ev.type === 'pointercancel') return;
          if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) { this.cb.onConnect(from, '', this.worldAt(ev.clientX, ev.clientY)); return; }
          const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement)?.closest<HTMLElement>('.card');
          this.cb.onConnect(from, over ? over.dataset.id! : null, this.worldAt(ev.clientX, ev.clientY));
        };
        el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        return;
      }

      if (card) {
        const id = card.dataset.id!;
        if (e.shiftKey || e.ctrlKey || e.metaKey) this.st.select(id, true);
        else if (!this.st.sel.has(id)) this.st.select(id);
        const ids = [...this.st.sel];
        const move = (ev: PointerEvent) => {
          const dx = (ev.clientX - start.x) / this.z, dy = (ev.clientY - start.y) / this.z;
          if (!moved && Math.hypot(dx, dy) * this.z < 4) return;
          moved = true;
          this.drag = { ids, dx, dy };
          for (const pid of ids) {
            const c = this.world.querySelector<HTMLElement>(`.card[data-id="${pid}"]`);
            const p = this.st.passage(pid);
            if (c && p) { c.style.left = `${p.x + dx}px`; c.style.top = `${p.y + dy}px`; c.classList.add('moving'); }
          }
          this.links();
        };
        const up = () => {
          el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
          const d = this.drag;
          this.drag = null;
          this.world.querySelectorAll('.card.moving').forEach(c => c.classList.remove('moving'));
          if (moved && d) {
            this.st.edit(s => {
              for (const p of s.passages) if (d.ids.includes(p.id)) { p.x = Math.round((p.x + d.dx) / GRID) * GRID; p.y = Math.round((p.y + d.dy) / GRID) * GRID; }
            }, 'map', '', false);
          } else if (!moved && !(e.shiftKey || e.ctrlKey || e.metaKey) && this.st.sel.size > 1) {
            this.st.select(id);
          }
        };
        el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        return;
      }

      // Background: drag to look around, or Shift+drag to select a group of passages.
      const t0 = { tx: this.tx, ty: this.ty };
      const bandMode = e.shiftKey;
      const w0 = this.worldAt(e.clientX, e.clientY);
      const move = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
        moved = true;
        if (bandMode) {
          if (!this.band) { this.band = document.createElement('div'); this.band.className = 'band'; this.world.append(this.band); }
          const w1 = this.worldAt(ev.clientX, ev.clientY);
          Object.assign(this.band.style, { left: `${Math.min(w0.x, w1.x)}px`, top: `${Math.min(w0.y, w1.y)}px`, width: `${Math.abs(w1.x - w0.x)}px`, height: `${Math.abs(w1.y - w0.y)}px` });
        } else {
          this.tx = t0.tx + ev.clientX - start.x; this.ty = t0.ty + ev.clientY - start.y; this.apply();
          el.classList.add('panning');
        }
      };
      const up = (ev: PointerEvent) => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
        el.classList.remove('panning');
        if (this.band) {
          const w1 = this.worldAt(ev.clientX, ev.clientY);
          const x0 = Math.min(w0.x, w1.x), x1 = Math.max(w0.x, w1.x), y0 = Math.min(w0.y, w1.y), y1 = Math.max(w0.y, w1.y);
          const ids = this.st.s.passages.filter(p => { const a = this.pos(p); return a.x < x1 && a.x + a.w > x0 && a.y < y1 && a.y + a.h > y0; }).map(p => p.id);
          this.band.remove(); this.band = null;
          this.st.select(ids, true);
        } else if (!moved) this.st.select([]);
      };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });

    el.addEventListener('dblclick', e => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
      if ((e.target as HTMLElement).closest('.handle')) return;
      if (card) this.cb.onEdit(card.dataset.id!);
      else this.cb.onNewAt(this.worldAt(e.clientX, e.clientY));
    });

    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
      if (card && !this.st.sel.has(card.dataset.id!)) this.st.select(card.dataset.id!);
      this.cb.onMenu(card ? card.dataset.id! : null, this.worldAt(e.clientX, e.clientY), { x: e.clientX, y: e.clientY });
    });

    el.addEventListener('dragover', e => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      this.world.querySelectorAll('.card.target').forEach(c => c.classList.remove('target'));
      (e.target as HTMLElement).closest('.card')?.classList.add('target');
    });
    el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget as Node)) this.world.querySelectorAll('.card.target').forEach(c => c.classList.remove('target')); });
    el.addEventListener('drop', e => {
      e.preventDefault();
      this.world.querySelectorAll('.card.target').forEach(c => c.classList.remove('target'));
      const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
      this.cb.onDrop(e, card ? card.dataset.id! : null, this.worldAt(e.clientX, e.clientY));
    });

    new ResizeObserver(() => this.apply()).observe(el);
  }
}

// The point where the line from a card's middle towards `to` leaves the card.
function edge(a: { x: number; y: number; w: number; h: number }, to: { x: number; y: number }) {
  const cx = a.x + a.w / 2, cy = a.y + a.h / 2;
  const dx = to.x - cx, dy = to.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = Math.abs(dx) > 0 ? (a.w / 2 + 6) / Math.abs(dx) : Infinity;
  const sy = Math.abs(dy) > 0 ? (a.h / 2 + 6) / Math.abs(dy) : Infinity;
  const k = Math.min(sx, sy);
  return { x: cx + dx * k, y: cy + dy * k };
}
