// Save and open stories (.storycraft files), recovery copies in this browser, exports (a playable
// story, one HTML file, Twine .twee) and importing Twine stories. Nothing is uploaded: files are
// downloaded to the pupil's own computer.

import JSZip from 'jszip';
import { type Story, type Passage, normalise, usedMedia, newPassage, newChoice, uid } from './model';
import { getMedia, restoreMedia, clearMedia, extOf, allMedia } from './assets';

const FORMAT = 'storycraft-story';

export const safeName = (s: string) => (s || 'my-story').trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'my-story';

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// Only the media the story uses goes into files; info for each comes from the live store.
function storyForSaving(s: Story): Story {
  const used = usedMedia(s);
  const media: Story['media'] = {};
  for (const id of used) { const m = getMedia(id); if (m) media[id] = { type: m.type, name: m.name, kind: m.kind, size: m.size }; }
  return { ...JSON.parse(JSON.stringify(s)), format: FORMAT, version: 1, media };
}

export async function storyBlob(s: Story): Promise<Blob> {
  const out = storyForSaving(s);
  const zip = new JSZip();
  zip.file('story.json', JSON.stringify(out));
  for (const id of Object.keys(out.media)) {
    const m = getMedia(id);
    if (m) zip.file(`media/${id}.${extOf(m)}`, m.blob, { compression: m.kind === 'image' && m.type !== 'image/svg+xml' ? 'STORE' : m.kind === 'image' ? 'DEFLATE' : 'STORE' });
  }
  zip.file('README.txt', 'A story made in StoryCraft (https://jconnolly84.github.io/storycraft/). Open it there with "New / open".\n');
  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE' });
}

let lastSaved = 0;
let lastChange = 0;
const sessionStart = Date.now();
export function markChanged() { lastChange = Date.now(); }
export function markSaved() { lastSaved = Date.now(); }
export const hasUnsaved = () => lastChange > lastSaved;
export function unsavedMinutes() { return hasUnsaved() ? Math.floor((Date.now() - Math.max(lastSaved, sessionStart)) / 60000) : 0; }

export async function saveStory(s: Story) {
  download(await storyBlob(s), `${safeName(s.title)}.storycraft`);
  markSaved();
}

export async function readStoryFile(file: Blob): Promise<Story> {
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(file); } catch { throw new Error('This is not a StoryCraft story (.storycraft) file.'); }
  const main = zip.file('story.json');
  if (!main) throw new Error('This is not a StoryCraft story (.storycraft) file.');
  let raw: any;
  try { raw = JSON.parse(await main.async('string')); } catch { throw new Error('This story file is damaged (its story.json could not be read).'); }
  if (raw?.format !== FORMAT) throw new Error('This is not a StoryCraft story (.storycraft) file.');
  clearMedia();
  const missing: string[] = [];
  for (const [id, info] of Object.entries<any>(raw.media || {})) {
    const f = zip.file(new RegExp(`^media/${id}\\.`))[0];
    if (!f) { missing.push(info?.name || id); continue; }
    try {
      const blob = new Blob([await f.async('arraybuffer')], { type: info.type });
      await restoreMedia(id, blob, { type: info.type, name: info.name, kind: info.kind, size: blob.size });
    } catch { missing.push(info?.name || id); }
  }
  for (const id of Object.keys(raw.media || {})) if (!getMedia(id)) delete raw.media[id];
  const s = normalise(raw);
  if (missing.length) (s as any)._missing = missing;
  return s;
}

// ---- recovery copies (IndexedDB, this browser only) ----------------------------------------
// 'last' is the story being worked on; 'prev' is the one before it (kept when a pupil starts a
// new story or opens a file), so a mis-click on "New story" never loses work.
const DB = 'storycraft';
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('recovery'); r.result.createObjectStore('media'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('The recovery store is busy in another tab.'));
  });
}
function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then(d => new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => { resolve(r ? (r as IDBRequest<T>).result : (undefined as any)); d.close(); };
    t.onerror = () => { reject(t.error); d.close(); };
    t.onabort = () => { reject(t.error || new Error('Aborted')); d.close(); };
  }));
}

export type RecInfo = { savedAt: number; title: string; passages: number; thumb?: string };

