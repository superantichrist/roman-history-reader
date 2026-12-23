import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { bookmarkUrl, normalizeTarget } from '../lib/bookmark-store.ts';
import {
  collectSearchResults, findReadingIndex, parseSavedPosition,
  readingUrl, resolveReadingTarget, swipeDirection,
} from '../lib/reader-navigation.ts';
import { findMatches, highlightExcerpt, matchesSearch, normalizeSearch, searchTerms } from '../lib/reader-search.ts';
import { splitAtNotes } from '../lib/reader-notes.ts';
import { DEFAULT_SETTINGS, parseSettings } from '../lib/reader-settings.ts';

const root = fileURLToPath(new URL('../public/data/books/', import.meta.url));
const books = fs.readdirSync(root).flatMap((source) =>
  fs.readdirSync(path.join(root, source)).filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(root, source, name), 'utf8'))));
const polybius = books.find((book) => book.sourceId === 'polybius' && book.book === 1);

test('every published Roman paragraph supports a valid bookmark and exact return location', () => {
  for (const book of books) for (const passage of book.passages) {
    const target = {site: 'roman', source: book.sourceId, book: book.book, chapter: passage.chapter, section: passage.sectionStart};
    assert.ok(normalizeTarget(target), passage.id);
    const params = Object.fromEntries(new URL(bookmarkUrl(target)).searchParams);
    assert.equal(resolveReadingTarget(book.passages, params).passage?.id, passage.id);
  }
});

test('every published passage can be reopened from its source/book/chapter/section permalink', () => {
  let count = 0;
  for (const book of books) for (const passage of book.passages) {
    const url = readingUrl('https://example.org/roman-history-reader/', {
      sourceId: book.sourceId, book: book.book, chapter: passage.chapter, section: passage.sectionStart,
    });
    const resolved = resolveReadingTarget(book.passages, Object.fromEntries(url.searchParams));
    assert.equal(resolved.passage?.id, passage.id, passage.ref);
    count += 1;
  }
  assert.equal(count, 10295);
});

test('every chapter opens, including chapters beginning inside a joined reading paragraph', () => {
  for (const book of books) for (const chapter of book.chapters) {
    const resolved = resolveReadingTarget(book.passages, { chapter });
    assert.ok(resolved.passage, `${book.sourceId} ${book.book}.${chapter}`);
    assert.equal(resolved.chapter, chapter);
    assert.equal(resolveReadingTarget(book.passages, resolved).passage.id, resolved.passage.id);
  }
  const chapter9 = resolveReadingTarget(polybius.passages, { chapter: '9' });
  assert.equal(chapter9.passage.id, 'polybius-01-8-005-to-9-003');
  assert.equal(chapter9.chapter, '9');
  assert.equal(chapter9.section, '1');
});

test('stale saved IDs fall back to the saved chapter and section', () => {
  assert.equal(resolveReadingTarget(polybius.passages, {
    passageId: 'old-id', chapter: '72', section: '7',
  }).passage.id, 'polybius-01-72-007');
});

test('an invalid section stays in the requested chapter; an empty lost book is supported', () => {
  assert.equal(resolveReadingTarget(polybius.passages, { chapter: '72', section: '999' }).chapter, '72');
  assert.equal(resolveReadingTarget([], { chapter: '1' }).passage, undefined);
});

test('malformed or blocked device preferences do not become navigation targets', () => {
  for (const raw of [null, '{', 'null', '42', '{}', '{"sourceId":"unknown","book":1}', '{"sourceId":"livy","book":1.5}']) {
    assert.equal(parseSavedPosition(raw), undefined);
  }
  assert.equal(parseSavedPosition('{"sourceId":"livy","book":37,"passageId":"livy-37-1-010"}').book, 37);
});

test('a restored paragraph is selected beyond the sticky controls, including fractional CSS pixels', () => {
  const bottoms = [184.28125, 459.15625, 900];
  assert.equal(findReadingIndex(3, (index) => bottoms[index], 188), 1);
  assert.equal(findReadingIndex(3, (index) => bottoms[index], 600), 2);
  assert.equal(findReadingIndex(3, (index) => bottoms[index], 188, true), 2);
  assert.equal(findReadingIndex(0, () => 0, 188), -1);
});

test('scrolling across a very long paragraph keeps that paragraph active', () => {
  const bottoms = [-200, 2200, 2700];
  assert.equal(findReadingIndex(3, (index) => bottoms[index], 270), 1);
});

test('vertical reading gestures, slow text selections and small drags do not turn the book', () => {
  assert.equal(swipeDirection(-130, 400, 300), 0);
  assert.equal(swipeDirection(140, 10, 1500), 0);
  assert.equal(swipeDirection(-30, 0, 100), 0);
  assert.equal(swipeDirection(-150, 15, 300), 1);
  assert.equal(swipeDirection(150, -15, 300), -1);
});

