export type AnchoredNote = { label?: string; text: string; anchor?: string };
export type NotePart = {
  start: number;
  /** Text before the word that carries the marker. */
  text: string;
  /** The last word of the anchor and the particle attached to it. */
  word?: string;
  particle?: string;
  noteIndex?: number;
};

/** Split a translation at its note anchors without changing a single letter. */
export function splitAtNotes(text: string, notes: AnchoredNote[]): NotePart[] {
  const places = notes.flatMap((note, noteIndex) => {
    const at = note.anchor ? text.indexOf(note.anchor) : -1;
    return at < 0 ? [] : [{ noteIndex, end: at + note.anchor!.length }];
  }).sort((a, b) => a.end - b.end);
  const parts: NotePart[] = [];
  let cursor = 0;
  for (const { noteIndex, end } of places) {
    const wordStart = Math.max(cursor, text.lastIndexOf(' ', end - 1) + 1);
    const nextPlace = places.find((place) => place.end > end)?.end ?? text.length;
    const particle = text.slice(end, nextPlace).match(/^\S*/)![0];
    parts.push({ start: cursor, text: text.slice(cursor, wordStart), word: text.slice(wordStart, end), particle, noteIndex });
    cursor = end + particle.length;
  }
  if (cursor < text.length) parts.push({ start: cursor, text: text.slice(cursor) });
  return parts;
}