let writing: Promise<void> = Promise.resolve();
export function writeRecovery(s: Story): Promise<void> {
  // One write at a time, so two quick changes can't interleave.
  writing = writing.catch(() => {}).then(() => doWrite(s));
  return writing;
}
async function doWrite(s: Story) {
  const out = storyForSaving(s);
  const have = new Set<string>((await tx<IDBValidKey[]>('media', 'readonly', st => st.getAllKeys())) as string[]);
  for (const id of Object.keys(out.media)) {
    if (have.has(id)) continue;
    const m = getMedia(id);
    if (m) await tx('media', 'readwrite', st => st.put({ blob: m.blob, type: m.type, name: m.name, kind: m.kind }, id));
  }
  const first = s.passages.find(p => p.id === s.start)?.media;
  await tx('recovery', 'readwrite', st => st.put({ story: out, savedAt: Date.now(), thumb: first && getMedia(first)?.kind === 'image' ? first : '' }, 'last'));
  await tidyMedia();
}

async function tidyMedia() {
  const last: any = await tx('recovery', 'readonly', st => st.get('last'));
  const prev: any = await tx('recovery', 'readonly', st => st.get('prev'));
  const keep = new Set<string>([...Object.keys(last?.story?.media || {}), ...Object.keys(prev?.story?.media || {})]);
  const have = (await tx<IDBValidKey[]>('media', 'readonly', st => st.getAllKeys())) as string[];
  const gone = have.filter(id => !keep.has(id));
  if (gone.length) await tx('media', 'readwrite', st => { gone.forEach(id => st.delete(id)); });
}

// Before a new story or an opened file replaces the one in the recovery copy.
export async function keepAsPrevious() {
  try {
    await writing.catch(() => {});
    const last: any = await tx('recovery', 'readonly', st => st.get('last'));
    if (last?.story) await tx('recovery', 'readwrite', st => st.put(last, 'prev'));
  } catch { /* nothing to keep */ }
}

export async function recoveryInfo(which: 'last' | 'prev' = 'last'): Promise<RecInfo | null> {
  try {
    const r: any = await tx('recovery', 'readonly', st => st.get(which));
    if (!r?.story) return null;
    let thumb: string | undefined;
    if (r.thumb) {
      const m: any = await tx('media', 'readonly', st => st.get(r.thumb));
      if (m?.blob) thumb = URL.createObjectURL(m.blob);
    }
    return { savedAt: r.savedAt, title: r.story.title || 'My story', passages: r.story.passages?.length || 0, thumb };
  } catch { return null; }
}

export async function readRecovery(which: 'last' | 'prev' = 'last'): Promise<Story | null> {
  const r: any = await tx('recovery', 'readonly', st => st.get(which));
  if (!r?.story) return null;
  clearMedia();
  for (const id of Object.keys(r.story.media || {})) {
    const m: any = await tx('media', 'readonly', st => st.get(id));
    if (m?.blob) await restoreMedia(id, m.blob, { type: m.type, name: m.name, kind: m.kind, size: m.blob.size });
    else delete r.story.media[id];
  }
  return normalise(r.story);
}

export async function clearRecovery() {
  await tx('recovery', 'readwrite', st => st.clear());
  await tx('media', 'readwrite', st => st.clear());
}

// ---- playing and exporting ---------------------------------------------------------------------
const jsonForScript = (o: any) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const escHtml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

