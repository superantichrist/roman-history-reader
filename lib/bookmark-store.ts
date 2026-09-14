export const BOOKMARK_PREFIX = 'classics-readers:bookmark:v1:';
export const BOOKMARK_EVENT = 'classics-readers:bookmarks-changed';
export const READER_SITES = [
  { id: 'roman', title: '로마사', path: '/roman-history-reader/' },
  { id: 'iliad', title: '일리아스', path: '/iliad-reader/' },
  { id: 'odyssey', title: '오디세이아', path: '/odyssey-reader/' },
  { id: 'aeneid', title: '아이네이스', path: '/aeneid-reader/' },
] as const;
export type ReaderSite = typeof READER_SITES[number]['id'];
export type BookmarkTarget =
  | { site: 'roman'; source: 'livy' | 'periochae' | 'polybius'; book: number; chapter: string; section: string }
  | { site: 'iliad' | 'odyssey' | 'aeneid'; book: number; line: string };
export type BookmarkDraft = { target: BookmarkTarget; title: string; reference: string; excerpt: string };
export type ReaderBookmark = BookmarkDraft & { version: 1; id: string; createdAt: string };
export type BookmarkStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export function normalizeTarget(value: unknown): BookmarkTarget | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as Record<string, unknown>;
  if (!Number.isInteger(row.book) || Number(row.book) < 1) return;
  const book = Number(row.book);
  if (row.site === 'roman') {
    if (!['livy', 'periochae', 'polybius'].includes(String(row.source)) || book > 142) return;
    if (typeof row.chapter !== 'string' || !/^(?:\d+[a-z]?|pr|per)$/.test(row.chapter) ||
        typeof row.section !== 'string' || !/^\d+[a-z]?$/.test(row.section)) return;
    return { site: 'roman', source: row.source as 'livy' | 'periochae' | 'polybius', book, chapter: row.chapter, section: row.section };
  }
  if (!['iliad', 'odyssey', 'aeneid'].includes(String(row.site)) || book > (row.site === 'aeneid' ? 12 : 24)) return;
  if (typeof row.line !== 'string' || !/^\d+[a-z]?$/.test(row.line) || Number.parseInt(row.line, 10) < 1) return;
  return { site: row.site as 'iliad' | 'odyssey' | 'aeneid', book, line: row.line };
}

export function bookmarkId(target: BookmarkTarget) {
  const normalized = normalizeTarget(target);
  if (!normalized) throw new Error('Invalid bookmark location');
  return encodeURIComponent(JSON.stringify(normalized));
}

export function bookmarkUrl(target: BookmarkTarget) {
  const normalized = normalizeTarget(target);
  if (!normalized) throw new Error('Invalid bookmark location');
  const site = READER_SITES.find((row) => row.id === normalized.site)!;
  const url = new URL(site.path, 'https://superantichrist.github.io');
  if (normalized.site === 'roman') {
    url.searchParams.set('source', normalized.source);
    url.searchParams.set('book', String(normalized.book));
    url.searchParams.set('chapter', normalized.chapter);
    url.searchParams.set('section', normalized.section);
  } else {
    url.searchParams.set('book', String(normalized.book));
    url.searchParams.set('line', normalized.line);
  }
  return url.href;
}

export function parseBookmark(raw: string | null): ReaderBookmark | undefined {
  if (!raw) return;
  try {
    const row = JSON.parse(raw);
    if (!row || row.version !== 1) return;
    const target = normalizeTarget(row.target);
    if (!target || row.id !== bookmarkId(target) || typeof row.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(row.createdAt))) return;
    if (typeof row.title !== 'string' || !row.title || row.title.length > 200 ||
        typeof row.reference !== 'string' || !row.reference || row.reference.length > 200 ||
        typeof row.excerpt !== 'string' || row.excerpt.length > 400) return;
    return { version: 1, id: row.id, target, title: row.title, reference: row.reference,
      excerpt: row.excerpt, createdAt: row.createdAt };
  } catch { return; }
}

export function readBookmarks(storage: BookmarkStorage) {
  const entries: ReaderBookmark[] = [];
  let unreadable = 0;
  // Each location has its own key: two open sites cannot overwrite each other's
  // newly saved bookmarks by writing stale copies of one shared array.
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) {
    if (!key?.startsWith(BOOKMARK_PREFIX)) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    const entry = parseBookmark(raw);
    if (entry && key === BOOKMARK_PREFIX + entry.id) entries.push(entry);
    else unreadable += 1; // Preserve unknown/corrupt entries; never reset the store.
  }
  entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return { entries, unreadable };
}

export function saveBookmark(storage: BookmarkStorage, draft: BookmarkDraft, createdAt = new Date().toISOString()) {
  const target = normalizeTarget(draft.target);
  if (!target) throw new Error('Invalid bookmark location');
  const id = bookmarkId(target);
  const key = BOOKMARK_PREFIX + id;
  const previous = storage.getItem(key);
  if (previous !== null) {
    const parsed = parseBookmark(previous);
    if (!parsed) throw new Error('Existing bookmark cannot be read; it has been preserved');
    return parsed;
  }
  const entry: ReaderBookmark = {
    version: 1, id, target, title: draft.title.slice(0, 200), reference: draft.reference.slice(0, 200),
    excerpt: draft.excerpt.replace(/\s+/g, ' ').trim().slice(0, 400), createdAt,
  };
  if (!parseBookmark(JSON.stringify(entry))) throw new Error('Invalid bookmark');
  storage.setItem(key, JSON.stringify(entry));
  return entry;
}

export function removeBookmark(storage: BookmarkStorage, target: BookmarkTarget) {
  const key = BOOKMARK_PREFIX + bookmarkId(target);
  const previous = parseBookmark(storage.getItem(key));
  if (!previous) return;
  storage.removeItem(key);
  return previous;
}
