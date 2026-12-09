// The story: passages (the cards on the map), the choices between them, items to collect and
// the media they use. Everything here is plain JSON so it can be saved, undone and played.

export type Layout = 'top' | 'side' | 'full';
export type MediaKind = 'image' | 'video' | 'audio';
export type MediaInfo = { type: string; name: string; kind: MediaKind; size: number };

export type Choice = {
  id: string;
  label: string;
  to: string;            // passage id ('' = not joined yet)
  needs?: string;        // item id: the choice is locked until the player has it
  uses?: boolean;        // choosing it uses the item up
  hideLocked?: boolean;  // hide the choice (instead of showing a padlock) until they have it
  lockedText?: string;   // shown when a locked choice is clicked
  once?: boolean;        // the choice disappears after it has been chosen once
};

export type Passage = {
  id: string;
  title: string;
  text: string;
  x: number;
  y: number;
  media?: string;        // picture or video (media id)
  alt?: string;          // describes the picture for people who can't see it
  layout: Layout;
  videoAuto?: boolean;   // video starts by itself
  videoLoop?: boolean;
  sound?: string;        // audio (media id), played when the passage opens
  soundLoop?: boolean;
  gives: string[];       // item ids found here (an item listed twice gives two)
  choices: Choice[];
  colour?: string;       // card colour tag on the map
};

export type Item = { id: string; name: string; desc: string; pic?: string };

export type Story = {
  format: 'storycraft-story';
  version: 1;
  id: string;
  title: string;
  author: string;
  start: string;
  theme: string;
  showTitles: boolean;
  remember: boolean;     // the played story remembers where the player got to
  passages: Passage[];
  items: Item[];
  media: Record<string, MediaInfo>;
};

export const THEMES: { id: string; name: string; bg: string; fg: string; accent: string }[] = [
  { id: 'paper', name: 'Paper', bg: '#f6efe0', fg: '#2b2118', accent: '#9a3412' },
  { id: 'night', name: 'Night', bg: '#121a2e', fg: '#e8ecf6', accent: '#f5b942' },
  { id: 'forest', name: 'Forest', bg: '#173326', fg: '#eef5e9', accent: '#9be37a' },
  { id: 'comic', name: 'Comic', bg: '#fff4c2', fg: '#111111', accent: '#e8323c' },
  { id: 'space', name: 'Space', bg: '#06060c', fg: '#e6e6ff', accent: '#46e0ff' },
  { id: 'spooky', name: 'Spooky', bg: '#1a0f1f', fg: '#f2e6f5', accent: '#ff7a1a' },
];

export const CARD_COLOURS = ['', '#e8323c', '#ff7a1a', '#f5b942', '#4caf50', '#2bb3a3', '#3d8bff', '#7b5cff', '#ff3d7f'];

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);

export function newPassage(x: number, y: number, title = 'New passage'): Passage {
  return { id: uid('p'), title, text: '', x, y, layout: 'top', gives: [], choices: [] };
}

export function newChoice(to = '', label = ''): Choice {
  return { id: uid('c'), label, to };
}

export function newStory(): Story {
  const a = newPassage(80, 80, 'Start');
  a.text = 'Your story begins here. Write what happens, add a picture, then add choices for what the player can do next.';
  const b = newPassage(380, 20, 'Left path');
  const c = newPassage(380, 220, 'Right path');
  a.choices.push(newChoice(b.id, 'Go left'), newChoice(c.id, 'Go right'));
  return {
    format: 'storycraft-story', version: 1, id: uid('s'), title: 'My story', author: '', start: a.id, theme: 'paper',
    showTitles: true, remember: true, passages: [a, b, c], items: [], media: {},
  };
}

// Make any loaded story safe to use: fill in what is missing and drop what is broken, so a damaged
// or older file never stops the app.
export function normalise(raw: any): Story {
  const s = newStory();
  const str = (v: any, d = '') => (typeof v === 'string' ? v : d);
  const num = (v: any, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
  const out: Story = {
    ...s,
    id: str(raw?.id, s.id), title: str(raw?.title, 'My story').slice(0, 80), author: str(raw?.author).slice(0, 80),
    theme: THEMES.some(t => t.id === raw?.theme) ? raw.theme : 'paper',
    showTitles: raw?.showTitles !== false, remember: raw?.remember !== false,
    media: {}, items: [], passages: [], start: '',
  };
  if (raw?.media && typeof raw.media === 'object') {
    for (const [id, m] of Object.entries<any>(raw.media)) {
      if (!m || typeof m !== 'object') continue;
      const kind: MediaKind = m.kind === 'video' || m.kind === 'audio' ? m.kind : 'image';
      out.media[id] = { type: str(m.type, 'application/octet-stream'), name: str(m.name, 'file'), kind, size: num(m.size) };
    }
  }
  const seen = new Set<string>();
  for (const it of Array.isArray(raw?.items) ? raw.items : []) {
    if (!it || typeof it.id !== 'string' || seen.has(it.id)) continue;
    seen.add(it.id);
    out.items.push({ id: it.id, name: str(it.name, 'Item').slice(0, 60), desc: str(it.desc).slice(0, 400), pic: out.media[it.pic] ? it.pic : undefined });
  }
  const itemIds = new Set(out.items.map(i => i.id));
  const pids = new Set<string>();
  for (const p of Array.isArray(raw?.passages) ? raw.passages : []) {
    if (!p || typeof p.id !== 'string' || pids.has(p.id)) continue;
    pids.add(p.id);
  }
  for (const p of Array.isArray(raw?.passages) ? raw.passages : []) {
    if (!p || typeof p.id !== 'string' || out.passages.some(q => q.id === p.id)) continue;
    const media = out.media[p.media] && out.media[p.media].kind !== 'audio' ? p.media : undefined;
    const sound = out.media[p.sound]?.kind === 'audio' ? p.sound : undefined;
    out.passages.push({
      id: p.id, title: str(p.title, 'Passage').slice(0, 80), text: str(p.text).slice(0, 20000),
      x: num(p.x), y: num(p.y), media, alt: str(p.alt).slice(0, 300) || undefined,
      layout: p.layout === 'side' || p.layout === 'full' ? p.layout : 'top',
      videoAuto: !!p.videoAuto, videoLoop: !!p.videoLoop, sound, soundLoop: !!p.soundLoop,
      gives: (Array.isArray(p.gives) ? p.gives : []).filter((g: any) => itemIds.has(g)).slice(0, 20),
      choices: (Array.isArray(p.choices) ? p.choices : []).filter((c: any) => c && typeof c === 'object').slice(0, 30).map((c: any) => ({
        id: str(c.id) || uid('c'), label: str(c.label).slice(0, 200), to: pids.has(c.to) ? c.to : '',
        needs: itemIds.has(c.needs) ? c.needs : undefined, uses: !!c.uses, hideLocked: !!c.hideLocked,
        lockedText: str(c.lockedText).slice(0, 300) || undefined, once: !!c.once,
      })),
      colour: CARD_COLOURS.includes(p.colour) ? p.colour || undefined : undefined,
    });
  }
  if (!out.passages.length) return s;
  out.start = pids.has(raw?.start) ? raw.start : out.passages[0].id;
  return out;
}

// Which media ids the story uses (pictures, videos, sounds, item pictures).
export function usedMedia(s: Story): Set<string> {
  const u = new Set<string>();
  for (const p of s.passages) { if (p.media) u.add(p.media); if (p.sound) u.add(p.sound); }
  for (const i of s.items) if (i.pic) u.add(i.pic);
  return u;
}
