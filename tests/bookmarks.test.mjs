import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOOKMARK_PREFIX, READER_SITES, bookmarkId, bookmarkUrl, normalizeTarget, parseBookmark, readBookmarks, removeBookmark, saveBookmark } from '../lib/bookmark-store.ts';

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, value); }
  removeItem(key) { this.values.delete(key); }
}
const targets = [
  { site: 'roman', source: 'polybius', book: 2, chapter: '18', section: '1' },
  { site: 'iliad', book: 2, line: '21' },
  { site: 'odyssey', book: 3, line: '33' },
  { site: 'aeneid', book: 10, line: '62b' },
];
const draft = (target) => ({target, title: '작품', reference: '출전', excerpt: '원문과 한국어를 읽는 곳'});

test('all four sites read the same bookmark store and retain each other’s saves', () => {
  const storage = new MemoryStorage();
  for (const target of targets) {
    readBookmarks(storage); // Independently opened reader.
    saveBookmark(storage, draft(target));
  }
  assert.equal(readBookmarks(storage).entries.length, 4);
  assert.equal(storage.length, 4);
  for (const target of targets) assert.ok(readBookmarks(storage).entries.some(row => row.id === bookmarkId(target)));
});

test('same paragraph saved twice stays unique; deleting one does not affect others and can be undone', () => {
  const storage = new MemoryStorage();
  const first = saveBookmark(storage, draft(targets[0]), '2026-09-01T00:00:00.000Z');
  saveBookmark(storage, draft(targets[0]));
  saveBookmark(storage, draft(targets[1]));
  assert.equal(storage.length, 2);
  assert.equal(removeBookmark(storage, targets[0]).id, first.id);
  assert.equal(storage.length, 1);
  saveBookmark(storage, first, first.createdAt);
  assert.equal(storage.length, 2);
  assert.equal(parseBookmark(storage.getItem(BOOKMARK_PREFIX + first.id)).createdAt, first.createdAt);
});

test('Roman sources do not collide; prefatory and supplementary locations survive', () => {
  assert.notEqual(bookmarkId(targets[0]), bookmarkId({...targets[0], source: 'livy'}));
  assert.equal(new URL(bookmarkUrl(targets[3])).searchParams.get('line'), '62b');
  assert.ok(bookmarkUrl({...targets[0], source: 'livy', chapter: 'pr'}).includes('chapter=pr'));
  const urls = targets.map(bookmarkUrl);
  assert.equal(new Set(urls.map(url => new URL(url).origin)).size, 1);
  for (const [index, site] of READER_SITES.entries()) assert.equal(new URL(urls[index]).pathname, site.path);
});

test('corrupt/unknown records are preserved, while unrelated site preferences are untouched', () => {
  const storage = new MemoryStorage();
  storage.setItem('iliad-reading-position', '{"book":2,"line":21}');
  storage.setItem(BOOKMARK_PREFIX + 'corrupt', '{');
  const entry = saveBookmark(storage, draft(targets[1]));
  const snapshot = readBookmarks(storage);
  assert.equal(snapshot.entries.length, 1);
  assert.equal(snapshot.unreadable, 1);
  assert.equal(storage.getItem(BOOKMARK_PREFIX + 'corrupt'), '{');
  removeBookmark(storage, entry.target);
  assert.equal(storage.getItem('iliad-reading-position'), '{"book":2,"line":21}');
});

test('blocked/quota storage failures are reported, not silently saved', () => {
  const blocked = new MemoryStorage();
  blocked.getItem = () => { throw new Error('SecurityError'); };
  assert.throws(() => saveBookmark(blocked, draft(targets[0])), /SecurityError/);
  const full = new MemoryStorage();
  full.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.throws(() => saveBookmark(full, draft(targets[0])), /QuotaExceededError/);
  assert.equal(full.length, 0);
});

test('invalid or forged destinations cannot become arbitrary links', () => {
  for (const target of [{site:'other',book:1,line:'1'}, {...targets[0], source:'unknown'}, {...targets[1],book:25}, {...targets[3],line:'javascript:alert(1)'}, {...targets[1],book:0}]) {
    assert.equal(normalizeTarget(target), undefined);
    assert.throws(() => bookmarkUrl(target));
  }
  const storage = new MemoryStorage();
  const entry = saveBookmark(storage, draft(targets[0]));
  assert.equal(parseBookmark(JSON.stringify({...entry, id:'forged'})), undefined);
  assert.equal(bookmarkUrl({...targets[0], url:'https://evil.example'}).startsWith('https://superantichrist.github.io/'), true);
});
