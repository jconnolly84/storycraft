// "Check my story": finds choices that go nowhere, passages nobody can reach, locks that can
// never be opened, missing picture descriptions and very big files.

import type { Story } from './model';
import { getMedia, sizeText } from './assets';

export type Issue = { level: 'error' | 'warn' | 'info'; text: string; passage?: string; item?: string };

// Which passages can be reached and which items can be found, following choices whose lock can
// be opened with items found on the way (used-up items are treated as kept, to stay simple).
export function reach(s: Story) {
  const byId = new Map(s.passages.map(p => [p.id, p]));
  const seen = new Set<string>();
  const items = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    const todo = [s.start];
    const visit = new Set<string>();
    while (todo.length) {
      const id = todo.pop()!;
      if (visit.has(id) || !byId.has(id)) continue;
      visit.add(id);
      const p = byId.get(id)!;
      for (const g of p.gives) if (!items.has(g)) { items.add(g); grew = true; }
      for (const c of p.choices) if (c.to && (!c.needs || items.has(c.needs))) todo.push(c.to);
    }
    for (const v of visit) seen.add(v);
  }
  return { seen, items };
}

export function checkStory(s: Story): Issue[] {
  const out: Issue[] = [];
  const byId = new Map(s.passages.map(p => [p.id, p]));
  if (!byId.has(s.start)) out.push({ level: 'error', text: 'The story has no start passage. Right-click a passage and choose "Start here".' });
  const { seen, items } = reach(s);
  const given = new Set(s.passages.flatMap(p => p.gives));
  for (const p of s.passages) {
    const name = `"${p.title || 'Untitled'}"`;
    p.choices.forEach((c, i) => {
      const cn = c.label ? `"${c.label}"` : `Choice ${i + 1}`;
      if (!c.to || !byId.has(c.to)) out.push({ level: 'error', passage: p.id, text: `${name}: ${cn} doesn't go anywhere yet. Pick where it goes.` });
      if (!c.label.trim()) out.push({ level: 'warn', passage: p.id, text: `${name}: choice ${i + 1} has no words, so players will see the next passage's title instead.` });
      if (c.needs) {
        const it = s.items.find(x => x.id === c.needs);
        if (!given.has(c.needs)) out.push({ level: 'error', passage: p.id, item: c.needs, text: `${name}: ${cn} needs ${it?.name || 'an item'}, but it isn't found anywhere in the story, so it can never be opened.` });
        else if (seen.has(p.id) && !items.has(c.needs)) out.push({ level: 'error', passage: p.id, item: c.needs, text: `${name}: ${cn} needs ${it?.name || 'an item'}, but players can't get to where it's found.` });
      }
    });
    if (seen.size && !seen.has(p.id) && byId.has(s.start)) out.push({ level: 'warn', passage: p.id, text: `${name} can't be reached from the start.` });
    if (!p.text.trim() && !p.media) out.push({ level: 'warn', passage: p.id, text: `${name} has no words or picture yet.` });
    const m = getMedia(p.media);
    if (m?.kind === 'image' && !(p.alt || '').trim()) out.push({ level: 'warn', passage: p.id, text: `${name}: describe the picture (for people who can't see it). Fill in "Describe the picture".` });
    if (m?.kind === 'video' && !/mp4|webm/.test(m.type)) out.push({ level: 'warn', passage: p.id, text: `${name}: the video "${m.name}" may not play in every browser. MP4 (H.264) works everywhere.` });
    if (m && m.size > 25 * 1048576) out.push({ level: 'warn', passage: p.id, text: `${name}: "${m.name}" is ${sizeText(m.size)}, which makes the story slow to load and big to hand in.` });
    const snd = getMedia(p.sound);
    if (snd && !/mpeg|mp3|mp4|aac|wav|ogg/.test(snd.type)) out.push({ level: 'warn', passage: p.id, text: `${name}: the sound "${snd.name}" may not play in every browser. MP3 works everywhere.` });
  }
  for (const it of s.items) {
    const used = s.passages.some(p => p.choices.some(c => c.needs === it.id));
    if (!given.has(it.id)) out.push({ level: 'warn', item: it.id, text: `The item "${it.name}" isn't found anywhere. Add it to a passage under "Items found here".` });
    else if (!used) out.push({ level: 'info', item: it.id, text: `The item "${it.name}" doesn't unlock anything. That's fine, or lock a choice with it.` });
  }
  const ends = s.passages.filter(p => !p.choices.length && seen.has(p.id));
  if (!ends.length && byId.has(s.start)) out.push({ level: 'info', text: 'The story has no ending yet: every passage has choices. A passage with no choices is an ending.' });
  else out.push({ level: 'info', text: `${ends.length} ending${ends.length === 1 ? '' : 's'}: ${ends.slice(0, 8).map(p => `"${p.title}"`).join(', ')}${ends.length > 8 ? '…' : ''}.` });
  let bytes = 0;
  for (const id of new Set([...s.passages.flatMap(p => [p.media, p.sound]), ...s.items.map(i => i.pic)])) bytes += getMedia(id)?.size || 0;
  if (bytes > 80 * 1048576) out.push({ level: 'warn', text: `The pictures, videos and sounds add up to ${sizeText(bytes)}. Shorter or smaller videos make the story easier to hand in.` });
  return out;
}
