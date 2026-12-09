// Pictures, videos and sounds used in the story. Each file is kept once (by an id made from its
// contents) and shared by every passage and item that uses it. Big photos are made smaller when
// they come in. Nothing is uploaded: the files stay in this browser and in the pupil's saved file.

import type { MediaInfo, MediaKind } from './model';

export const MAX_SIDE = 2000;
export const MAX_VIDEO = 50 * 1024 * 1024;
export const MAX_AUDIO = 20 * 1024 * 1024;

export type Media = MediaInfo & { id: string; blob: Blob; url: string };

const store = new Map<string, Media>();
const listeners = new Set<() => void>();
export function onMediaChanged(fn: () => void) { listeners.add(fn); }
function changed() { listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } }); }

export const getMedia = (id?: string | null) => (id ? store.get(id) : undefined);
export const allMedia = () => [...store.values()];
export function clearMedia() { for (const m of store.values()) URL.revokeObjectURL(m.url); store.clear(); changed(); }

async function hashBlob(blob: Blob): Promise<string> {
  // Hash the first 4 MB plus the size: quick even for videos, and unique enough for one story.
  const part = blob.size > 4e6 ? blob.slice(0, 4e6) : blob;
  const d = await crypto.subtle.digest('SHA-256', await part.arrayBuffer());
  return 'm' + [...new Uint8Array(d).slice(0, 9)].map(b => b.toString(16).padStart(2, '0')).join('') + blob.size.toString(36);
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file is not a picture this browser can open.')); };
    img.src = url;
  });
}

function hasTransparency(img: HTMLImageElement): boolean {
  const c = document.createElement('canvas');
  const s = Math.min(1, 200 / Math.max(img.naturalWidth, img.naturalHeight));
  c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

const mb = (n: number) => `${Math.round(n / 1048576)} MB`;

export function kindOf(file: { type: string; name: string }): MediaKind | null {
  const t = file.type || '';
  const n = file.name.toLowerCase();
  if (t.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|avif|hei[cf])$/.test(n)) return 'image';
  if (t.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/.test(n)) return 'video';
  if (t.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|oga|flac)$/.test(n)) return 'audio';
  return null;
}

function guessType(name: string, kind: MediaKind): string {
  const e = name.toLowerCase().split('.').pop() || '';
  const m: Record<string, string> = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: kind === 'audio' ? 'audio/webm' : 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  };
  return m[e] || (kind === 'image' ? 'image/png' : kind === 'video' ? 'video/mp4' : 'audio/mpeg');
}

// Add a file the pupil chose, dropped or pasted. Returns the stored media (or throws with a
// message written for pupils).
export async function importMedia(file: File | Blob, name = (file as File).name || 'file', only?: MediaKind[]): Promise<Media> {
  const kind = kindOf({ type: file.type, name });
  if (!kind) throw new Error(`"${name}" is not a picture, video or sound StoryCraft can use.`);
  if (only && !only.includes(kind)) throw new Error(`"${name}" is a ${kind === 'image' ? 'picture' : kind}. Choose a ${only.map(k => (k === 'image' ? 'picture' : k)).join(' or ')} here.`);
  let type = file.type || guessType(name, kind);
  if (kind === 'image') {
    if (/heic|heif/i.test(type) || /\.hei[cf]$/i.test(name)) {
      throw new Error(`"${name}" is an iPhone HEIC photo. Change it to JPG first (on the iPhone: Settings > Camera > Formats > Most Compatible), or take a screenshot of it.`);
    }
    let blob: Blob = file;
    if (type !== 'image/svg+xml') {
      let img = await loadImage(file);
      const big = Math.max(img.naturalWidth, img.naturalHeight);
      const keepPng = /png|gif|webp/.test(type) ? hasTransparency(img) : false;
      if (big > MAX_SIDE || !/^image\/(png|jpeg|webp|gif)$/.test(type) || (file.size > 1.5e6 && !keepPng && type !== 'image/gif')) {
        const s = Math.min(1, MAX_SIDE / big);
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        const x = c.getContext('2d')!;
        x.imageSmoothingQuality = 'high';
        x.drawImage(img, 0, 0, c.width, c.height);
        type = keepPng ? 'image/png' : 'image/jpeg';
        blob = await new Promise<Blob>((r, j) => c.toBlob(b => (b ? r(b) : j(new Error('That picture could not be made smaller.'))), type, 0.88));
      }
      URL.revokeObjectURL(img.src);
    } else {
      await loadImage(file).then(i => URL.revokeObjectURL(i.src));
    }
    return add(blob, { type, name, kind, size: blob.size });
  }
  if (kind === 'video' && file.size > MAX_VIDEO) throw new Error(`"${name}" is ${mb(file.size)}. Videos can be up to ${mb(MAX_VIDEO)}: use a shorter clip, or make it smaller (for example 720p MP4) in FilmCraft.`);
  if (kind === 'audio' && file.size > MAX_AUDIO) throw new Error(`"${name}" is ${mb(file.size)}. Sounds can be up to ${mb(MAX_AUDIO)}: use a shorter clip or an MP3.`);
  return add(file, { type, name, kind, size: file.size });
}

