// The story being edited, what is selected, and undo/redo (snapshots of the story's JSON).

import { type Story, type Passage, type Item, newStory } from './model';

export type Source = 'map' | 'props' | 'side' | 'other';
type Listener = (src: Source, structural: boolean) => void;

const MAX_UNDO = 120;

export class Store {
  s: Story = newStory();
  sel = new Set<string>();     // selected passage ids
  private past: string[] = [];
  private future: string[] = [];
  private mergeKey = '';
  private mergeAt = 0;
  private listeners = new Set<Listener>();
  private selListeners = new Set<() => void>();

  on(fn: Listener) { this.listeners.add(fn); }
  onSel(fn: () => void) { this.selListeners.add(fn); }

  private emit(src: Source, structural = true) {
    for (const f of this.listeners) { try { f(src, structural); } catch (e) { console.error(e); reportError(e); } }
  }
  private emitSel() { for (const f of this.selListeners) { try { f(); } catch (e) { console.error(e); reportError(e); } } }

  load(s: Story) {
    this.s = s;
    this.past = []; this.future = []; this.mergeKey = '';
    this.sel = new Set([s.start]);
    this.emit('other');
    this.emitSel();
  }

  // Change the story. `merge` joins quick edits of the same thing (typing) into one undo step.
  edit(fn: (s: Story) => void, src: Source = 'other', merge = '', structural = true) {
    const now = Date.now();
    const snap = JSON.stringify(this.s);
    if (!(merge && merge === this.mergeKey && now - this.mergeAt < 2000)) {
      this.past.push(snap);
      if (this.past.length > MAX_UNDO) this.past.shift();
    }
    this.mergeKey = merge; this.mergeAt = now;
    this.future = [];
    try {
      fn(this.s);
    } catch (e) {
      // A failed edit is rolled back, so the story is never left half-changed.
      this.s = JSON.parse(snap);
      this.past.pop();
      throw e;
    }
    this.emit(src, structural);
  }

  canUndo() { return this.past.length > 0; }
  canRedo() { return this.future.length > 0; }
  undo() { this.step(this.past, this.future); }
  redo() { this.step(this.future, this.past); }
  private step(from: string[], to: string[]) {
    const snap = from.pop();
    if (!snap) return;
    to.push(JSON.stringify(this.s));
    this.s = JSON.parse(snap);
    this.mergeKey = '';
    for (const id of [...this.sel]) if (!this.passage(id)) this.sel.delete(id);
    this.emit('other');
    this.emitSel();
  }

  passage(id?: string): Passage | undefined { return id ? this.s.passages.find(p => p.id === id) : undefined; }
  item(id?: string): Item | undefined { return id ? this.s.items.find(i => i.id === id) : undefined; }
  get one(): Passage | undefined { return this.sel.size === 1 ? this.passage([...this.sel][0]) : undefined; }

  select(ids: string[] | string, add = false) {
    const list = Array.isArray(ids) ? ids : [ids];
    if (!add) this.sel.clear();
    for (const id of list) if (id) { if (add && this.sel.has(id) && list.length === 1) this.sel.delete(id); else this.sel.add(id); }
    this.emitSel();
  }
}

// Set by the interface: shows a message when something goes wrong, without stopping the app.
export let reportError: (e: unknown) => void = () => {};
export function setErrorReporter(f: (e: unknown) => void) { reportError = f; }
