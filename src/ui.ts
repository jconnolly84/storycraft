// The interface around the story map: the top bar, the tabs on the left (passages, items, media,
// check, story settings), the passage editor on the right, the welcome window, Play, menus,
// Help, Recovery, keyboard shortcuts and the safety net that keeps work safe if something fails.

import { type Story, type Passage, type Choice, type Item, THEMES, CARD_COLOURS, newPassage, newChoice, newStory, uid, usedMedia } from './model';
import type { Store, Source } from './store';
import { setErrorReporter } from './store';
import { StoryMap, CARD_W } from './map';
import { getMedia, allMedia, importMedia, onMediaChanged, sizeText, ITEM_ART, itemArt, removeMedia, kindOf, clearMedia, type Media } from './assets';
import { checkStory, type Issue } from './check';
import * as io from './fileio';

type Attrs = Record<string, any>;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: any[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), safe(v));
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

// Every button and box goes through this: an error shows a message instead of breaking the page.
let lastErr = 0;
export function showError(e: unknown) {
  console.error(e);
  const msg = (e as any)?.message || String(e);
  if (Date.now() - lastErr < 1500) return;
  lastErr = Date.now();
  toast(`Something went wrong: ${msg}. Your story is safe: a copy is kept in this browser.`, 'error');
}
export function safe<T extends (...a: any[]) => any>(fn: T): T {
  return (function (this: any, ...a: any[]) {
    try {
      const r = fn.apply(this, a);
      if (r && typeof r.then === 'function') r.catch(showError);
      return r;
    } catch (e) { showError(e); }
  }) as T;
}

export function toast(msg: string, kind: 'info' | 'error' = 'info', ms = 5000) {
  const t = h('div', { class: `toast ${kind === 'error' ? 'error' : ''}`, role: kind === 'error' ? 'alert' : 'status' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? ms * 1.6 : ms);
}

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS: Record<string, string> = {
  passages: ic('<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="13" width="8" height="7" rx="1.5"/><path d="M11 7.5h3a3 3 0 013 3V13"/>'),
  items: ic('<circle cx="8" cy="12" r="4"/><path d="M12 12h9M18 12v3M15.5 12v2"/>'),
  media: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'),
  check: ic('<path d="M4 12.5l5 5L20 6.5"/>'),
  story: ic('<path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z"/><path d="M4 20.5A2.5 2.5 0 016.5 18H20v3H6.5"/>'),
};
const TABS: { id: string; name: string }[] = [
  { id: 'passages', name: 'Passages' }, { id: 'items', name: 'Items' }, { id: 'media', name: 'Media' }, { id: 'check', name: 'Check' }, { id: 'story', name: 'Story' },
];

const when = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return (today ? 'today at ' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + ' at ') + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};

type Clip = { passages: Passage[]; items: Item[] };

export class UI {
  map!: StoryMap;
  tab = 'passages';
  private clip: Clip | null = null;
  private recTimer = 0;
  private filter = '';
  // No recovery copy is written until a story has been chosen in the welcome window, so the
  // blank story shown behind it can never replace the copy a pupil wants to carry on with.
  private armed = false;

  constructor(public st: Store) {}

  get s(): Story { return this.st.s; }

  start() {
    const st = this.st;
    setErrorReporter(showError);
    this.map = new StoryMap($('#map'), st, {
      onConnect: (from, to, at) => this.connect(from, to, at),
      onEdit: id => { st.select(id); setTimeout(() => ($('#p-title') as HTMLInputElement)?.select(), 0); },
      onNewAt: at => this.addPassage({ x: at.x - CARD_W / 2, y: at.y - 30 }),
      onMenu: (id, at, client) => this.mapMenu(id, at, client),
      onDrop: (e, id, at) => this.dropOnMap(e, id, at),
      onZoom: pct => { $('#zoom-label').textContent = `${pct}%`; },
    });
    st.on((src, structural) => {
      io.markChanged();
      this.map.render();
      this.undoState();
      if (!(src === 'props' && !structural)) this.props();
      if (!(src === 'side' && !structural)) this.side();
      ($('#title') as HTMLInputElement).value !== this.s.title && document.activeElement !== $('#title') && (($('#title') as HTMLInputElement).value = this.s.title);
      clearTimeout(this.recTimer);
      if (this.armed) this.recTimer = window.setTimeout(() => this.saveRecovery(), 1500);
    });
    st.onSel(() => { this.map.render(); this.props(); if (this.tab === 'passages') this.side(); });
    onMediaChanged(() => { if (this.tab === 'media') this.side(); });
    const play = $('#play') as HTMLDialogElement;
    play.addEventListener('close', () => { (play.querySelector('iframe') as HTMLIFrameElement).srcdoc = '<!doctype html><title>-</title>'; });
    this.tabs();
    this.topbar();
    this.keys();
    this.helpText();
    this.recoveryText();
    $('#zoom').addEventListener('click', safe((e: Event) => {
      const z = (e.target as HTMLElement).closest('button')?.dataset.zoom;
      if (z === 'in') this.map.zoomAt(1.25); else if (z === 'out') this.map.zoomAt(0.8); else if (z === 'fit') this.map.fit();
    }));
    // Safety net: anything that goes wrong is reported, and the recovery copy is written straight away.
    window.addEventListener('error', e => { if (e.error || e.message) { showError(e.error || e.message); this.saveRecovery(); } });
    window.addEventListener('unhandledrejection', e => { showError(e.reason); this.saveRecovery(); });
    setInterval(() => { if (io.hasUnsaved() && io.unsavedMinutes() >= 10) toast('You have not saved for a while. Click "Save story" to keep a copy in your files.', 'info', 9000); }, 10 * 60000);
    window.addEventListener('beforeunload', e => { if (io.hasUnsaved()) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.saveRecovery(); });
    (navigator.storage as any)?.persist?.().catch?.(() => {});
  }

  // Called after a story is loaded (new, opened, recovered).
  loaded(fit = true, arm = true) {
    if (arm) this.armed = true;
    ($('#title') as HTMLInputElement).value = this.s.title;
    this.map.render();
    if (fit) requestAnimationFrame(() => this.map.fit());
    this.props(); this.side(); this.undoState();
  }

  async saveRecovery() {
    clearTimeout(this.recTimer);
    if (!this.armed) return;
    try {
      await io.writeRecovery(this.s);
      this.saved(`Kept in this browser ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`);
    } catch (e: any) {
      this.saved('Not kept in this browser', true);
      if (/quota/i.test(String(e?.name || e?.message))) toast('This browser is out of space for the recovery copy. Click "Save story" to keep your work safe.', 'error');
    }
  }
  private saved(t: string, bad = false) { const el = $('#kept'); el.textContent = (bad ? '⚠ ' : '✓ ') + t; el.classList.toggle('bad', bad); }

  undoState() {
    ($('#btn-undo') as HTMLButtonElement).disabled = !this.st.canUndo();
    ($('#btn-redo') as HTMLButtonElement).disabled = !this.st.canRedo();
  }

  status(t: string) { $('#status').textContent = t; }

  async run(fn: () => Promise<any>, done?: string) {
    try { await fn(); if (done) toast(done); } catch (e: any) { toast(`That did not work: ${e?.message || e}`, 'error'); } finally { this.status(''); }
  }

