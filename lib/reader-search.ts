// The three translations keep each author's own forms, and readers also type
// the common Korean spellings. Each group is one name written differently.
const NAME_VARIANTS = [
  ['폴리비오스', '폴리비우스'],
  ['시켈리아', '시칠리아'],
  ['쉬라쿠사', '시라쿠사'],
  ['파도스강', '파두스강', '포강'],
  ['카퓌아', '카푸아'],
  ['튀레니아', '티레니아', '에트루리아'],
  ['이베리아', '히스파니아'],
  ['이베르강', '히베루스강', '에브로강'],
  ['사르도', '사르디니아'],
  ['케르퀴라', '코르키라', '코르퀴라'],
  ['코린토스', '코린트'],
  ['아테나이', '아테네'],
  ['테바이', '테베'],
  ['필리포스', '필리푸스'],
  ['안티고노스', '안티고누스'],
  ['안티오코스', '안티오쿠스'],
  ['뤼시마코스', '리시마코스'],
  ['뤼디아', '리디아'],
];

export function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLocaleLowerCase().replace(/ς/g, 'σ').replace(/\s+/g, ' ').trim();
}

/** Every word must match; each word may match through any listed spelling. */
export function searchTerms(query: string): string[][] {
  return normalizeSearch(query).split(' ').filter(Boolean).map((term) => {
    const spellings = [term];
    for (const group of NAME_VARIANTS) {
      // The user's own spelling may contain a shorter variant; use the longest.
      const written = group.filter((name) => term.includes(name)).sort((a, b) => b.length - a.length)[0];
      if (written) spellings.push(...group.filter((name) => name !== written).map((name) => term.replace(written, name)));
    }
    return spellings;
  });
}

export function matchesSearch(normalizedText: string, terms: string[][]) {
  return terms.length > 0 && terms.every((spellings) => spellings.some((spelling) => normalizedText.includes(spelling)));
}

/** Locate matches in the untouched text, so accents survive highlighting. */
export function findMatches(text: string, terms: string[][]) {
  let normalized = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  for (const character of text) {
    const next = offset + character.length;
    const plain = /\s/.test(character) ? ' ' : normalizeSearch(character);
    if (!plain && ends.length) ends[ends.length - 1] = next;
    for (let index = 0; index < plain.length; index += 1) {
      starts.push(offset);
      ends.push(next);
    }
    normalized += plain;
    offset = next;
  }
  const ranges: Array<[number, number]> = [];
  for (const spelling of terms.flat()) {
    for (let at = normalized.indexOf(spelling); at >= 0; at = normalized.indexOf(spelling, at + spelling.length)) {
      ranges.push([starts[at], ends[at + spelling.length - 1]]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

export type TextPart = { start: number; text: string; match: boolean };

/** Cut a readable excerpt around the first match and split it for <mark>. */
export function highlightExcerpt(text: string, terms: string[][], lead = 36, length = 190): TextPart[] {
  const matches = findMatches(text, terms);
  let from = Math.max(0, (matches[0]?.[0] ?? 0) - lead);
  if (from > 0) from = text.indexOf(' ', from) + 1 || from;
  if (matches[0] && from > matches[0][0]) from = matches[0][0];
  const to = Math.min(text.length, from + length);
  const parts: TextPart[] = [];
  let cursor = from;
  if (from > 0) parts.push({ start: -1, text: '… ', match: false });
  for (const [start, end] of matches) {
    if (start >= to) break;
    if (start > cursor) parts.push({ start: cursor, text: text.slice(cursor, start), match: false });
    parts.push({ start, text: text.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < to) parts.push({ start: cursor, text: text.slice(cursor, to), match: false });
  if (to < text.length) parts.push({ start: text.length, text: ' …', match: false });
  return parts;
}