test('Greek accent variants and final sigma are searchable without affecting Korean', () => {
  assert.equal(normalizeSearch('Ῥωμαῖος'), normalizeSearch('ρωμαιοσ'));
  assert.equal(normalizeSearch('카르타고'), normalizeSearch('카르타고'.normalize('NFD')));
  assert.equal(normalizeSearch('로').length, 1, 'Hangul syllables must not count as multiple search characters');
});

test('all-source search includes each matching work and reports the full match count separately', () => {
  const groups = ['livy', 'periochae', 'polybius'].map((source) => Array.from({ length: 100 }, (_, index) => `${source}:${index}`));
  const results = collectSearchResults(groups);
  assert.equal(results.length, 80);
  assert.deepEqual(results.slice(0, 3), ['livy:0', 'periochae:0', 'polybius:0']);
  assert.deepEqual(collectSearchResults([[], ['one'], []]), ['one']);
});

test('reading URLs preserve the project path and drop obsolete anchors or empty sections', () => {
  const url = readingUrl('https://example.org/roman-history-reader/?chapter=3&section=4#old', { sourceId: 'polybius', book: 17 });
  assert.equal(url.pathname, '/roman-history-reader/');
  assert.equal(url.searchParams.has('chapter'), false);
  assert.equal(url.hash, '');
});

test('every search word must match, in any order and in common Korean spellings', () => {
  const text = normalizeSearch('가이사타이의 왕들과 인수브레스족, 폴리비오스와 시켈리아');
  assert.ok(matchesSearch(text, searchTerms('인수브레스 가이사타이')));
  assert.ok(matchesSearch(text, searchTerms('폴리비우스')));
  assert.ok(matchesSearch(text, searchTerms('시칠리아 폴리비우스')));
  assert.ok(!matchesSearch(text, searchTerms('인수브레스 한니발')));
  assert.ok(!matchesSearch(text, searchTerms('  ')));
});

test('highlights keep the original letters, including polytonic Greek and combining marks', () => {
  const greek = 'πρὸς τοὺς Ῥωμαίους ὑπὸ τῶν';
  const [[start, end]] = findMatches(greek, searchTerms('ρωμαιουσ'));
  assert.equal(greek.slice(start, end), 'Ῥωμαίους');
  const decomposed = greek.normalize('NFD');
  const [range] = findMatches(decomposed, searchTerms('υπο'));
  assert.equal(decomposed.slice(...range), 'ὑπὸ'.normalize('NFD'));
  const long = `${'가나다 '.repeat(80)}텔라몬 부근${' 라마바'.repeat(80)}`;
  const parts = highlightExcerpt(long, searchTerms('텔라몬'));
  assert.deepEqual(parts.filter((part) => part.match).map((part) => part.text), ['텔라몬']);
  assert.ok(parts.map((part) => part.text).join('').length < 220);
});

test('inline notes never change the translation and every anchored note gets one marker', () => {
  let anchored = 0;
  for (const book of books) for (const passage of book.passages) {
    const parts = splitAtNotes(passage.korean, passage.notes);
    assert.equal(parts.map((part) => part.text + (part.word ?? '') + (part.particle ?? '')).join(''), passage.korean, passage.id);
    const expected = passage.notes.filter((note) => note.anchor).length;
    assert.equal(parts.filter((part) => part.noteIndex !== undefined).length, expected, passage.id);
    anchored += expected;
  }
  assert.equal(anchored, 25);
  const two = splitAtNotes('가나 다라마 바', [{ text: '1', anchor: '다' }, { text: '2', anchor: '라' }]);
  assert.equal(two.map((part) => part.text + (part.word ?? '') + (part.particle ?? '')).join(''), '가나 다라마 바');
  assert.equal(two.filter((part) => part.noteIndex !== undefined).length, 2);
});

test('chapters carry no spoiler titles, and reading guides only name people already met in the text', () => {
  let guided = 0;
  for (const book of books) {
    assert.equal(book.chapterTitles, undefined);
    let read = '';
    for (const passage of book.passages) {
      read += ` ${passage.korean}`;
      if (!passage.guide) continue;
      guided += 1;
      assert.ok(passage.guide.blocks.length > 0, passage.id);
      for (const block of passage.guide.blocks) {
        assert.ok((block.items ?? block.steps ?? block.sides).length > 0, passage.id);
        for (const item of block.items ?? []) if (item.name) assert.ok(read.includes(item.name), `${passage.id}: ${item.name}`);
      }
    }
  }
  assert.equal(guided, 163);
  const book2 = books.find((book) => book.sourceId === 'polybius' && book.book === 2);
  assert.equal(new Set(book2.passages.filter((p) => p.guide).map((p) => p.chapter)).size, 71);
});

test('damaged reading settings fall back to the defaults', () => {
  for (const raw of [null, '{', '42', '{"size":99,"font":"x","theme":"y"}']) assert.deepEqual(parseSettings(raw), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings('{"size":3,"font":"serif","theme":"dark"}'), { size: 3, font: 'serif', theme: 'dark', guides: 'open' });
});