type PageOpts = { css: string; js: string; inline?: boolean; test?: boolean; startAt?: string };
export function playerHtml(s: Story, urls: Record<string, string>, o: PageOpts) {
  const story = storyForSaving(s);
  const data = { story, urls, test: !!o.test, startAt: o.startAt };
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(s.title || 'Story')}</title>
<meta name="generator" content="StoryCraft (https://jconnolly84.github.io/storycraft/)">
${o.inline ? `<style>${o.css}</style>` : `<link rel="stylesheet" href="${escHtml(o.css)}">`}
</head>
<body>
<div id="storycraft"><p style="padding:20px">Loading the story…</p></div>
<noscript><p style="padding:20px">This story needs JavaScript turned on.</p></noscript>
<script id="storycraft-data" type="application/json">${jsonForScript(data)}</script>
${o.inline ? `<script>${o.js.replace(/<\/script/gi, '<\\/script')}</script>` : `<script src="${escHtml(o.js)}"></script>`}
</body>
</html>
`;
}

export function playUrls(s: Story) {
  const urls: Record<string, string> = {};
  for (const id of usedMedia(s)) { const m = getMedia(id); if (m) urls[id] = m.url; }
  return urls;
}

async function playerFiles() {
  const base = new URL('player/', document.baseURI);
  const [js, css] = await Promise.all(['storycraft-player.js', 'storycraft-player.css'].map(f => fetch(new URL(f, base)).then(r => {
    if (!r.ok) throw new Error('The story player could not be loaded. Check the internet connection and try again.');
    return r.text();
  })));
  return { js, css };
}

// A folder of files (zipped): index.html, the player, and media/. Opens from a folder or a website.
export async function exportPlayable(s: Story, progress: (t: string) => void) {
  const { js, css } = await playerFiles();
  const zip = new JSZip();
  const urls: Record<string, string> = {};
  const folder = safeName(s.title);
  for (const id of usedMedia(s)) {
    const m = getMedia(id);
    if (!m) continue;
    const f = `media/${id}.${extOf(m)}`;
    urls[id] = f;
    zip.file(`${folder}/${f}`, m.blob, { compression: 'STORE' });
  }
  zip.file(`${folder}/index.html`, playerHtml(s, urls, { css: 'storycraft-player.css', js: 'storycraft-player.js' }));
  zip.file(`${folder}/storycraft-player.js`, js);
  zip.file(`${folder}/storycraft-player.css`, css);
  zip.file(`${folder}/README.txt`, `"${s.title}"${s.author ? ` by ${s.author}` : ''}, made in StoryCraft.\n\nTo play: unzip this folder, then open index.html in a web browser.\nTo put it online: upload the whole folder (index.html, the two storycraft-player files and the media folder).\n`);
  progress('Zipping…');
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE' }, m => progress(`Zipping… ${Math.round(m.percent)}%`));
  download(blob, `${folder}-playable.zip`);
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
}

export function mediaBytes(s: Story) {
  let n = 0;
  for (const id of usedMedia(s)) n += getMedia(id)?.blob.size || 0;
  return n;
}

// Everything in one .html file (pictures and videos inside it). Handy for handing in.
export async function exportSingle(s: Story) {
  const { js, css } = await playerFiles();
  const urls: Record<string, string> = {};
  for (const id of usedMedia(s)) { const m = getMedia(id); if (m) urls[id] = await blobToDataUrl(m.blob); }
  const html = playerHtml(s, urls, { css, js, inline: true });
  download(new Blob([html], { type: 'text/html' }), `${safeName(s.title)}.html`);
}

// ---- Twine -------------------------------------------------------------------------------------
type Twp = { name: string; text: string; x: number; y: number; pid?: string };

function parseLinks(text: string) {
  const links: { label: string; target: string }[] = [];
  const rest = text.replace(/\[\[(.+?)\]\](?:\[[^\]]*\])?/g, (_m, inner: string) => {
    inner = inner.replace(/\]\[.*$/, '');
    let label = inner, target = inner;
    if (inner.includes('|')) { const i = inner.lastIndexOf('|'); label = inner.slice(0, i); target = inner.slice(i + 1); }
    else if (inner.includes('->')) { const i = inner.lastIndexOf('->'); label = inner.slice(0, i); target = inner.slice(i + 2); }
    else if (inner.includes('<-')) { const i = inner.indexOf('<-'); target = inner.slice(0, i); label = inner.slice(i + 2); }
    links.push({ label: label.trim(), target: target.trim() });
    return '';
  });
  return { links, rest };
}

const CODE_RE = /<<[\s\S]*?>>|\((?:set|if|else-?if|else|unless|put|print|link|goto|either|display|for|move|cond|text-colour|font|transition|align|live|stop|click|replace|append|prepend|show|hide)[a-z-]*:[^)]*\)|\$[A-Za-z_]\w*/g;

function tidyTwineText(t: string) {
  return t
    .split('\n').filter(l => !/^\s*(\([a-z-]+:[^\n]*\)\s*)+$/i.test(l) && !/^\s*<<(set|run|script|unset)\b[^\n]*>>\s*$/i.test(l)).join('\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/''(.+?)''/g, '**$1**')
    .replace(/\/\/(.+?)\/\//g, '*$1*')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function unescTwee(s: string) { return s.replace(/\\([\\[\]{}])/g, '$1'); }

export function parseTwine(text: string, fileName: string): { story: Story; notes: string[] } {
  const notes: string[] = [];
  let title = fileName.replace(/\.[^.]+$/, '');
  let startName = '';
  let startPid = '';
  const ps: Twp[] = [];
  if (/<tw-storydata/i.test(text)) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const sd = doc.querySelector('tw-storydata');
    if (!sd) throw new Error('No Twine story was found in this file.');
    title = sd.getAttribute('name') || title;
    startPid = sd.getAttribute('startnode') || '';
    sd.querySelectorAll('tw-passagedata').forEach(el => {
      const [x, y] = (el.getAttribute('position') || '0,0').split(',').map(Number);
      ps.push({ name: el.getAttribute('name') || 'Passage', text: el.textContent || '', x: x || 0, y: y || 0, pid: el.getAttribute('pid') || '' });
    });
  } else if (/^::/m.test(text)) {
    const parts = text.replace(/\r/g, '').split(/^::/m).slice(1);
    for (const part of parts) {
      const nl = part.indexOf('\n');
      const head = (nl < 0 ? part : part.slice(0, nl)).trim();
      const body = nl < 0 ? '' : part.slice(nl + 1);
      let name = head, meta: any = {};
      const mm = head.match(/\{.*\}\s*$/);
      if (mm) { try { meta = JSON.parse(mm[0]); } catch {} name = head.slice(0, mm.index).trim(); }
      name = name.replace(/\s*\[[^\]]*\]\s*$/, (t) => (/\\\]\s*$/.test(t) ? t : '')).trim();
      name = unescTwee(name);
      if (name === 'StoryTitle') { title = body.trim() || title; continue; }
      if (name === 'StoryData') { try { startName = JSON.parse(body).start || ''; } catch {} continue; }
      if (/^(StoryInit|StoryMenu|StoryCaption|PassageReady|PassageDone|StoryAuthor|StorySubtitle|StoryBanner|StoryIncludes|StoryShare)$/.test(name) || /\[[^\]]*\b(script|stylesheet|widget|startup|header|footer|debug-\w+)\b[^\]]*\]/.test(head)) {
        notes.push(`Left out "${name}" (Twine code, not part of the story).`);
        continue;
      }
      const [x, y] = String(meta.position || '').split(',').map(Number);
      ps.push({ name, text: body.trim(), x: x || 0, y: y || 0 });
    }
    if (!startName && ps.some(p => p.name === 'Start')) startName = 'Start';
  } else {
    throw new Error('This does not look like a Twine story. Use a Twine 2 .html file (Library > Archive or Publish to File) or a .twee file.');
  }
  if (!ps.length) throw new Error('This Twine story has no passages.');
  const allPlaced = ps.every(p => p.x === 0 && p.y === 0);
  const story: Story = {
    format: 'storycraft-story', version: 1, id: uid('s'), title: title.slice(0, 80), author: '', start: '', theme: 'paper',
    showTitles: true, remember: true, passages: [], items: [], media: {},
  };
  const byName = new Map<string, Passage>();
  ps.forEach((t, i) => {
    const p = newPassage(allPlaced ? 60 + (i % 6) * 260 : Math.round(t.x * 2.2), allPlaced ? 60 + Math.floor(i / 6) * 200 : Math.round(t.y * 1.8), t.name.slice(0, 80));
    byName.set(t.name, p);
    story.passages.push(p);
    if ((startPid && t.pid === startPid) || (startName && t.name === startName)) story.start = p.id;
  });
  let code = 0, pics = 0, broken = 0;
  ps.forEach(t => {
    const p = byName.get(t.name)!;
    const { links, rest } = parseLinks(t.text);
    if (CODE_RE.test(rest)) code++;
    CODE_RE.lastIndex = 0;
    if (/<img\b/i.test(rest)) pics++;
    p.text = tidyTwineText(rest);
    for (const l of links) {
      const to = byName.get(l.target);
      if (!to) broken++;
      p.choices.push(newChoice(to ? to.id : '', l.label || l.target));
    }
  });
  if (!story.start) story.start = story.passages[0].id;
  if (code) notes.push(`${code} passage${code > 1 ? 's use' : ' uses'} Twine code (macros or $variables). StoryCraft shows that as plain text: use items and locked choices instead.`);
  if (pics) notes.push(`${pics} passage${pics > 1 ? 's had' : ' had'} pictures linked from the web. Add the pictures again in StoryCraft.`);
  if (broken) notes.push(`${broken} link${broken > 1 ? 's go' : ' goes'} to a passage that doesn't exist (shown in red on the map).`);
  return { story, notes };
}