async function add(blob: Blob, info: MediaInfo, knownId?: string): Promise<Media> {
  const id = knownId || (await hashBlob(blob));
  const have = store.get(id);
  if (have) return have;
  const typed = blob.type === info.type ? blob : new Blob([blob], { type: info.type });
  const m: Media = { ...info, id, blob: typed, url: URL.createObjectURL(typed) };
  store.set(id, m);
  changed();
  return m;
}

// Used when opening a saved story or a recovery copy.
export function restoreMedia(id: string, blob: Blob, info: MediaInfo) { return add(blob, info, id); }

export function renameMedia(id: string, name: string) { const m = store.get(id); if (m) { m.name = name; changed(); } }

export function removeMedia(id: string) {
  const m = store.get(id);
  if (!m) return;
  URL.revokeObjectURL(m.url);
  store.delete(id);
  changed();
}

export function extOf(m: { type: string; name: string }): string {
  const t: Record<string, string> = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv',
    'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'weba', 'audio/flac': 'flac',
  };
  return t[m.type] || (m.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin';
}

export const sizeText = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);

// Ready-made item pictures, so pupils can add a key or an apple without finding a picture.
const svg = (body: string, bg: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="${bg}"/>${body}</svg>`;
export const ITEM_ART: { id: string; name: string; desc: string; svg: string }[] = [
  { id: 'key', name: 'Key', desc: 'An old brass key.', svg: svg('<circle cx="44" cy="64" r="22" fill="none" stroke="#c98a12" stroke-width="12"/><path d="M64 64h46M96 64v18M84 64v12" stroke="#c98a12" stroke-width="12" stroke-linecap="round"/>', '#fff3c4') },
  { id: 'apple', name: 'Apple', desc: 'A crunchy red apple.', svg: svg('<path d="M64 40c-10-8-34-8-38 18-4 26 18 46 30 46 6 0 6-3 8-3s2 3 8 3c12 0 34-20 30-46-4-26-28-26-38-18z" fill="#e8323c"/><path d="M64 40c0-10 4-16 10-20" stroke="#6b3d1e" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M70 30c8-8 20-8 24-2-8 6-18 6-24 2z" fill="#4caf50"/>', '#ffe3e0') },
  { id: 'bread', name: 'Bread', desc: 'A fresh loaf of bread.', svg: svg('<path d="M22 70c0-24 20-34 42-34s42 10 42 34v20H22z" fill="#d99a4e"/><path d="M44 50l-6 14M64 46v16M84 50l6 14" stroke="#a86a2a" stroke-width="6" stroke-linecap="round"/>', '#fdf0dc') },
  { id: 'coin', name: 'Gold coin', desc: 'A shiny gold coin.', svg: svg('<circle cx="64" cy="64" r="36" fill="#f5b942" stroke="#c98a12" stroke-width="8"/><path d="M64 44v40M54 52h16a8 8 0 010 12H58a8 8 0 000 12h16" stroke="#9a6a08" stroke-width="6" fill="none" stroke-linecap="round"/>', '#fff6d6') },
  { id: 'gem', name: 'Gem', desc: 'A sparkling gem.', svg: svg('<path d="M38 40h52l18 22-44 40-44-40z" fill="#46c3ff"/><path d="M20 62h88M38 40l26 62 26-62M50 40l14 22 14-22" stroke="#1f7fb8" stroke-width="4" fill="none" stroke-linejoin="round"/>', '#e2f6ff') },
  { id: 'map', name: 'Map', desc: 'A folded map with an X on it.', svg: svg('<path d="M22 36l28-8 28 8 28-8v64l-28 8-28-8-28 8z" fill="#f3e2b3" stroke="#a8823c" stroke-width="5" stroke-linejoin="round"/><path d="M50 28v64M78 36v64" stroke="#a8823c" stroke-width="4"/><path d="M84 52l12 12M96 52L84 64" stroke="#e8323c" stroke-width="6" stroke-linecap="round"/>', '#eef6e6') },
  { id: 'torch', name: 'Torch', desc: 'A torch to light the way.', svg: svg('<rect x="54" y="58" width="20" height="46" rx="6" fill="#6b4a2b"/><path d="M64 22c14 12 16 24 10 32-3 4-17 4-20 0-6-8-4-20 10-32z" fill="#ff7a1a"/><path d="M64 36c6 6 7 12 3 16-2 2-4 2-6 0-4-4-3-10 3-16z" fill="#ffd23f"/>', '#2b2b3a') },
  { id: 'potion', name: 'Potion', desc: 'A bubbling magic potion.', svg: svg('<path d="M54 24h20v24l22 34c6 10 0 22-12 22H44c-12 0-18-12-12-22l22-34z" fill="#7b5cff"/><path d="M54 24h20" stroke="#4b3aa8" stroke-width="8" stroke-linecap="round"/><circle cx="58" cy="80" r="5" fill="#d9ceff"/><circle cx="72" cy="90" r="3" fill="#d9ceff"/>', '#efe9ff') },
  { id: 'sword', name: 'Sword', desc: 'A sharp sword.', svg: svg('<path d="M90 22l16 0 0 16-48 48-16-16z" fill="#cfd8e3" stroke="#7d8a99" stroke-width="4" stroke-linejoin="round"/><path d="M34 70l24 24M30 98l16-16" stroke="#6b4a2b" stroke-width="10" stroke-linecap="round"/>', '#e6edf5') },
  { id: 'letter', name: 'Letter', desc: 'A sealed letter.', svg: svg('<rect x="22" y="38" width="84" height="56" rx="6" fill="#fffdf6" stroke="#a8823c" stroke-width="5"/><path d="M24 42l40 30 40-30" stroke="#a8823c" stroke-width="5" fill="none"/><circle cx="64" cy="72" r="9" fill="#e8323c"/>', '#f3eadb') },
  { id: 'phone', name: 'Phone', desc: 'A mobile phone.', svg: svg('<rect x="40" y="18" width="48" height="92" rx="10" fill="#222831"/><rect x="46" y="28" width="36" height="66" rx="4" fill="#46c3ff"/><circle cx="64" cy="102" r="4" fill="#666"/>', '#dfe9f2') },
  { id: 'card', name: 'Keycard', desc: 'A security keycard.', svg: svg('<rect x="22" y="36" width="84" height="56" rx="10" fill="#2bb3a3"/><rect x="32" y="48" width="22" height="18" rx="3" fill="#ffd23f"/><path d="M62 52h34M62 64h24M32 80h64" stroke="#e8fffb" stroke-width="5" stroke-linecap="round"/>', '#dff7f3') },
];

export async function itemArt(id: string): Promise<Media> {
  const a = ITEM_ART.find(x => x.id === id)!;
  const blob = new Blob([a.svg], { type: 'image/svg+xml' });
  return add(blob, { type: 'image/svg+xml', name: `${a.name}.svg`, kind: 'image', size: blob.size });
}