  // ---- top bar -------------------------------------------------------------------------------
  topbar() {
    const title = $('#title') as HTMLInputElement;
    title.addEventListener('input', safe(() => this.st.edit(s => { s.title = title.value.slice(0, 80) || 'My story'; }, 'other', 'title', false)));
    $('#btn-new').onclick = safe(() => this.welcome(true));
    $('#btn-save').onclick = safe(() => this.save());
    $('#btn-play').onclick = safe(() => this.play());
    $('#exports').addEventListener('click', safe((e: Event) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      ($('#exports') as HTMLDetailsElement).open = false;
      const k = b.dataset.export;
      if (k === 'zip') this.run(() => io.exportPlayable(this.s, t => this.status(t)), 'Your playable story (.zip) is in your Downloads. Unzip it and open index.html to play.');
      else if (k === 'html') {
        const mb = io.mediaBytes(this.s) / 1048576;
        if (mb > 40 && !confirm(`Your pictures, videos and sounds add up to ${Math.round(mb)} MB, so one HTML file will be very big and slow to open. The playable story (.zip) is better for big stories. Make one HTML file anyway?`)) return;
        this.run(() => io.exportSingle(this.s), 'Your story is in your Downloads as one HTML file. Double-click it to play.');
      } else if (k === 'twee') this.run(async () => io.exportTwee(this.s), 'Exported a Twine .twee file. In Twine: Library > Import. Pictures, videos and sounds are not included.');
    }));
    $('#btn-undo').onclick = safe(() => this.st.undo());
    $('#btn-redo').onclick = safe(() => this.st.redo());
    $('#btn-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));
    document.addEventListener('fullscreenchange', () => { $('#btn-full').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
    const menus = [...document.querySelectorAll<HTMLDetailsElement>('details.menu')];
    menus.forEach(m => m.addEventListener('toggle', () => { if (m.open) menus.forEach(o => o !== m && (o.open = false)); if (m.id === 'recovery' && m.open) this.recoveryText(); }));
    document.addEventListener('pointerdown', e => menus.forEach(m => { if (m.open && !m.contains(e.target as Node)) m.open = false; }));
  }

  async save() {
    this.status('Saving…');
    try {
      await io.saveStory(this.s);
      toast('Your story file (.storycraft) is in your Downloads. Keep it safe, and open it again with "New / open".');
    } catch (e: any) { toast(`Saving did not work: ${e?.message || e}`, 'error'); } finally { this.status(''); }
  }

  // ---- left side: tabs -------------------------------------------------------------------------
  tabs() {
    const nav = $('#tabs');
    nav.innerHTML = '';
    for (const t of TABS) {
      nav.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(t.id === this.tab), 'data-tab': t.id, html: `${ICONS[t.id]}<span>${t.name}</span>`, onclick: () => { const app = $('#app'); app.classList.toggle('drawer-open', !(this.tab === t.id && app.classList.contains('drawer-open'))); this.tab = t.id; this.tabs(); this.side(); } }));
    }
  }

  side() {
    const d = $('#drawer');
    const keep = d.scrollTop;
    const focus = document.activeElement && d.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.keep : undefined;
    d.innerHTML = '';
    if (this.tab === 'passages') this.sidePassages(d);
    else if (this.tab === 'items') this.sideItems(d);
    else if (this.tab === 'media') this.sideMedia(d);
    else if (this.tab === 'check') this.sideCheck(d);
    else this.sideStory(d);
    d.scrollTop = keep;
    if (focus) { const f = d.querySelector<HTMLInputElement>(`[data-keep="${focus}"]`); if (f) { f.focus(); if (f.setSelectionRange && typeof f.value === 'string') f.setSelectionRange(f.value.length, f.value.length); } }
  }

  private sidePassages(d: HTMLElement) {
    const s = this.s;
    d.append(h('h2', {}, 'Passages'),
      h('p', {}, 'Each card on the map is a passage: one page of your story. Choices join them up.'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'primary', onclick: () => this.addPassage() }, '+ New passage'),
        h('button', { type: 'button', title: 'Lay the passages out in columns, from the start onwards', onclick: () => this.tidy() }, 'Tidy the map')),
      h('input', { type: 'search', placeholder: 'Find a passage…', value: this.filter, 'data-keep': 'find', 'aria-label': 'Find a passage', oninput: (e: Event) => { this.filter = (e.target as HTMLInputElement).value; this.side(); } }));
    const f = this.filter.trim().toLowerCase();
    const list = h('div', { class: 'plist', role: 'list' });
    const ps = [...s.passages].sort((a, b) => (a.id === s.start ? -1 : b.id === s.start ? 1 : a.title.localeCompare(b.title)));
    for (const p of ps) {
      if (f && !(p.title + ' ' + p.text).toLowerCase().includes(f)) continue;
      const m = getMedia(p.media);
      list.append(h('button', { type: 'button', role: 'listitem', class: `pitem ${this.st.sel.has(p.id) ? 'on' : ''}`, onclick: () => { this.st.select(p.id); this.map.centerOn(p.id); } },
        m?.kind === 'image' ? h('img', { src: m.url, alt: '' }) : h('span', { class: 'ph' }, m?.kind === 'video' ? '▶' : '¶'),
        h('span', {}, h('b', {}, p.title || 'Untitled'), h('small', {}, p.id === s.start ? 'Start · ' : '', `${p.choices.length} choice${p.choices.length === 1 ? '' : 's'}`))));
    }
    d.append(list);
    d.append(h('p', { class: 'tip' }, 'Tips: double-click the map to add a passage. Drag the round + on a card onto another card to add a choice. Shift+drag to select several.'));
  }

  private sideItems(d: HTMLElement) {
    const s = this.s;
    d.append(h('h2', {}, 'Items'),
      h('p', {}, 'Things players can collect, like keys, food or coins. Put an item in a passage ("Items found here"), then lock a choice until the player has it.'),
      h('button', { type: 'button', class: 'primary', onclick: () => this.itemDialog() }, '+ New item'));
    if (!s.items.length) d.append(h('p', { class: 'tip' }, 'No items yet.'));
    for (const it of s.items) {
      const pic = getMedia(it.pic);
      const where = s.passages.filter(p => p.gives.includes(it.id));
      const locks = s.passages.flatMap(p => p.choices.filter(c => c.needs === it.id).map(() => p));
      d.append(h('div', { class: 'icard' },
        h('button', { type: 'button', class: 'ipic', title: 'Change the picture', onclick: () => this.itemDialog(it.id) }, pic ? h('img', { src: pic.url, alt: '' }) : '★'),
        h('div', {},
          h('input', { type: 'text', value: it.name, maxlength: 60, 'aria-label': 'Item name', 'data-keep': `iname-${it.id}`, oninput: (e: Event) => this.st.edit(x => { const i = x.items.find(q => q.id === it.id); if (i) i.name = (e.target as HTMLInputElement).value || 'Item'; }, 'side', `iname-${it.id}`, false) }),
          h('textarea', { rows: 2, maxlength: 400, placeholder: 'What players read about it', 'aria-label': 'Item description', 'data-keep': `idesc-${it.id}`, oninput: (e: Event) => this.st.edit(x => { const i = x.items.find(q => q.id === it.id); if (i) i.desc = (e.target as HTMLTextAreaElement).value; }, 'side', `idesc-${it.id}`, false) }, it.desc),
          h('small', {}, where.length ? h('span', {}, 'Found in: ', ...where.map((p, i) => [i ? ', ' : '', h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); this.st.select(p.id); this.map.centerOn(p.id); } }, p.title)])) : h('span', { class: 'warn' }, 'Not found anywhere yet'),
            h('br'), locks.length ? `Unlocks ${locks.length} choice${locks.length === 1 ? '' : 's'}` : 'Doesn’t unlock anything yet'),
          h('button', { type: 'button', class: 'link danger', onclick: () => this.deleteItem(it.id) }, 'Delete item'))));
    }
  }

  private sideMedia(d: HTMLElement) {
    const s = this.s;
    const used = usedMedia(s);
    d.append(h('h2', {}, 'Media'),
      h('p', {}, 'Pictures, videos and sounds in your story. Drag one onto a passage on the map, or click it to use it on the selected passage.'),
      h('button', { type: 'button', class: 'primary', onclick: () => this.addMediaFiles() }, '+ Add pictures, videos or sounds'));
    const list = allMedia().filter(m => !/^Item: /.test(m.name) || used.has(m.id));
    if (!list.length) d.append(h('p', { class: 'tip' }, 'Nothing added yet. You can also drag files from your computer onto the map.'));
    const grid = h('div', { class: 'mgrid' });
    for (const m of list) {
      const n = s.passages.filter(p => p.media === m.id || p.sound === m.id).length + s.items.filter(i => i.pic === m.id).length;
      const el = h('div', { class: `mcard ${n ? '' : 'unused'}`, draggable: 'true', title: `${m.name} (${sizeText(m.size)})` },
        m.kind === 'image' ? h('img', { src: m.url, alt: '' }) : m.kind === 'video' ? h('video', { src: `${m.url}#t=0.5`, muted: true, preload: 'metadata' }) : h('span', { class: 'aud' }, '🔊'),
        h('span', { class: 'mn' }, m.name),
        h('span', { class: 'mu' }, n ? `Used ${n}×` : 'Not used', ' · ', sizeText(m.size)),
        h('span', { class: 'mb' },
          h('button', { type: 'button', onclick: () => this.useMedia(m) }, 'Use'),
          h('button', { type: 'button', class: 'danger', 'aria-label': `Remove ${m.name}`, title: 'Remove from the story', onclick: () => this.removeMediaAsk(m) }, '×')));
      el.addEventListener('dragstart', e => { e.dataTransfer!.setData('text/x-storycraft-media', m.id); e.dataTransfer!.effectAllowed = 'copy'; });
      grid.append(el);
    }
    d.append(grid);
  }

  private sideCheck(d: HTMLElement) {
    const issues = checkStory(this.s);
    const bad = issues.filter(i => i.level === 'error').length, warn = issues.filter(i => i.level === 'warn').length;
    d.append(h('h2', {}, 'Check my story'),
      h('p', {}, bad || warn ? `${bad} thing${bad === 1 ? '' : 's'} to fix and ${warn} to look at. Click one to go to it.` : 'All good! Every choice goes somewhere and every lock can be opened.'));
    const ol = h('ol', { class: 'issues' });
    for (const i of issues) {
      ol.append(h('li', { class: i.level },
        h('button', { type: 'button', onclick: () => this.goIssue(i) }, h('span', { class: 'lv', 'aria-hidden': 'true' }, i.level === 'error' ? '✖' : i.level === 'warn' ? '!' : 'i'), i.text)));
    }
    d.append(ol, h('button', { type: 'button', onclick: () => this.side() }, 'Check again'));
  }

  private goIssue(i: Issue) {
    if (i.passage) { this.st.select(i.passage); this.map.centerOn(i.passage); }
    else if (i.item) { this.tab = 'items'; this.tabs(); this.side(); }
  }

  private sideStory(d: HTMLElement) {
    const s = this.s;
    const set = (fn: (s: Story) => void, merge = '') => this.st.edit(fn, 'side', merge, !merge);
    d.append(h('h2', {}, 'Story settings'),
      h('label', { class: 'field' }, 'Story name', h('input', { type: 'text', value: s.title, maxlength: 80, 'data-keep': 'stitle', oninput: (e: Event) => set(x => { x.title = (e.target as HTMLInputElement).value || 'My story'; }, 'title') })),
      h('label', { class: 'field' }, 'Written by', h('input', { type: 'text', value: s.author, maxlength: 80, placeholder: 'Your name', 'data-keep': 'sauthor', oninput: (e: Event) => set(x => { x.author = (e.target as HTMLInputElement).value; }, 'author') })),
      h('label', { class: 'field' }, 'The story starts at', this.passageSelect(s.start, v => set(x => { x.start = v; }), false)),
      h('h3', {}, 'Look'),
      h('div', { class: 'themes' }, ...THEMES.map(t => h('button', { type: 'button', class: `theme ${s.theme === t.id ? 'on' : ''}`, style: `background:${t.bg};color:${t.fg}`, 'aria-pressed': String(s.theme === t.id), onclick: () => set(x => { x.theme = t.id; }) },
        h('b', { style: `color:${t.accent}` }, 'Aa'), t.name))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.showTitles, onchange: (e: Event) => set(x => { x.showTitles = (e.target as HTMLInputElement).checked; }) }), 'Show each passage’s title as a heading'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.remember, onchange: (e: Event) => set(x => { x.remember = (e.target as HTMLInputElement).checked; }) }), 'Players can carry on where they left off'),
      h('h3', {}, 'Writing tips'),
      h('p', { html: 'Leave an empty line between paragraphs. Put <b>**two stars**</b> around words for <b>bold</b> and <i>*one star*</i> for <i>italic</i>. Players press 1, 2, 3… to choose.' }));
  }

  // ---- right side: the passage editor --------------------------------------------------------
  props() {
    const box = $('#props');
    const keep = box.scrollTop;
    const focus = document.activeElement && box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.keep : undefined;
    box.innerHTML = '';
    const st = this.st;
    if (st.sel.size > 1) {
      box.append(h('h2', {}, `${st.sel.size} passages selected`),
        h('p', {}, 'Drag any of them to move them together.'),
        h('div', { class: 'col' },
          h('button', { type: 'button', onclick: () => this.copy() }, 'Copy (Ctrl+C)'),
          h('button', { type: 'button', onclick: () => this.duplicate() }, 'Duplicate (Ctrl+D)'),
          h('button', { type: 'button', class: 'danger', onclick: () => this.deleteSelected() }, 'Delete (Delete key)')));
      return;
    }
    const p = st.one;
    if (!p) {
      box.append(h('h2', {}, 'Nothing selected'),
        h('p', {}, 'Click a passage on the map to edit it. Double-click empty space to add one.'),
        h('div', { class: 'col' }, h('button', { type: 'button', class: 'primary', onclick: () => this.addPassage() }, '+ New passage'), h('button', { type: 'button', onclick: () => this.play() }, '▶ Play the story')));
      return;
    }
    const pid = p.id;
    const upd = (fn: (p: Passage) => void, merge = '', structural = !merge) => st.edit(s => { const q = s.passages.find(x => x.id === pid); if (q) fn(q); }, 'props', merge, structural);
    const s = this.s;

    // Title and words
    box.append(h('div', { class: 'phead' },
      h('input', { id: 'p-title', type: 'text', value: p.title, maxlength: 80, 'aria-label': 'Passage title', 'data-keep': 'title', oninput: (e: Event) => upd(q => { q.title = (e.target as HTMLInputElement).value; }, 'ptitle') }),
      p.id === s.start ? h('span', { class: 'startpill', title: 'The story starts here' }, '▶ Start') : h('button', { type: 'button', class: 'small', title: 'Make the story start here', onclick: () => st.edit(x => { x.start = pid; }, 'props') }, 'Start here')));
    const ta = h('textarea', { id: 'p-text', rows: 7, placeholder: 'What happens here? Leave an empty line between paragraphs.', 'aria-label': 'What happens', 'data-keep': 'text', oninput: (e: Event) => upd(q => { q.text = (e.target as HTMLTextAreaElement).value; }, 'ptext') }, p.text) as HTMLTextAreaElement;
    const wrap = (mark: string) => {
      const a = ta.selectionStart, b = ta.selectionEnd;
      if (a === b) { ta.focus(); return; }
      ta.setRangeText(mark + ta.value.slice(a, b) + mark, a, b, 'select');
      upd(q => { q.text = ta.value; }, 'ptext');
      ta.focus();
    };
    box.append(h('div', { class: 'fmt' }, h('button', { type: 'button', title: 'Bold (select words first)', onclick: () => wrap('**') }, h('b', {}, 'B')), h('button', { type: 'button', title: 'Italic (select words first)', onclick: () => wrap('*') }, h('i', {}, 'I')), h('span', { class: 'count' }, `${p.text.trim() ? p.text.trim().split(/\s+/).length : 0} words`)), ta);
    ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'i')) { e.preventDefault(); wrap(e.key === 'b' ? '**' : '*'); } });

    // Picture or video
    const m = getMedia(p.media);
    const mediaBox = h('section', { class: 'sec' }, h('h3', {}, 'Picture or video'));
    if (m) {
      mediaBox.append(h('div', { class: 'mprev' }, m.kind === 'video' ? h('video', { src: m.url, controls: true, preload: 'metadata' }) : h('img', { src: m.url, alt: '' })),
        h('div', { class: 'row' },
          h('button', { type: 'button', onclick: () => this.pickFor(pid, 'media') }, 'Change…'),
          h('button', { type: 'button', onclick: () => upd(q => { q.media = undefined; q.alt = undefined; }) }, 'Remove')),
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Where it goes' }, ...([['top', 'Above the words'], ['side', 'Beside'], ['full', m.kind === 'image' ? 'Behind (full screen)' : 'Big']] as const).map(([v, t]) =>
          h('button', { type: 'button', 'aria-pressed': String(p.layout === v), onclick: () => upd(q => { q.layout = v; }) }, t))));
      if (m.kind === 'image') mediaBox.append(h('label', { class: 'field' }, 'Describe the picture (for people who can’t see it)', h('input', { type: 'text', value: p.alt || '', maxlength: 300, placeholder: 'e.g. A dark corridor with one door open', 'data-keep': 'alt', oninput: (e: Event) => upd(q => { q.alt = (e.target as HTMLInputElement).value; }, 'palt') })));
      else mediaBox.append(
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!p.videoAuto, onchange: (e: Event) => upd(q => { q.videoAuto = (e.target as HTMLInputElement).checked; }) }), 'Starts playing by itself'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!p.videoLoop, onchange: (e: Event) => upd(q => { q.videoLoop = (e.target as HTMLInputElement).checked; }) }), 'Loops'),
        h('label', { class: 'field' }, 'What happens in the video (for people who can’t see it)', h('input', { type: 'text', value: p.alt || '', maxlength: 300, 'data-keep': 'alt', oninput: (e: Event) => upd(q => { q.alt = (e.target as HTMLInputElement).value; }, 'palt') })));
    } else {
      mediaBox.append(h('button', { type: 'button', class: 'drop', onclick: () => this.pickFor(pid, 'media') }, h('span', { html: ICONS.media }), 'Add a picture or video', h('small', {}, 'or drag one onto this card on the map')));
    }
    box.append(mediaBox);

    // Sound
    const snd = getMedia(p.sound);
    box.append(h('section', { class: 'sec' }, h('h3', {}, 'Sound'),
      snd ? h('div', {},
        h('audio', { src: snd.url, controls: true, preload: 'none', class: 'aprev' }),
        h('div', { class: 'row' },
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!p.soundLoop, onchange: (e: Event) => upd(q => { q.soundLoop = (e.target as HTMLInputElement).checked; }) }), 'Loop (music keeps going into passages with the same sound)'),
          h('button', { type: 'button', onclick: () => upd(q => { q.sound = undefined; }) }, 'Remove')))
        : h('button', { type: 'button', onclick: () => this.pickFor(pid, 'sound') }, '🔊 Add a sound or music')));

    // Items found here
    const found = h('section', { class: 'sec' }, h('h3', {}, 'Items found here'));
    const chips = h('div', { class: 'chips' });
    p.gives.forEach((iid, n) => {
      const it = st.item(iid);
      if (!it) return;
      const pic = getMedia(it.pic);
      chips.append(h('span', { class: 'chip' }, pic ? h('img', { src: pic.url, alt: '' }) : '★', it.name,
        h('button', { type: 'button', 'aria-label': `Take ${it.name} out of this passage`, title: 'Take it out of this passage', onclick: () => upd(q => { q.gives.splice(n, 1); }) }, '×')));
    });
    found.append(chips, h('div', { class: 'row' },
      this.itemSelect('', v => { if (v) upd(q => { q.gives.push(v); }); }, '+ Add an item here…'),
      h('button', { type: 'button', onclick: async () => { const id = await this.itemDialog(); if (id) upd(q => { q.gives.push(id); }); } }, 'New item')),
      h('p', { class: 'tip' }, 'Players pick these up the first time they get here.'));
    box.append(found);

    // Choices
    const ch = h('section', { class: 'sec' }, h('h3', {}, 'Choices'));
    if (!p.choices.length) ch.append(h('p', { class: 'tip' }, 'No choices, so this passage is an ending. Add a choice to carry the story on.'));
    p.choices.forEach((c, i) => ch.append(this.choiceRow(p, c, i, upd)));
    ch.append(h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', onclick: () => upd(q => { q.choices.push(newChoice()); }) }, '+ Add a choice'),
      h('button', { type: 'button', title: 'Add a choice and a new passage for it to go to', onclick: () => this.connect(pid, null, null) }, '+ Choice to a new passage')));
    box.append(ch);

    // Card colour and actions
    box.append(h('section', { class: 'sec' }, h('h3', {}, 'Card colour (only on the map)'),
      h('div', { class: 'swatches' }, ...CARD_COLOURS.map(col => h('button', { type: 'button', class: `sw ${(p.colour || '') === col ? 'on' : ''}`, style: col ? `background:${col}` : '', title: col ? 'Colour' : 'No colour', 'aria-label': col ? `Colour ${col}` : 'No colour', onclick: () => upd(q => { q.colour = col || undefined; }) }, col ? '' : '∅')))),
      h('div', { class: 'row actions' },
        h('button', { type: 'button', onclick: () => this.play(pid) }, '▶ Play from here'),
        h('button', { type: 'button', onclick: () => this.duplicate() }, 'Duplicate'),
        h('button', { type: 'button', class: 'danger', onclick: () => this.deleteSelected() }, 'Delete')));

    box.scrollTop = keep;
    if (focus) { const f = box.querySelector<HTMLInputElement>(`[data-keep="${focus}"]`); if (f) { f.focus(); } }
  }

  private choiceRow(p: Passage, c: Choice, i: number, upd: (fn: (p: Passage) => void, merge?: string, structural?: boolean) => void) {
    const cid = c.id;
    const edit = (fn: (c: Choice) => void, merge = '') => upd(q => { const x = q.choices.find(y => y.id === cid); if (x) fn(x); }, merge, !merge);
    const it = this.st.item(c.needs);
    const row = h('div', { class: `choice ${c.needs ? 'locked' : ''}` },
      h('div', { class: 'crow' },
        h('span', { class: 'cnum' }, String(i + 1)),
        h('input', { type: 'text', value: c.label, maxlength: 200, placeholder: 'What the button says', 'aria-label': `Choice ${i + 1} words`, 'data-keep': `cl-${cid}`, oninput: (e: Event) => edit(x => { x.label = (e.target as HTMLInputElement).value; }, `cl-${cid}`) }),
        h('button', { type: 'button', class: 'icon', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onclick: () => upd(q => { const [x] = q.choices.splice(i, 1); q.choices.splice(i - 1, 0, x); }) }, '↑'),
        h('button', { type: 'button', class: 'icon danger', title: 'Delete this choice', 'aria-label': 'Delete this choice', onclick: () => upd(q => { q.choices.splice(i, 1); }) }, '×')),
      h('label', { class: 'field inline' }, 'Goes to', this.passageSelect(c.to, v => {
        if (v === '__new') { this.connect(p.id, null, null, cid); return; }
        edit(x => { x.to = v; });
      }, true, p.id)),
      h('label', { class: 'field inline' }, '🔒 Locked until they have', this.itemSelect(c.needs || '', async v => {
        if (v === '__new') { const id = await this.itemDialog(); if (id) edit(x => { x.needs = id; }); return; }
        edit(x => { x.needs = v || undefined; if (!v) { x.uses = false; x.hideLocked = false; } });
      }, 'Not locked', true)));
    if (it) {
      row.append(h('div', { class: 'lockopts' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!c.uses, onchange: (e: Event) => edit(x => { x.uses = (e.target as HTMLInputElement).checked; }) }), `Uses up the ${it.name}`),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!c.hideLocked, onchange: (e: Event) => edit(x => { x.hideLocked = (e.target as HTMLInputElement).checked; }) }), 'Hide the choice until they have it'),
        c.hideLocked ? null : h('input', { type: 'text', value: c.lockedText || '', maxlength: 300, placeholder: `Message when locked, e.g. "The door won’t open."`, 'aria-label': 'Message when locked', 'data-keep': `lt-${cid}`, oninput: (e: Event) => edit(x => { x.lockedText = (e.target as HTMLInputElement).value; }, `lt-${cid}`) })));
    }
    row.append(h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: !!c.once, onchange: (e: Event) => edit(x => { x.once = (e.target as HTMLInputElement).checked; }) }), 'Only once (the choice goes after it’s picked)'));
    return row;
  }

  private passageSelect(value: string, on: (v: string) => void, allowNew: boolean, except?: string) {
    const sel = h('select', { onchange: (e: Event) => on((e.target as HTMLSelectElement).value) }) as HTMLSelectElement;
    sel.append(h('option', { value: '' }, '— Pick a passage —'));
    if (allowNew) sel.append(h('option', { value: '__new' }, '＋ A new passage'));
    for (const p of [...this.s.passages].sort((a, b) => a.title.localeCompare(b.title))) sel.append(h('option', { value: p.id }, (p.title || 'Untitled') + (p.id === except ? ' (this one)' : '')));
    sel.value = value && this.st.passage(value) ? value : '';
    if (!sel.value) sel.classList.add('empty');
    return sel;
  }

  private itemSelect(value: string, on: (v: string) => void, none: string, allowNew = true) {
    const sel = h('select', { onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (!value) (e.target as HTMLSelectElement).value = ''; on(v); } }) as HTMLSelectElement;
    sel.append(h('option', { value: '' }, none));
    for (const it of this.s.items) sel.append(h('option', { value: it.id }, it.name));
    if (allowNew) sel.append(h('option', { value: '__new' }, '＋ A new item…'));
    sel.value = value;
    return sel;
  }

  // ---- making things ---------------------------------------------------------------------------
  addPassage(at?: { x: number; y: number }, title = 'New passage') {
    const pos = this.map.freeSpot(at);
    const p = newPassage(pos.x, pos.y, title);
    this.st.edit(s => { s.passages.push(p); }, 'map');
    this.st.select(p.id);
    setTimeout(() => { const t = $('#p-title') as HTMLInputElement; t?.focus(); t?.select(); }, 0);
    return p.id;
  }

  // A choice from `from` to `to`; to = null makes a new passage (at `at`, or to the right).
  // With `choiceId` the existing choice is pointed at the new passage instead.
  connect(from: string, to: string | null, at: { x: number; y: number } | null, choiceId?: string) {
    const a = this.st.passage(from);
    if (!a) return;
    if (to === '') { this.st.select(from); toast('Drag the + onto another passage to add a choice that goes there.'); return; }
    let target = to;
    let made: Passage | null = null;
    if (!target) {
      const pos = this.map.freeSpot(at ? { x: at.x - 20, y: at.y - 30 } : { x: a.x + CARD_W + 80, y: a.y + a.choices.length * 60 });
      made = newPassage(pos.x, pos.y, 'New passage');
      target = made.id;
    }
    const tTitle = made ? '' : this.st.passage(target)?.title || '';
    this.st.edit(s => {
      if (made) s.passages.push(made);
      const p = s.passages.find(x => x.id === from)!;
      const existing = choiceId && p.choices.find(c => c.id === choiceId);
      if (existing) existing.to = target!;
      else p.choices.push(newChoice(target!, made ? '' : tTitle));
    }, 'map');
    if (made) {
      this.st.select(from);
      setTimeout(() => { const inputs = document.querySelectorAll<HTMLInputElement>('#props .choice input[type=text]'); inputs[inputs.length - 1]?.focus(); }, 0);
      toast('Added a choice and a new passage. Type the choice’s words, then click the new passage to write it.');
    } else {
      this.st.select(from);
      toast(`Added a choice to "${tTitle || 'Untitled'}". Change its words on the right.`);
    }
  }

  duplicate() {
    const ids = [...this.st.sel];
    if (!ids.length) return;
    const clip = this.clipOf(ids);
    this.paste(clip, 40, 40);
  }

  private clipOf(ids: string[]): Clip {
    const ps = this.s.passages.filter(p => ids.includes(p.id));
    const itemIds = new Set(ps.flatMap(p => [...p.gives, ...p.choices.map(c => c.needs || '')]).filter(Boolean));
    return JSON.parse(JSON.stringify({ passages: ps, items: this.s.items.filter(i => itemIds.has(i.id)) }));
  }

  copy() {
    const ids = [...this.st.sel];
    if (!ids.length) return;
    this.clip = this.clipOf(ids);
    toast(`Copied ${ids.length} passage${ids.length === 1 ? '' : 's'}. Press Ctrl+V to paste.`);
  }

  paste(clip = this.clip, dx = 0, dy = 0, at?: { x: number; y: number }) {
    if (!clip?.passages.length) return;
    const idMap = new Map<string, string>();
    clip.passages.forEach(p => idMap.set(p.id, uid('p')));
    const minX = Math.min(...clip.passages.map(p => p.x)), minY = Math.min(...clip.passages.map(p => p.y));
    const origin = at || (dx || dy ? null : this.map.freeSpot());
    const fresh = clip.passages.map(p => {
      const q: Passage = JSON.parse(JSON.stringify(p));
      q.id = idMap.get(p.id)!;
      q.x = origin ? origin.x + (p.x - minX) : p.x + dx;
      q.y = origin ? origin.y + (p.y - minY) : p.y + dy;
      q.title = clip === this.clip || dx ? `${p.title} (copy)`.slice(0, 80) : p.title;
      q.choices = q.choices.map(c => ({ ...c, id: uid('c'), to: idMap.get(c.to) || (this.st.passage(c.to) ? c.to : '') }));
      return q;
    });
    this.st.edit(s => {
      for (const it of clip.items) if (!s.items.some(i => i.id === it.id)) s.items.push({ ...it, pic: getMedia(it.pic) ? it.pic : undefined });
      for (const q of fresh) {
        if (q.media && !getMedia(q.media)) q.media = undefined;
        if (q.sound && !getMedia(q.sound)) q.sound = undefined;
        q.gives = q.gives.filter(g => s.items.some(i => i.id === g));
        s.passages.push(q);
      }
    }, 'map');
    this.st.select(fresh.map(p => p.id));
  }

  deleteSelected() {
    const ids = [...this.st.sel];
    if (!ids.length) return;
    if (ids.length === this.s.passages.length) { toast('A story needs at least one passage.', 'error'); return; }
    const titles = ids.map(id => this.st.passage(id)?.title).filter(Boolean);
    this.st.edit(s => {
      s.passages = s.passages.filter(p => !ids.includes(p.id));
      for (const p of s.passages) for (const c of p.choices) if (ids.includes(c.to)) c.to = '';
      if (!s.passages.some(p => p.id === s.start)) s.start = s.passages[0].id;
    }, 'map');
    this.st.select([]);
    toast(`Deleted ${titles.length === 1 ? `"${titles[0]}"` : `${titles.length} passages`}. Press Ctrl+Z to undo.`);
  }

  tidy() {
    const s = this.s;
    const depth = new Map<string, number>();
    const q = [s.start];
    depth.set(s.start, 0);
    while (q.length) {
      const id = q.shift()!;
      const p = this.st.passage(id);
      if (!p) continue;
      for (const c of p.choices) if (c.to && !depth.has(c.to)) { depth.set(c.to, depth.get(id)! + 1); q.push(c.to); }
    }
    const maxD = Math.max(0, ...depth.values());
    const cols = new Map<number, string[]>();
    for (const p of s.passages) {
      const d = depth.has(p.id) ? depth.get(p.id)! : maxD + 1;
      if (!cols.has(d)) cols.set(d, []);
      cols.get(d)!.push(p.id);
    }
    this.st.edit(x => {
      for (const [d, ids] of cols) ids.forEach((id, i) => { const p = x.passages.find(z => z.id === id)!; p.x = 60 + d * (CARD_W + 90); p.y = 60 + i * 200; });
    }, 'map');
    requestAnimationFrame(() => this.map.fit());
  }

  // ---- items -----------------------------------------------------------------------------------
  // Make or change an item. Returns the item's id (or null if cancelled).
  itemDialog(editId?: string): Promise<string | null> {
    return new Promise(resolve => {
      const old = editId ? this.st.item(editId) : undefined;
      let pic = old?.pic;
      let name = old?.name || '';
      let desc = old?.desc || '';
      const dlg = h('dialog', { class: 'dlg', 'aria-label': old ? `Change ${old.name}` : 'New item' }) as HTMLDialogElement;
      const prev = h('div', { class: 'ipreview' });
      const nameIn = h('input', { type: 'text', value: name, maxlength: 60, placeholder: 'e.g. Brass key', oninput: (e: Event) => { name = (e.target as HTMLInputElement).value; } }) as HTMLInputElement;
      const descIn = h('textarea', { rows: 2, maxlength: 400, placeholder: 'What players read when they look at it', oninput: (e: Event) => { desc = (e.target as HTMLTextAreaElement).value; } }, desc) as HTMLTextAreaElement;
      const showPic = () => { const m = getMedia(pic); prev.innerHTML = ''; prev.append(m ? h('img', { src: m.url, alt: '' }) : h('span', {}, 'No picture')); };
      showPic();
      const art = h('div', { class: 'artgrid' }, ...ITEM_ART.map(a => h('button', { type: 'button', title: a.name, 'aria-label': a.name, html: a.svg, onclick: async () => {
        const m = await itemArt(a.id);
        pic = m.id; showPic();
        if (!nameIn.value.trim()) { nameIn.value = name = a.name; }
        if (!descIn.value.trim()) { descIn.value = desc = a.desc; }
      } })));
      const finish = (ok: boolean) => {
        dlg.close(); dlg.remove();
        if (!ok) { resolve(null); return; }
        const nm = name.trim() || 'Item';
        if (old) {
          this.st.edit(s => { const i = s.items.find(x => x.id === old.id); if (i) { i.name = nm; i.desc = desc; i.pic = pic; } }, 'side');
          resolve(old.id);
        } else {
          const id = uid('i');
          this.st.edit(s => { s.items.push({ id, name: nm, desc, pic }); }, 'side');
          toast(`Made the item "${nm}". Add it to a passage under "Items found here", then lock a choice with it.`);
          resolve(id);
        }
      };
      dlg.append(h('h2', {}, old ? 'Change item' : 'New item'),
        h('div', { class: 'irow' }, prev, h('div', { class: 'col' },
          h('label', { class: 'field' }, 'Name', nameIn),
          h('label', { class: 'field' }, 'Description', descIn))),
        h('h3', {}, 'Pick a picture'), art,
        h('div', { class: 'row' },
          h('button', { type: 'button', onclick: async () => { const m = await this.pickMedia(['image']); if (m) { pic = m.id; showPic(); } } }, 'Use my own picture…'),
          pic ? h('button', { type: 'button', onclick: () => { pic = undefined; showPic(); } }, 'No picture') : null),
        h('div', { class: 'row end' },
          h('button', { type: 'button', onclick: () => finish(false) }, 'Cancel'),
          h('button', { type: 'button', class: 'primary', onclick: () => finish(true) }, old ? 'Done' : 'Make item')));
      dlg.addEventListener('cancel', e => { e.preventDefault(); finish(false); });
      document.body.append(dlg);
      dlg.showModal();
      nameIn.focus();
    });
  }

  deleteItem(id: string) {
    const it = this.st.item(id);
    if (!it) return;
    const uses = this.s.passages.filter(p => p.gives.includes(id) || p.choices.some(c => c.needs === id)).length;
    if (uses && !confirm(`Delete "${it.name}"? It is used in ${uses} passage${uses === 1 ? '' : 's'}: choices it locks will be unlocked.`)) return;
    this.st.edit(s => {
      s.items = s.items.filter(i => i.id !== id);
      for (const p of s.passages) {
        p.gives = p.gives.filter(g => g !== id);
        for (const c of p.choices) if (c.needs === id) { c.needs = undefined; c.uses = false; c.hideLocked = false; }
      }
    }, 'other');
    toast(`Deleted "${it.name}". Press Ctrl+Z to undo.`);
  }

  // ---- media -----------------------------------------------------------------------------------
  pickMedia(kinds: ('image' | 'video' | 'audio')[], multiple = false): Promise<Media | null> {
    return new Promise(resolve => {
      const inp = h('input', { type: 'file', accept: kinds.map(k => (k === 'image' ? 'image/*' : k === 'video' ? 'video/*,.mp4,.webm,.mov' : 'audio/*,.mp3,.wav,.m4a,.ogg')).join(','), multiple }) as HTMLInputElement;
      inp.onchange = async () => {
        const files = [...(inp.files || [])];
        let last: Media | null = null;
        for (const f of files) {
          this.status(`Adding ${f.name}…`);
          try { last = await importMedia(f, f.name, kinds); } catch (e: any) { toast(e?.message || String(e), 'error'); }
        }
        this.status('');
        resolve(last);
      };
      inp.addEventListener('cancel', () => resolve(null));
      inp.click();
    });
  }

  async pickFor(pid: string, what: 'media' | 'sound') {
    const m = await this.pickMedia(what === 'media' ? ['image', 'video'] : ['audio']);
    if (!m) return;
    this.setMedia(pid, m);
  }

  setMedia(pid: string, m: Media) {
    this.st.edit(s => {
      const p = s.passages.find(x => x.id === pid);
      if (!p) return;
      if (m.kind === 'audio') p.sound = m.id;
      else { p.media = m.id; if (m.kind === 'video' && p.layout === 'full') p.layout = 'top'; }
    }, 'other');
  }

  async addMediaFiles() {
    await this.pickMedia(['image', 'video', 'audio'], true);
    this.side();
  }

  useMedia(m: Media) {
    const p = this.st.one;
    if (!p) { toast('Click a passage on the map first, then click Use.'); return; }
    this.setMedia(p.id, m);
    toast(`${m.kind === 'audio' ? 'Sound' : m.kind === 'video' ? 'Video' : 'Picture'} added to "${p.title}".`);
  }

  removeMediaAsk(m: Media) {
    const n = this.s.passages.filter(p => p.media === m.id || p.sound === m.id).length + this.s.items.filter(i => i.pic === m.id).length;
    if (n && !confirm(`"${m.name}" is used ${n} time${n === 1 ? '' : 's'}. Take it out of the story?`)) return;
    if (n) this.st.edit(s => {
      for (const p of s.passages) { if (p.media === m.id) { p.media = undefined; p.alt = undefined; } if (p.sound === m.id) p.sound = undefined; }
      for (const i of s.items) if (i.pic === m.id) i.pic = undefined;
    }, 'other');
    else { removeMedia(m.id); }
  }

  async dropOnMap(e: DragEvent, id: string | null, at: { x: number; y: number }) {
    const mid = e.dataTransfer?.getData('text/x-storycraft-media');
    if (mid) {
      const m = getMedia(mid);
      if (!m) return;
      const pid = id || this.addPassage({ x: at.x - CARD_W / 2, y: at.y - 40 }, m.name.replace(/\.[^.]+$/, '').slice(0, 60));
      this.setMedia(pid, m);
      return;
    }
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    const story = files.find(f => /\.(storycraft|twee|tw|html?)$/i.test(f.name));
    if (story && files.length === 1) { this.openFile(story); return; }
    let x = at.x, y = at.y, n = 0;
    for (const f of files) {
      if (!kindOf(f)) { toast(`"${f.name}" is not a picture, video or sound.`, 'error'); continue; }
      this.status(`Adding ${f.name}…`);
      try {
        const m = await importMedia(f, f.name);
        if (id && n === 0) this.setMedia(id, m);
        else if (id && m.kind === 'audio') this.setMedia(id, m);
        else {
          const pid = this.addPassage({ x: x - CARD_W / 2, y: y - 40 }, f.name.replace(/\.[^.]+$/, '').slice(0, 60));
          this.setMedia(pid, m);
          x += CARD_W + 40;
        }
        n++;
      } catch (err: any) { toast(err?.message || String(err), 'error'); }
    }
    this.status('');
  }

  // ---- context menu ------------------------------------------------------------------------
  private mapMenu(id: string | null, at: { x: number; y: number }, client: { x: number; y: number }) {
    const items: [string, () => void, boolean?][] = id ? [
      ['Edit', () => setTimeout(() => ($('#p-title') as HTMLInputElement)?.focus(), 0)],
      ['▶ Play from here', () => this.play(id)],
      ['Start the story here', () => this.st.edit(s => { s.start = id; }, 'map'), id === this.s.start],
      ['Add a choice to a new passage', () => this.connect(id, null, null)],
      ['Copy', () => this.copy()],
      ['Duplicate', () => this.duplicate()],
      ['Delete', () => this.deleteSelected()],
    ] : [
      ['New passage here', () => this.addPassage({ x: at.x - CARD_W / 2, y: at.y - 30 })],
      ['Paste here', () => this.paste(this.clip, 0, 0, at), !this.clip],
      ['Select all', () => this.st.select(this.s.passages.map(p => p.id))],
      ['Tidy the map', () => this.tidy()],
      ['Fit the story on screen', () => this.map.fit()],
    ];
    this.popMenu(items, client);
  }

  popMenu(items: [string, () => void, boolean?][], at: { x: number; y: number }) {
    document.querySelector('.ctx')?.remove();
    const m = h('div', { class: 'ctx', role: 'menu' });
    const close = () => { m.remove(); document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key, true); };
    const out = (e: Event) => { if (!m.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      const bs = [...m.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const i = bs.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length]?.focus(); }
    };
    for (const [t, fn, off] of items) m.append(h('button', { type: 'button', role: 'menuitem', disabled: !!off, onclick: () => { close(); fn(); } }, t));
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.min(at.x, innerWidth - r.width - 8)}px`;
    m.style.top = `${Math.min(at.y, innerHeight - r.height - 8)}px`;
    setTimeout(() => { document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', key, true); m.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(); }, 0);
  }

  // ---- play ------------------------------------------------------------------------------------
  play(startAt?: string) {
    const dlg = $('#play') as HTMLDialogElement;
    const frame = dlg.querySelector('iframe') as HTMLIFrameElement;
    const base = new URL('player/', document.baseURI);
    frame.srcdoc = io.playerHtml(this.s, io.playUrls(this.s), { css: new URL('storycraft-player.css', base).href, js: new URL('storycraft-player.js', base).href, test: true, startAt });
    $('#play-title').textContent = startAt && startAt !== this.s.start ? `Testing from "${this.st.passage(startAt)?.title}"` : `Testing "${this.s.title}"`;
    dlg.showModal();
    frame.focus();
  }

  // ---- welcome, opening files -------------------------------------------------------------
  async welcome(closable: boolean) {
    const dlg = $('#welcome') as HTMLDialogElement;
    const rec = await io.recoveryInfo('last');
    const prev = await io.recoveryInfo('prev');
    dlg.innerHTML = '';
    const go = async (fn: () => Promise<void>) => {
      if (closable && io.hasUnsaved() && !confirm('Your story is not saved as a file yet. It stays in this browser as the previous copy (Recovery menu), but click "Save story" first if you want to keep it. Carry on?')) return;
      dlg.close();
      try { await fn(); } catch (e: any) { toast(e?.message || String(e), 'error'); this.welcome(false); }
    };
    const kids: any[] = [
      h('div', { class: 'wtop' }, h('img', { src: './favicon.svg', alt: '', width: 56, height: 56 }), h('div', {}, h('h1', { id: 'welcome-title' }, 'StoryCraft'), h('p', {}, 'Make a choose-your-path story with pictures, videos, sounds, items to collect and doors that stay locked until you find the key.'))),
    ];
    if (rec && !closable) kids.push(h('div', { class: 'recover' }, rec.thumb ? h('img', { src: rec.thumb, alt: '' }) : h('span', { class: 'ph' }, '¶'),
      h('div', {}, h('b', {}, `Carry on with “${rec.title}”`), h('small', {}, `${rec.passages} passage${rec.passages === 1 ? '' : 's'}, last changed ${when(rec.savedAt)}`)),
      h('button', { type: 'button', class: 'primary', onclick: () => go(async () => { const s = await io.readRecovery('last'); if (s) { this.st.load(s); this.loaded(); io.markSaved(); } }) }, 'Carry on')));
    kids.push(h('div', { class: 'wgrid' },
      h('button', { type: 'button', class: 'wcard', onclick: () => go(async () => { await io.keepAsPrevious(); clearMedia(); this.st.load(newStory()); this.loaded(); io.markSaved(); }) }, h('b', {}, 'New story'), h('small', {}, 'Start with three passages and two choices')),
      h('button', { type: 'button', class: 'wcard', onclick: () => go(async () => { await io.keepAsPrevious(); clearMedia(); this.st.load(await exampleStory()); this.loaded(); io.markSaved(); }) }, h('b', {}, 'Example story'), h('small', {}, 'A short adventure with a key, a locked door and a hungry dog')),
      h('button', { type: 'button', class: 'wcard', onclick: () => { ($('#file-story') as HTMLInputElement).click(); } }, h('b', {}, 'Open a story file'), h('small', {}, '.storycraft, or a Twine story (.html or .twee)'))));
    if (prev && !closable) kids.push(h('p', { class: 'tip' }, 'Older copy: ', h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); go(async () => { const s = await io.readRecovery('prev'); if (s) { await io.keepAsPrevious(); this.st.load(s); this.loaded(); } }); } }, `“${prev.title}” (${when(prev.savedAt)})`)));
    kids.push(h('p', { class: 'tip' }, 'Nothing is uploaded. Your story and its pictures stay on this computer. Click "Save story" to keep a file you can open next lesson.'));
    if (closable) kids.push(h('div', { class: 'row end' }, h('button', { type: 'button', onclick: () => dlg.close() }, 'Back to my story')));
    dlg.append(...kids);
    dlg.oncancel = e => { if (!closable) e.preventDefault(); };
    if (!dlg.open) dlg.showModal();
  }

  async openFile(f: File) {
    this.status(`Opening ${f.name}…`);
    try {
      if (/\.(twee|tw|txt|html?)$/i.test(f.name)) {
        const text = await f.text();
        const { story, notes } = io.parseTwine(text, f.name);
        await io.keepAsPrevious();
        clearMedia();
        this.st.load(story); this.loaded(); io.markChanged();
        ($('#welcome') as HTMLDialogElement).close();
        toast(`Imported "${story.title}" from Twine: ${story.passages.length} passages.${notes.length ? ' ' + notes.join(' ') : ''}`, 'info', 12000);
      } else {
        const s = await io.readStoryFile(f);
        await io.keepAsPrevious();
        this.st.load(s); this.loaded(); io.markSaved();
        ($('#welcome') as HTMLDialogElement).close();
        const missing = (s as any)._missing as string[] | undefined;
        toast(missing?.length ? `Opened "${s.title}", but ${missing.length} file${missing.length === 1 ? ' was' : 's were'} missing: ${missing.slice(0, 3).join(', ')}.` : `Opened "${s.title}".`, missing?.length ? 'error' : 'info');
      }
      this.saveRecovery();
    } catch (e: any) {
      toast(e?.message || String(e), 'error');
    } finally { this.status(''); }
  }

  // ---- keyboard ----------------------------------------------------------------------------
  keys() {
    const fs = $('#file-story') as HTMLInputElement;
    fs.onchange = () => { const f = fs.files?.[0]; fs.value = ''; if (f) this.openFile(f); };
    document.addEventListener('keydown', safe((e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && k === 's') { e.preventDefault(); this.save(); return; }
      if (mod && k === 'z' && !e.shiftKey && !typing) { e.preventDefault(); this.st.undo(); return; }
      if (mod && (k === 'y' || (k === 'z' && e.shiftKey)) && !typing) { e.preventDefault(); this.st.redo(); return; }
      if (typing) return;
      if (mod && k === 'c') { this.copy(); return; }
      if (mod && k === 'v') { if (this.clip) { e.preventDefault(); this.paste(); } return; }
      if (mod && k === 'd') { e.preventDefault(); this.duplicate(); return; }
      if (mod && k === 'a') { e.preventDefault(); this.st.select(this.s.passages.map(p => p.id)); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { if (this.st.sel.size) { e.preventDefault(); this.deleteSelected(); } return; }
      if (e.key === 'Escape') { this.st.select([]); return; }
      if (!mod && !e.altKey && k === 'n') { e.preventDefault(); this.addPassage(); return; }
      if (!mod && !e.altKey && k === 'p') { e.preventDefault(); this.play(this.st.one?.id); return; }
      if (!mod && (k === '+' || k === '=')) { this.map.zoomAt(1.2); return; }
      if (!mod && k === '-') { this.map.zoomAt(1 / 1.2); return; }
      if (!mod && k === '0') { this.map.fit(); return; }
    }));
    // Paste a picture from the clipboard (e.g. a screenshot) onto the selected passage.
    document.addEventListener('paste', safe(async (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA)$/.test(t.tagName) || document.querySelector('dialog[open]')) return;
      const f = [...(e.clipboardData?.files || [])].find(x => kindOf(x));
      if (!f) return;
      e.preventDefault();
      const m = await importMedia(f, f.name && f.name !== 'image.png' ? f.name : 'Pasted picture.png');
      const pid = this.st.one?.id || this.addPassage(undefined, 'New passage');
      this.setMedia(pid, m);
      toast('Pasted the picture into the passage.');
    }));
  }

  // ---- help and recovery ---------------------------------------------------------------------
  helpText() {
    const sec = (t: string, b: string) => `<details><summary>${t}</summary>${b}</details>`;
    $('#help-content').innerHTML = `<h2>How to use StoryCraft</h2>
      ${sec('1. Write your passages', '<p>Each card on the map is a <strong>passage</strong>: one page of your story. Click a card and type on the right. <strong>Double-click</strong> empty space (or press <kbd>N</kbd>) to add one.</p><p>Leave an empty line between paragraphs. <b>**Bold**</b> and <i>*italic*</i> work.</p>')}
      ${sec('2. Join them with choices', '<p>Drag the round <strong>+</strong> on the right of a card onto another card. That adds a choice. Drop it on empty space to make a new passage too.</p><p>Or click <em>+ Add a choice</em> on the right and pick where it <em>Goes to</em>. A passage with no choices is an <strong>ending</strong>.</p>')}
      ${sec('3. Add pictures, videos and sounds', '<p>Drag pictures or videos from your computer onto a card, or click <em>Add a picture or video</em>. Choose whether it goes above, beside or behind the words. Videos can be up to 50 MB (MP4 works everywhere).</p><p>Add a sound or music to a passage. Tick <em>Loop</em> and use the same music on the next passages to keep it playing.</p><p>Fill in <em>Describe the picture</em> so people who can’t see it still follow the story.</p>')}
      ${sec('4. Items and locked choices', '<p>Open the <strong>Items</strong> tab and make an item (a key, an apple, a keycard…). Pick a ready-made picture or use your own.</p><p>In a passage, add it under <em>Items found here</em>: players pick it up when they get there and it goes in their backpack.</p><p>On a choice, set <em>🔒 Locked until they have</em> to that item. Players see a padlock until they have found it. Tick <em>Uses up</em> to take it out of their backpack (an apple gets eaten, a key stays in the door).</p>')}
      ${sec('5. Test and check', '<p>Click <strong>▶ Play</strong> to try your story. <em>Play from here</em> starts at the selected passage. The <strong>Check</strong> tab finds choices that go nowhere, passages nobody can reach and locks that can never be opened.</p>')}
      ${sec('6. Save and hand in', '<p><strong>Save story</strong> downloads a <code>.storycraft</code> file with everything in it. Open it next lesson with <em>New / open</em>.</p><p><strong>Export</strong> makes a playable story: a .zip folder (open <code>index.html</code>, or put the folder on a website) or one HTML file to hand in. You can also export to Twine (.twee).</p>')}
      ${sec('Twine stories', '<p><em>New / open › Open a story file</em> opens Twine 2 stories (a library or published .html file, or .twee). Passages and links come across; Twine code ($variables, macros) shows as plain text, so use items and locks instead.</p>')}
      ${sec('Keyboard shortcuts', '<p><kbd>N</kbd> new passage · <kbd>P</kbd> play from the selected passage · <kbd>Delete</kbd> delete · <kbd>Ctrl</kbd>+<kbd>C</kbd>/<kbd>V</kbd> copy/paste passages · <kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate · <kbd>Ctrl</kbd>+<kbd>Z</kbd>/<kbd>Y</kbd> undo/redo · <kbd>Ctrl</kbd>+<kbd>S</kbd> save · <kbd>+</kbd>/<kbd>−</kbd>/<kbd>0</kbd> zoom · <kbd>Shift</kbd>+drag to select several.</p>')}
      ${sec('Something went wrong', '<p><strong>Lost your work?</strong> Open StoryCraft again on the same computer and browser and click <em>Carry on</em>. See Recovery.</p><p><strong>A photo won’t open?</strong> iPhone HEIC photos must be changed to JPG first.</p><p><strong>A video won’t play?</strong> Use MP4 (H.264). FilmCraft can export one.</p>')}
      <p class="tip">StoryCraft is free and made for <a href="https://imediagenius.co.uk/tools/index.html" target="_blank" rel="noopener">iMedia Genius</a>. Nothing is uploaded and there are no accounts.</p>`;
  }

  async recoveryText() {
    const last = await io.recoveryInfo('last');
    const prev = await io.recoveryInfo('prev');
    const box = $('#recovery-content');
    box.innerHTML = '';
    box.append(h('h2', {}, 'Recovery'),
      h('p', {}, 'StoryCraft keeps a copy of your story in this browser a moment after every change, and the one before it when you start a new story or open a file. If the tab closes or the computer crashes, open StoryCraft again on this computer and click Carry on.'),
      h('p', {}, h('strong', {}, 'This is not instead of saving: '), 'the copy is only in this browser on this computer. Click "Save story" to keep a file.'),
      h('p', {}, last ? `Current copy: “${last.title}”, ${when(last.savedAt)}.` : 'No copy kept yet.'));
    if (prev) box.append(h('p', {}, `Older copy: “${prev.title}”, ${when(prev.savedAt)}. `, h('button', { type: 'button', onclick: safe(async () => {
      if (io.hasUnsaved() && !confirm('Open the older copy? The story you have open now becomes the older copy.')) return;
      const s = await io.readRecovery('prev');
      if (s) { await io.keepAsPrevious(); this.st.load(s); this.loaded(); toast(`Opened the older copy: “${s.title}”.`); }
    }) }, 'Open it')));
    box.append(h('p', {}, h('button', { type: 'button', onclick: safe(async () => { if (confirm('Delete the copies kept in this browser? Your saved .storycraft files are not affected.')) { await io.clearRecovery(); toast('Recovery copies deleted.'); this.recoveryText(); } }) }, 'Delete the copies on this computer')));
  }
}

// A short example that shows off items and locks, using the ready-made item pictures.
async function exampleStory(): Promise<Story> {
  const key = await itemArt('key');
  const apple = await itemArt('apple');
  const s = newStory();
  const P = (x: number, y: number, title: string, text: string) => ({ ...newPassage(x, y, title), text });
  const gate = P(60, 200, 'The front gate', 'Rain is coming. The old house on the hill is the only shelter for miles. The front gate creaks open.\n\nA path leads to the **front door**, and another winds round to an overgrown *garden*.');
  const garden = P(360, 60, 'The garden', 'Weeds grow as tall as you. Something glints under a flower pot by the shed.');
  const door = P(360, 320, 'The front door', 'A heavy wooden door with a brass lock.');
  const hall = P(660, 320, 'The hall', 'Dust everywhere. Stairs go up into the dark. You can hear a dog growling somewhere upstairs.\n\nThere is a kitchen at the back.');
  const kitchen = P(960, 200, 'The kitchen', 'The fruit bowl still has one shiny apple in it.');
  const stairs = P(960, 440, 'The landing', 'A big dog blocks the way to the attic. It looks hungry, not angry.');
  const attic = P(1260, 440, 'The attic', 'Behind the dog is a cosy attic with a window looking over the hills. The dog follows you in and curls up at your feet. You have found a new home. **The End.**');
  const home = P(660, 60, 'Run home', 'You decide the old house is not for you and run home through the rain.');
  const kItem: Item = { id: uid('i'), name: 'Brass key', desc: 'An old brass key. It looks like it fits a door.', pic: key.id };
  const aItem: Item = { id: uid('i'), name: 'Apple', desc: 'A crunchy red apple.', pic: apple.id };
  garden.gives = [kItem.id];
  kitchen.gives = [aItem.id];
  gate.choices = [newChoice(door.id, 'Walk up to the front door'), newChoice(garden.id, 'Look round the garden')];
  garden.choices = [newChoice(gate.id, 'Go back to the gate'), newChoice(home.id, 'Give up and run home')];
  door.choices = [{ ...newChoice(hall.id, 'Unlock the door'), needs: kItem.id, lockedText: 'The door is locked. There must be a key somewhere.' }, newChoice(gate.id, 'Go back to the gate')];
  hall.choices = [newChoice(kitchen.id, 'Go to the kitchen'), newChoice(stairs.id, 'Creep up the stairs')];
  kitchen.choices = [newChoice(hall.id, 'Back to the hall')];
  stairs.choices = [{ ...newChoice(attic.id, 'Give the dog the apple'), needs: aItem.id, uses: true, lockedText: 'The dog won’t move. Maybe it would like something to eat?' }, newChoice(hall.id, 'Back downstairs')];
  gate.colour = '#4caf50'; attic.colour = '#f5b942'; home.colour = '#3d8bff';
  gate.alt = undefined;
  return { ...s, title: 'The old house', author: 'StoryCraft', start: gate.id, passages: [gate, garden, door, hall, kitchen, stairs, attic, home], items: [kItem, aItem], media: {} };
}