// Twine 2 .twee (Harlowe 3). Items and locks become Harlowe code, so they still work in Twine.
export function toTwee(s: Story): string {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const p of s.passages) {
    let n = (p.title || 'Passage').replace(/[\[\]{}\\]/g, '').trim() || 'Passage';
    let k = n, i = 2;
    while (taken.has(k.toLowerCase()) || /^Story(Title|Data)$/.test(k) || k === 'StoryCraft setup') k = `${n} (${i++})`;
    taken.add(k.toLowerCase());
    names.set(p.id, k);
  }
  const item = (id?: string) => s.items.find(i => i.id === id);
  const q = (t: string) => JSON.stringify(t);
  const linkText = (t: string) => t.replace(/[\[\]|]|->|<-/g, ' ').trim() || 'Carry on';
  const start = names.get(s.start) || names.get(s.passages[0].id)!;
  const ifid = (crypto as any).randomUUID ? (crypto as any).randomUUID().toUpperCase() : '8A2C3F10-0000-4000-8000-' + Date.now().toString(16).padStart(12, '0').slice(-12).toUpperCase();
  let out = `:: StoryTitle\n${s.title || 'My story'}\n\n:: StoryData\n${JSON.stringify({ ifid, format: 'Harlowe', 'format-version': '3.3.9', start, zoom: 1 }, null, 2)}\n\n`;
  if (s.items.length) out += `:: StoryCraft setup [startup] {"position":"0,0","size":"100,100"}\n(set: $bag to (a:))\n\n`;
  for (const p of s.passages) {
    const pos = `{"position":"${Math.max(0, Math.round(p.x / 2.2))},${Math.max(0, Math.round(p.y / 1.8))}","size":"100,100"}`;
    let body = p.text.replace(/\*\*(.+?)\*\*/g, "''$1''").replace(/(^|[^*])\*([^*\n]+?)\*/g, '$1//$2//');
    const gives = p.gives.map(item).filter(Boolean);
    if (gives.length) body += `\n\n(if: visits is 1)[(set: $bag to it + (a: ${gives.map(g => q(g!.name)).join(', ')}))''You found: ${gives.map(g => g!.name).join(', ')}''\n]`;
    const lines: string[] = [];
    for (const c of p.choices) {
      const to = names.get(c.to);
      const label = linkText(c.label || (to ?? 'Carry on'));
      if (!to) { lines.push(`${label} (not joined up yet)`); continue; }
      const need = item(c.needs);
      if (!need) { lines.push(`[[${label}->${to}]]`); continue; }
      const go = c.uses ? `(link: ${q(label)})[(set: $bag to it - (a: ${q(need.name)}))(go-to: ${q(to)})]` : `[[${label}->${to}]]`;
      const locked = c.hideLocked ? '' : `(else:)[🔒 ${label}${c.lockedText ? ` (${c.lockedText})` : ` (needs ${need.name})`}]`;
      lines.push(`(if: $bag contains ${q(need.name)})[${go}]${locked}`);
    }
    if (lines.length) body += '\n\n' + lines.join('\n');
    out += `:: ${names.get(p.id)} ${pos}\n${body.trim()}\n\n`;
  }
  return out;
}

export function exportTwee(s: Story) {
  download(new Blob([toTwee(s)], { type: 'text/plain' }), `${safeName(s.title)}.twee`);
}

export { allMedia };
