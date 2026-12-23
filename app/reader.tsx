'use client';

/* oxlint-disable react/react-compiler */

import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  FileWarning,
  History,
  LibraryBig,
  Menu,
  Minus,
  Plus,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import Image from 'next/image';
import { BookmarkToggle, ReaderLibrary } from '../components/reader-library';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '../components/ui/popover';
import { useBookmarks } from '../lib/use-bookmarks';
import type { BookmarkDraft } from '../lib/bookmark-store';
import { tryWriteClipboard } from '../lib/reader-clipboard';
import { splitAtNotes } from '../lib/reader-notes';
import { highlightExcerpt, findMatches, matchesSearch, normalizeSearch, searchTerms } from '../lib/reader-search';
import { applySettings, DEFAULT_SETTINGS, parseSettings, SETTINGS_KEY, TEXT_SCALES, type ReaderSettings } from '../lib/reader-settings';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from 'react';
import {
  collectSearchResults,
  findReadingIndex,
  isSourceId,
  parseSavedPosition,
  readingUrl,
  resolveReadingTarget,
  swipeDirection,
  type ReadingPosition,
  type ReadingTarget,
  type SourceId,
} from '../lib/reader-navigation';

type SourceFilter = 'all' | SourceId;
type ViewMode = 'parallel' | 'original' | 'korean';
type ContentsTab = 'chapters' | 'volumes' | 'timeline';

type TranslationNote = {
  label?: string;
  text: string;
  anchor?: string;
};

type PassageIllustration = {
  src: string;
  alt: string;
  caption: string;
};

type PassageChronology = {
  label: string;
  yearStartBce: number | null;
  yearEndBce: number | null;
  certainty: 'exact' | 'range' | 'approximate' | 'not-applicable' | 'unknown';
  scope: 'narrative' | 'background' | 'overview' | 'composition' | 'mixed' | 'context' | 'atemporal' | 'undated';
  basis: 'editorial';
  sourceIds: string[];
  note?: string;
  resolution?: 'chapter';
};

type GuideBlock = { title?: string; remark?: string } & (
  | { kind: 'chain'; items: Array<
      | { name: string; detail?: string; side?: string; tone?: 'support' | 'attack' }
      | { arrow: 'right' | 'left' | 'none'; tone: 'support' | 'attack' | 'neutral'; label: string }> }
  | { kind: 'steps'; steps: string[] }
  | { kind: 'debate'; sides: Array<{ name: string; text: string }>; result?: string });

type Passage = {
  id: string;
  sourceId: SourceId;
  book: number;
  chapter: string;
  chapterStart?: string;
  chapterEnd?: string;
  chapterRefs?: string[];
  section: string;
  sectionStart: string;
  sectionEnd: string;
  sectionRefs: string[];
  locations?: string[];
  paragraph: number;
  ref: string;
  original: string;
  korean: string;
  notes: TranslationNote[];
  translationStatus: 'untranslated' | 'first-pass' | 'reviewed';
  parallelRefs: string[];
  chronology?: PassageChronology | null;
  illustration?: PassageIllustration;
  guide?: { blocks: GuideBlock[]; supplement?: string };
};

type Volume = {
  sourceId: SourceId;
  book: number;
  bookLabel: string;
  sourceKind: 'full' | 'epitome' | 'fragment' | 'lost';
  preservationLabel: string;
  periodLabel: string;
  chapterCount: number;
  passageCount: number;
  translationCount: number;
  path: string;
};

type Collection = {
  id: SourceId;
  author: string;
  authorKo: string;
  workTitle: string;
  workTitleKo: string;
  language: string;
  languageLabel: string;
  bookCount: number;
  passageCount: number;
  translationCount: number;
  searchPath: string;
  volumes: Volume[];
};

type BookData = Omit<Volume, 'path'> & {
  author: string;
  authorKo: string;
  workTitle: string;
  workTitleKo: string;
  language: string;
  languageLabel: string;
  chapters: string[];
  passages: Passage[];
};

type SearchRow = Pick<
  Passage,
  | 'id'
  | 'book'
  | 'ref'
  | 'chapter'
  | 'section'
  | 'sectionEnd'
  | 'original'
  | 'korean'
> & { normalized?: string };

type TimelineItem = {
  id: string;
  label: string;
  primary: string[];
  description: string;
};

type SourceRecord = {
  id: string;
  urn: string;
  edition: string;
  url: string;
  sha256: string;
};

export type ReaderManifest = {
  title: string;
  subtitle: string;
  stats: {
    books: number;
    passages: number;
    originalWords: number;
    translatedPassages: number;
  };
  timeline: TimelineItem[];
  chronology: {
    method: string;
    sources: Record<string, { title: string; url: string }>;
  };
  collections: Collection[];
  sources: {
    license: string;
    repositories: Record<string, { url: string; commit: string }>;
    sources: SourceRecord[];
  };
};

const SOURCE_LABELS: Record<SourceId, { short: string; label: string }> = {
  livy: { short: 'LIV', label: '리비우스' },
  periochae: { short: 'PER', label: '페리오카이' },
  polybius: { short: 'POL', label: '폴리비오스' },
};

function passageBookmark(passage: Passage): BookmarkDraft {
  const titles = { livy: '리비우스 · 로마사', periochae: '리비우스 · 페리오카이', polybius: '폴리비오스 · 역사' };
  return {
    target: { site: 'roman', source: passage.sourceId, book: passage.book, chapter: passage.chapter, section: passage.sectionStart },
    title: titles[passage.sourceId], reference: passage.ref, excerpt: passage.korean || passage.original,
  };
}

const SOURCE_FILTERS: SourceFilter[] = ['all', 'livy', 'periochae', 'polybius'];
const VIEW_MODES: Array<[ViewMode, string]> = [['parallel', '나란히'], ['original', '원문'], ['korean', '직역']];

function filterLabel(id: SourceFilter) {
  return id === 'all' ? '전체' : SOURCE_LABELS[id].label;
}

function chapterName(chapter: string) {
  return chapter === 'pr' ? '서문' : chapter === 'per' ? '요약' : `제${chapter}장`;
}

function sectionName(passage: Passage) {
  if (passage.chapterEnd) return `${passage.chapter}.${passage.sectionStart}–${passage.chapterEnd}.${passage.sectionEnd}`;
  return passage.sectionStart === passage.sectionEnd ? passage.sectionStart : `${passage.sectionStart}–${passage.sectionEnd}`;
}

function chronologyName(chronology: PassageChronology) {
  return chronology.scope === 'narrative' ? chronology.label : `${CHRONOLOGY_SCOPE[chronology.scope]} · ${chronology.label}`;
}

const STATUS_EXPLANATIONS: Record<BookData['sourceKind'], string> = {
  full: '해당 저작의 본문이 직접 전하는 서술입니다.',
  epitome:
    '소실된 리비우스 본문 자체가 아니라, 후대 요약자가 남긴 권별 개요입니다.',
  fragment:
    '인용과 발췌 등을 통해 일부만 전하는 본문입니다. 빈틈을 임의로 메우지 않았습니다.',
  lost: '이 권의 본문은 현재 전하지 않습니다. 권 번호만 보존 상태와 함께 남겼습니다.',
};

const CHRONOLOGY_SCOPE: Record<PassageChronology['scope'], string> = {
  narrative: '현재 서술',
  background: '회고·배경',
  overview: '기간 개관',
  composition: '저술 시기',
  mixed: '복수 연대',
  context: '문맥상 시기',
  atemporal: '논설·전승·지리',
  undated: '소실 문맥',
};

function chronologyTitle(chronology: PassageChronology) {
  if (chronology.yearStartBce === null) {
    return chronology.note ?? (chronology.scope === 'undated'
      ? '현존 단편만으로는 사건 연도를 특정할 수 없습니다.'
      : '연속된 사건이 아닌 설명·전승·논설이므로 단일 연도를 붙이지 않았습니다.');
  }
  if (chronology.scope === 'composition') {
    return '저술 시기 · 추정 범위. 서문이 다루는 사건의 연도가 아니라, 서문 작성 시기에 관한 학계의 견해를 편집 정보로 표시했습니다.';
  }
  const certainty =
    chronology.certainty === 'approximate'
      ? '추정 연대'
      : chronology.certainty === 'range'
        ? '여러 해에 걸친 범위'
        : '사건 연대';
  return `${CHRONOLOGY_SCOPE[chronology.scope]} · ${certainty}. ${chronology.note ?? ''} ${chronology.resolution === 'chapter' ? '이 장의 중심 사건 또는 회고 범위이며, 본문에서 인용하는 모든 과거 사건의 연도는 아닙니다. ' : ''}고대의 사건 순서·집정관·올림피아드 연대를 현대식 기원전 연도로 환산한 편집 정보입니다.`;
}

function volumeKey(sourceId: SourceId, book: number) {
  return `${sourceId}:${book}`;
}

function publicDataUrl(basePath: string, path: string) {
  return `${basePath}/${path}`.replace(/([^:]\/)\/+/g, '$1');
}

function parseTimelineTarget(value: string): { sourceId: SourceId; book: number } {
  const [sourceId, range] = value.split(':') as [SourceId, string];
  return { sourceId, book: Number(range.split('-')[0]) };
}

function readPreference(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Device preferences are optional; navigation still works through the URL.
  }
}

function ReaderDialog({ label, className, onClose, children }: {
  label: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current!;
    const previousOverflow = document.body.style.overflow;
    const previousScrollY = window.scrollY;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      window.scrollTo({ top: previousScrollY, behavior: 'instant' });
    };
  }, []);
  useEffect(() => {
    const dialog = dialogRef.current!;
    const dismissBackdrop = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    };
    dialog.addEventListener('click', dismissBackdrop);
    return () => dialog.removeEventListener('click', dismissBackdrop);
  }, [onClose]);
  return (
    <dialog
      ref={dialogRef}
      className={className}
      aria-label={label}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >{children}</dialog>
  );
}

function NoteMarker({ number, note }: { number: number; note: TranslationNote }) {
  return (
    <Popover>
      <PopoverTrigger className="note-marker" aria-label={`각주 ${number}: ${note.label ?? '설명'}`}>{number}</PopoverTrigger>
      <PopoverContent className="note-popover" sideOffset={8}>
        {note.label && <PopoverTitle className="note-title">{note.label}</PopoverTitle>}
        <p>{note.text}</p>
      </PopoverContent>
    </Popover>
  );
}

/** Notes with an anchor open beside their word; the others follow the passage. */
function KoreanText({ passage, firstNote }: { passage: Passage; firstNote: number }) {
  const parts = splitAtNotes(passage.korean, passage.notes);
  const anchored = new Set(parts.map((part) => part.noteIndex));
  return (
    <>
      <p>
        {parts.map((part) => part.noteIndex === undefined ? part.text : (
          <Fragment key={part.start}>
            {part.text}
            <span className="note-word"><span>{part.word}</span><NoteMarker number={firstNote + part.noteIndex} note={passage.notes[part.noteIndex]} />{part.particle}</span>
          </Fragment>
        ))}
      </p>
      {passage.notes.length > 0 && (
        <ol className="translation-notes" aria-label="번역 각주" data-all-anchored={passage.notes.every((_, index) => anchored.has(index))}>
          {passage.notes.map((note, index) => (
            <li key={`${passage.id}-note-${index}`} data-anchored={anchored.has(index)}>
              <span>{firstNote + index}. {note.label}</span>{note.text}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/** Editorial help kept visibly apart from the author's words. */
function ReadingGuide({ guide, open }: { guide: NonNullable<Passage['guide']>; open: boolean }) {
  return (
    <details className="reading-guide" open={open}>
      <summary>풀이 <small>번역문이 아닌 편집자의 정리입니다</small></summary>
      {guide.blocks.map((block, blockIndex) => (
        <section key={blockIndex}>
          {block.title && <h3>{block.title}</h3>}
          {block.kind === 'chain' && (
            <div className="guide-chain">
              {block.items.map((item, index) => 'name' in item ? (
                <div className="guide-person" key={index} data-tone={item.tone}>
                  {item.side && <em>{item.side}</em>}
                  <strong>{item.name}</strong>
                  {item.detail && <span>{item.detail}</span>}
                </div>
              ) : (
                <div className="guide-arrow" key={index} data-direction={item.arrow} data-tone={item.tone}><span>{item.label}</span><i aria-hidden="true" /></div>
              ))}
            </div>
          )}
          {block.kind === 'steps' && <ol>{block.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
          {block.kind === 'debate' && (
            <div className="guide-debate">
              {block.sides.map((side) => <div key={side.name}><strong>{side.name}</strong><p>{side.text}</p></div>)}
              {block.result && <p><strong>결론</strong> {block.result}</p>}
            </div>
          )}
          {block.remark && <p className="guide-remark">{block.remark}</p>}
        </section>
      ))}
      {guide.supplement && <p className="guide-supplement"><strong>본문에 없는 보충</strong> {guide.supplement}</p>}
    </details>
  );
}

function ChapterList({ book, active, onSelect }: { book: BookData; active: string; onSelect: (chapter: string) => void }) {
  const listRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // Follow the reader inside the list or its drawer; never move the page.
    const frame = window.requestAnimationFrame(() => {
      const list = listRef.current;
      const scroller = list?.closest('dialog') ?? list;
      const current = list?.querySelector<HTMLElement>('[aria-current]');
      if (!scroller || !current) return;
      const outer = scroller.getBoundingClientRect();
      const inner = current.getBoundingClientRect();
      if (inner.top < outer.top + 40 || inner.bottom > outer.bottom - 40) {
        scroller.scrollTop += inner.top - outer.top - outer.height / 3;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active, book]);
  return (
    <nav className="chapter-list" ref={listRef} aria-label={`제${book.book}권의 장`}>
      {book.chapters.map((chapter) => (
        <button type="button" key={chapter} aria-current={chapter === active ? 'location' : undefined} onClick={() => onSelect(chapter)}>
          {chapterName(chapter)}
        </button>
      ))}
    </nav>
  );
}

function Choices<T extends string>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: Array<[T, string]>; onChange: (value: T) => void; disabled?: boolean;
}) {
  return (
    <fieldset className="setting-row">
      <legend>{label}</legend>
      <div className="view-switch">
        {options.map(([id, name]) => (
          <button type="button" key={id} data-active={value === id} aria-pressed={value === id} disabled={disabled} onClick={() => onChange(id)}>{name}</button>
        ))}
      </div>
    </fieldset>
  );
}

export function RomanHistoryReader({
  initialBook,
  manifest,
  basePath,
}: {
  initialBook: BookData;
  manifest: ReaderManifest;
  basePath: string;
}) {
  const [book, setBook] = useState<BookData>(initialBook);
  const [requestedKey, setRequestedKey] = useState(
    volumeKey(initialBook.sourceId, initialBook.book),
  );
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [tocFilter, setTocFilter] = useState<SourceFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('parallel');
  const [loading, setLoading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contentsTab, setContentsTab] = useState<ContentsTab>('chapters');
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [openPassage, setOpenPassage] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const bookmarks = useBookmarks();
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFallback, setCopyFallback] = useState('');
  const [activePassage, setActivePassage] = useState(1);
  const [activeChapter, setActiveChapter] = useState(initialBook.passages[0]?.chapter ?? '');
  const [scrollTarget, setScrollTarget] = useState<{ id?: string; sequence: number } | null>(null);
  const [loadError, setLoadError] = useState<ReadingPosition | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchScope, setSearchScope] = useState<SourceFilter>('all');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchTotal, setSearchTotal] = useState(0);
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<SearchRow & { sourceId: SourceId }>
  >([]);
  const bookCache = useRef(
    new Map<string, BookData>([
      [volumeKey(initialBook.sourceId, initialBook.book), initialBook],
    ]),
  );
  const searchCache = useRef(new Map<SourceId, SearchRow[]>());
  const touchStart = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastSavedPosition = useRef<ReadingPosition | null>(null);
  const restoringPosition = useRef(true);
  const scrollSequence = useRef(0);
  const bookRequest = useRef(0);
  const searchRequest = useRef(0);
  const loadedBook = useRef(initialBook);
  const fetchController = useRef<AbortController | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportWidth = useRef(0);

  const collections = useMemo(
    () =>
      new Map(manifest.collections.map((collection) => [collection.id, collection])),
    [manifest.collections],
  );
  const allVolumes = useMemo(
    () => manifest.collections.flatMap((collection) => collection.volumes),
    [manifest.collections],
  );
  const visibleVolumes = useMemo(
    () =>
      filter === 'all'
        ? allVolumes
        : collections.get(filter)?.volumes ?? [],
    [allVolumes, collections, filter],
  );
  const tocVolumes = useMemo(
    () => tocFilter === 'all' ? allVolumes : collections.get(tocFilter)?.volumes ?? [],
    [allVolumes, collections, tocFilter],
  );
  const currentCollection = collections.get(book.sourceId)!;
  const currentVolumeIndex = currentCollection.volumes.findIndex(
    (volume) => volume.book === book.book,
  );
  const previousVolume = currentCollection.volumes[currentVolumeIndex - 1];
  const nextVolume = currentCollection.volumes[currentVolumeIndex + 1];
  const progress = Math.min(
    100,
    (activePassage / Math.max(1, book.passageCount)) * 100,
  );
  // Numbers run through the whole book, so a note is easy to refer to.
  const firstNotes = useMemo(() => {
    let next = 1;
    return book.passages.map((passage) => {
      const first = next;
      next += passage.notes.length;
      return first;
    });
  }, [book]);
  const resultTerms = useMemo(() => searchTerms(submittedQuery), [submittedQuery]);
  const otherSpellings = resultTerms.flatMap((spellings) => spellings.slice(1));
  const activeRow = book.passages[Math.max(0, activePassage - 1)];

  const findVolume = useCallback(
    (sourceId: SourceId, volume: number) =>
      collections
        .get(sourceId)
        ?.volumes.find((candidate) => candidate.book === volume),
    [collections],
  );

  const scrollToPassage = useCallback((targetId?: string) => {
    restoringPosition.current = true;
    setScrollTarget({ id: targetId, sequence: ++scrollSequence.current });
  }, []);

  const saveReadingPosition = useCallback(
    (position: ReadingPosition, historyMode: 'push' | 'replace' = 'replace') => {
      const previous = lastSavedPosition.current;
      const url = readingUrl(window.location.href, position);
      if (url.href !== window.location.href) {
        if (historyMode === 'push') window.history.pushState(window.history.state, '', url);
        else window.history.replaceState(window.history.state, '', url);
      }
      if (JSON.stringify(previous) !== JSON.stringify(position)) {
        lastSavedPosition.current = position;
        writePreference('roma-fontes-position', JSON.stringify(position));
      }
    },
    [],
  );

  const loadBook = useCallback(
    async (sourceId: SourceId, volumeNumber: number, target: ReadingTarget = {}, historyMode: 'push' | 'replace' = 'push') => {
      const volume = findVolume(sourceId, volumeNumber);
      if (!volume) return;
      const key = volumeKey(sourceId, volumeNumber);
      const request = ++bookRequest.current;
      fetchController.current?.abort();
      const controller = new AbortController();
      fetchController.current = controller;
      restoringPosition.current = true;
      setRequestedKey(key);
      setLoading(true);
      setLoadError(null);
      try {
        let nextBook = bookCache.current.get(key);
        if (!nextBook) {
          const response = await fetch(publicDataUrl(basePath, volume.path), {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(`Failed to load ${key}`);
          nextBook = (await response.json()) as BookData;
          if (nextBook.sourceId !== sourceId || nextBook.book !== volumeNumber || !Array.isArray(nextBook.passages)) throw new Error('Invalid volume data');
          bookCache.current.set(key, nextBook);
        }
        if (request !== bookRequest.current) return;
        loadedBook.current = nextBook;
        setBook(nextBook);
        setFilter((current) => current !== 'all' && current !== sourceId ? 'all' : current);
        const { passage, chapter, section } = resolveReadingTarget(nextBook.passages, target);
        setActivePassage(passage?.paragraph ?? 1);
        setActiveChapter(chapter ?? '');
        saveReadingPosition({ sourceId, book: volumeNumber, passageId: passage?.id, chapter, section }, historyMode);
        scrollToPassage(passage?.id);
      } catch {
        if (request !== bookRequest.current) return;
        setRequestedKey(volumeKey(loadedBook.current.sourceId, loadedBook.current.book));
        setFilter((current) => current !== 'all' && current !== loadedBook.current.sourceId ? 'all' : current);
        setLoadError({ sourceId, book: volumeNumber, ...target });
      } finally {
        if (request === bookRequest.current) {
          setLoading(false);
          setMenuOpen(false);
          setSearchOpen(false);
        }
      }
    },
    [basePath, findVolume, saveReadingPosition, scrollToPassage],
  );

  const cancelPendingWork = useCallback(() => {
    ++bookRequest.current;
    fetchController.current?.abort();
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    const savedMode = readPreference('roma-fontes-view') as ViewMode;
    if (['parallel', 'original', 'korean'].includes(savedMode)) {
      setViewMode(savedMode);
    }
    const savedSettings = parseSettings(readPreference(SETTINGS_KEY));
    setSettings(savedSettings);
    applySettings(savedSettings);
    const previousRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const restore = (useSaved: boolean) => {
      const url = new URL(window.location.href);
      const sourceId = url.searchParams.get('source');
      const volume = Number(url.searchParams.get('book'));
      if (isSourceId(sourceId) && findVolume(sourceId, volume)) {
        void loadBook(sourceId, volume, {
          chapter: url.searchParams.get('chapter') ?? undefined,
          section: url.searchParams.get('section') ?? undefined,
        }, 'replace');
        return;
      }
      const saved = useSaved ? parseSavedPosition(readPreference('roma-fontes-position')) : undefined;
      if (saved && findVolume(saved.sourceId, saved.book)) {
        void loadBook(saved.sourceId, saved.book, saved, 'replace');
      } else {
        void loadBook(initialBook.sourceId, initialBook.book, {}, 'replace');
      }
    };
    restore(true);
    const onPopState = () => restore(false);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.history.scrollRestoration = previousRestoration;
      cancelPendingWork();
    };
  }, [cancelPendingWork, findVolume, initialBook, loadBook]);

  useEffect(() => {
    if (settings.theme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => applySettings(settings);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [settings]);

  useEffect(() => {
    const shell = document.querySelector<HTMLElement>('.reader-shell')!;
    const sizes = [['.site-header', '--header-height'], ['.reader-toolbar', '--toolbar-height']] as const;
    const measure = () => sizes.forEach(([selector, property]) => {
      const element = document.querySelector(selector);
      if (element) shell.style.setProperty(property, `${element.getBoundingClientRect().height}px`);
    });
    const observer = new ResizeObserver(measure);
    sizes.forEach(([selector]) => observer.observe(document.querySelector(selector)!));
    measure();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!scrollTarget) return;
    const moveToTarget = () => {
      const target = scrollTarget.id ? document.getElementById(`passage-${scrollTarget.id}`) : null;
      if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
      else window.scrollTo({ top: 0, behavior: 'instant' });
    };
    // Move before painting, then once more after popovers and fonts settle.
    moveToTarget();
    let frame = window.requestAnimationFrame(() => {
      moveToTarget();
      frame = window.requestAnimationFrame(() => { restoringPosition.current = false; });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollTarget, viewMode]);

  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-passage]'));
    if (!viewportWidth.current) viewportWidth.current = window.innerWidth;
    let frame = 0;
    const updatePosition = () => {
      frame = 0;
      if (viewportWidth.current !== window.innerWidth) {
        viewportWidth.current = window.innerWidth;
        if (!loading && !loadError) scrollToPassage(lastSavedPosition.current?.passageId);
        return;
      }
      if (restoringPosition.current || loading || loadError || menuOpen || sourcesOpen || searchOpen || libraryOpen || copyFallback) return;
      const top = Math.max(...['.site-header', '.reader-toolbar'].map((selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0));
      // Read just inside the restored passage, beyond its 10px scroll margin.
      // Fractional CSS pixels at browser zoom must not select the previous row.
      const readingLine = Math.min(window.innerHeight - 32, top + 14);
      const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const index = findReadingIndex(nodes.length, (i) => nodes[i].getBoundingClientRect().bottom, readingLine, atEnd);
      const passage = book.passages[index];
      if (!passage || lastSavedPosition.current?.passageId === passage.id) return;
      setActivePassage(passage.paragraph);
      setActiveChapter(passage.chapter);
      saveReadingPosition({ sourceId: book.sourceId, book: book.book, passageId: passage.id, chapter: passage.chapter, section: passage.sectionStart });
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(updatePosition); };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('pagehide', updatePosition);
    const observer = new ResizeObserver(schedule);
    const list = document.querySelector('.passage-list');
    if (list) observer.observe(list);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('pagehide', updatePosition);
      observer.disconnect();
    };
  }, [book, loading, loadError, menuOpen, sourcesOpen, searchOpen, libraryOpen, copyFallback, saveReadingPosition, scrollToPassage]);

  const chooseFilter = (nextFilter: SourceFilter) => {
    setFilter(nextFilter);
    if (nextFilter !== 'all' && nextFilter !== book.sourceId) {
      const first = collections.get(nextFilter)?.volumes[0];
      if (first) void loadBook(nextFilter, first.book);
    }
  };

  const changeView = (nextMode: ViewMode) => {
    if (nextMode === viewMode) return;
    scrollToPassage(activeRow?.id);
    setViewMode(nextMode);
    writePreference('roma-fontes-view', nextMode);
  };

  const changeSettings = (change: Partial<ReaderSettings>) => {
    const next = { ...settings, ...change };
    if (next.size !== settings.size || next.font !== settings.font || next.guides !== settings.guides) scrollToPassage(activeRow?.id);
    setSettings(next);
    applySettings(next);
    writePreference(SETTINGS_KEY, JSON.stringify(next));
  };

  const copyPassage = async (passage: Passage) => {
    const url = new URL(window.location.href);
    url.searchParams.set('source', passage.sourceId);
    url.searchParams.set('book', String(passage.book));
    url.searchParams.set('chapter', passage.chapter);
    url.searchParams.set('section', passage.sectionStart);
    const parts = [
      `${currentCollection.authorKo} 《${currentCollection.workTitleKo}》 ${passage.ref}${passage.chronology ? ` · ${CHRONOLOGY_SCOPE[passage.chronology.scope]}: ${passage.chronology.label}` : ''}`,
      '',
      passage.original,
    ];
    if (passage.korean) parts.push('', passage.korean);
    if (passage.notes.length) {
      parts.push('', '[각주]', ...passage.notes.map((note, index) => `${note.label ?? index + 1}. ${note.text}`));
    }
    parts.push('', url.toString());
    const text = parts.join('\n');
    if (await tryWriteClipboard(text, navigator.clipboard)) {
      setCopiedId(passage.id);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedId(null), 1400);
    } else {
      setCopyFallback(text);
    }
  };

  const runSearch = async (scope: SourceFilter) => {
    const request = ++searchRequest.current;
    const query = normalizeSearch(searchQuery);
    setSubmittedQuery(searchQuery.trim());
    setSearchScope(scope);
    setSearchOpen(true);
    setSearchResults([]);
    setSearchTotal(0);
    if (query.length < 2) {
      setSearching(false);
      setSearchError('검색어를 두 글자 이상 입력해 주세요.');
      return;
    }
    setSearching(true);
    setSearchError('');
    try {
      const ids: SourceId[] =
        scope === 'all' ? ['livy', 'periochae', 'polybius'] : [scope];
      const terms = searchTerms(searchQuery);
      const rows = await Promise.all(
        ids.map(async (sourceId) => {
          let index = searchCache.current.get(sourceId);
          if (!index) {
            const collection = collections.get(sourceId)!;
            const response = await fetch(
              publicDataUrl(basePath, collection.searchPath),
              { cache: 'no-store' },
            );
            if (!response.ok) throw new Error(`Search index ${sourceId} failed`);
            index = (await response.json()) as SearchRow[];
            searchCache.current.set(sourceId, index);
          }
          const found = index.filter((row) => {
            row.normalized ??= normalizeSearch(`${row.original} ${row.korean} ${row.ref}`);
            return matchesSearch(row.normalized, terms);
          });
          // Passages with the words exactly as typed come first.
          const exact = found.filter((row) => row.normalized!.includes(query));
          return [...exact, ...found.filter((row) => !row.normalized!.includes(query))].map((row) => ({ ...row, sourceId }));
        }),
      );
      if (request !== searchRequest.current) return;
      setSearchTotal(rows.reduce((total, group) => total + group.length, 0));
      setSearchResults(collectSearchResults(rows));
    } catch {
      if (request !== searchRequest.current) return;
      setSearchResults([]);
      setSearchError('검색 색인을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    } finally {
      if (request === searchRequest.current) setSearching(false);
    }
  };

  const goToChapter = (chapter: string) => {
    const { passage, section } = resolveReadingTarget(book.passages, { chapter });
    if (!passage) return;
    setMenuOpen(false);
    setActivePassage(passage.paragraph);
    setActiveChapter(chapter);
    saveReadingPosition({ sourceId: book.sourceId, book: book.book, passageId: passage.id, chapter, section }, 'push');
    scrollToPassage(passage.id);
  };

  const moveFromSearch = (result: SearchRow & { sourceId: SourceId }) => {
    void loadBook(result.sourceId, result.book, { passageId: result.id });
  };

  const goToTimeline = (value: string) => {
    const target = parseTimelineTarget(value);
    setFilter('all');
    void loadBook(target.sourceId, target.book);
  };

  const onTouchStart = (event: TouchEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (loading || event.touches.length !== 1 || target.closest('button, a, input, select, textarea, .reader-toolbar, [data-slot="popover-content"]') || window.getSelection()?.toString()) {
      touchStart.current = null;
      return;
    }
    touchStart.current = { x: event.touches[0].clientX, y: event.touches[0].clientY, time: Date.now() };
  };

  const onTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    const end = event.changedTouches[0];
    if (!start || !end || event.touches.length || window.getSelection()?.toString()) return;
    const direction = swipeDirection(end.clientX - start.x, end.clientY - start.y, Date.now() - start.time);
    if (!direction) return;
    const target = direction > 0 ? nextVolume : previousVolume;
    if (target) void loadBook(book.sourceId, target.book);
  };

  const openContents = (tab: ContentsTab) => {
    setContentsTab(tab);
    setTocFilter(filter);
    setMenuOpen(true);
  };

  const searchForm = (scope: SourceFilter, focus = false) => (
    <form className="header-search" aria-label="전체 본문 검색" onSubmit={(event) => { event.preventDefault(); void runSearch(scope); }}>
      <Search aria-hidden="true" />
      <input
        value={searchQuery}
        onChange={(event) => setSearchQuery(event.target.value)}
        placeholder="라틴어·그리스어·한국어 검색"
        aria-label="전체 본문 검색"
        data-autofocus={focus || undefined}
      />
      <button type="submit">검색</button>
    </form>
  );

  const timeline = (
    <nav className="timeline-list" aria-label="연대별 사료 지도">
      {manifest.timeline.map((item) => (
        <section className="timeline-entry" key={item.id}>
          <span>{item.label}</span>
          <strong>{item.description}</strong>
          <div className="timeline-targets">
            {item.primary.map((target) => {
                const parsed = parseTimelineTarget(target);
                return (
                  <button type="button" key={target} onClick={() => goToTimeline(target)}>
                    {SOURCE_LABELS[parsed.sourceId].short} {target.split(':')[1]}
                  </button>
                );
              })}
          </div>
        </section>
      ))}
    </nav>
  );

  return (
    <div className="reader-shell">
      <div className="reading-progress" style={{ width: `${progress}%` }} />
      <header className="site-header">
        <a className="brand" href={`${basePath || '/'}?source=${initialBook.sourceId}&book=${initialBook.book}`} aria-label="처음으로" onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          setFilter('all');
          void loadBook(initialBook.sourceId, initialBook.book);
        }}>
          <span className="brand-seal" aria-hidden="true">SPQR</span>
          <span>
            <strong>ROMA · FONTES</strong>
            <small>로마사 원전 읽기</small>
          </span>
        </a>

        {searchForm(filter)}

        <div className="header-actions">
          <ReaderLibrary site="roman" bookmarks={bookmarks} current={activeRow ? passageBookmark(activeRow) : undefined}
            open={libraryOpen} onOpenChange={setLibraryOpen} />
          <button type="button" className="source-button" aria-label="판본" onClick={() => setSourcesOpen(true)}>
            <LibraryBig /> <span>판본</span>
          </button>
          <button type="button" className="menu-button" aria-label="목차" onClick={() => openContents('volumes')}>
            <Menu /> <span>목차</span>
          </button>
        </div>
      </header>

      <nav className="source-strip" aria-label="저작 선택">
        {SOURCE_FILTERS.map((id) => (
          <button type="button" key={id} data-active={filter === id} aria-pressed={filter === id} onClick={() => chooseFilter(id)}>
            {filterLabel(id)}
          </button>
        ))}
        <span className="corpus-count">
          {manifest.stats.books}권 · {manifest.stats.passages.toLocaleString()}단락
        </span>
      </nav>

      <div className="reader-layout">
        <aside className="desktop-chapters">
          <div className="aside-heading">
            <span>CAPITVLA</span>
            <h2>{currentCollection.workTitleKo} 제{book.book}권</h2>
          </div>
          <ChapterList book={book} active={activeChapter} onSelect={goToChapter} />
          <button type="button" className="timeline-link" onClick={() => openContents('timeline')}><History /> 연대로 사료 찾기</button>
        </aside>

        <main
          className="reading-main"
          aria-busy={loading}
          data-active-passage={activeRow?.id}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          onTouchCancel={() => { touchStart.current = null; }}
        >
          <section className="reader-toolbar" aria-label="읽기 설정">
            <div className="location-selects">
              <label className="volume-select">
                <span className="sr-only">권 선택</span>
                <select
                  aria-label="권 선택"
                  value={requestedKey}
                  onChange={(event) => {
                    const [sourceId, volume] = event.target.value.split(':') as [SourceId, string];
                    void loadBook(sourceId, Number(volume));
                  }}
                >
                  {visibleVolumes.map((volume) => (
                    <option key={volumeKey(volume.sourceId, volume.book)} value={volumeKey(volume.sourceId, volume.book)}>
                      {SOURCE_LABELS[volume.sourceId].label} 제{volume.book}권 · {volume.preservationLabel}
                    </option>
                  ))}
                </select>
              </label>
              {book.chapters.length > 1 && (
                <label className="chapter-select">
                  <span className="sr-only">장 선택</span>
                  <select aria-label="장 선택" value={activeChapter || book.chapters[0]} disabled={loading} onChange={(event) => goToChapter(event.target.value)}>
                    {book.chapters.map((chapter) => (
                      <option key={chapter} value={chapter}>
                        {chapterName(chapter)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <fieldset className="view-switch toolbar-views" aria-label="표시 방식">
              {VIEW_MODES.map(([mode, label]) => (
                <button type="button" key={mode} data-active={viewMode === mode} aria-pressed={viewMode === mode} disabled={loading} onClick={() => changeView(mode)}>
                  {label}
                </button>
              ))}
            </fieldset>
            <Popover>
              <PopoverTrigger className="settings-button" aria-label="읽기 설정"><Settings2 /><span>읽기 설정</span></PopoverTrigger>
              <PopoverContent className="settings-popover" align="end" sideOffset={10}>
                <PopoverTitle className="note-title">읽기 설정</PopoverTitle>
                <div className="mobile-views">
                  <Choices label="표시 방식" value={viewMode} options={VIEW_MODES} onChange={changeView} disabled={loading} />
                </div>
                <fieldset className="setting-row">
                  <legend>글자 크기</legend>
                  <div className="size-control">
                    <button type="button" aria-label="글자 작게" disabled={settings.size === 0} onClick={() => changeSettings({ size: settings.size - 1 })}><Minus /></button>
                    <output>{Math.round(TEXT_SCALES[settings.size] * 100)}%</output>
                    <button type="button" aria-label="글자 크게" disabled={settings.size === TEXT_SCALES.length - 1} onClick={() => changeSettings({ size: settings.size + 1 })}><Plus /></button>
                  </div>
                </fieldset>
                <Choices label="한국어 글꼴" value={settings.font} options={[['sans', '고딕'], ['serif', '명조']]} onChange={(font) => changeSettings({ font })} />
                {book.passages.some((passage) => passage.guide) && <Choices label="풀이" value={settings.guides} options={[['open', '펼치기'], ['closed', '접기']]} onChange={(guides) => changeSettings({ guides })} />}
                <Choices label="화면 밝기" value={settings.theme} options={[['light', '밝게'], ['dark', '어둡게'], ['system', '기기 따름']]} onChange={(theme) => changeSettings({ theme })} />
              </PopoverContent>
            </Popover>
          </section>

          {loading && <output className="reader-notice">본문을 불러오는 중…</output>}
          {loadError && <div className="reader-notice load-error" role="alert">
            <span>{SOURCE_LABELS[loadError.sourceId].label} 제{loadError.book}권을 불러오지 못했습니다. 연결을 확인하고 다시 시도해 주세요.</span>
            <button type="button" onClick={() => void loadBook(loadError.sourceId, loadError.book, loadError)}>다시 시도</button>
          </div>}

          <header className="book-heading">
            <div>
              <p className="eyebrow">
                {currentCollection.author.toUpperCase()} · {currentCollection.workTitle}
              </p>
              <h1>{currentCollection.workTitleKo} <span>제{book.book}권</span></h1>
              <p>{book.periodLabel} · {book.languageLabel} · {book.passageCount.toLocaleString()}개 읽기 단락</p>
            </div>
            <span className={`preservation-badge ${book.sourceKind}`}>
              {book.preservationLabel}
            </span>
          </header>

          <aside className={`preservation-note ${book.sourceKind}`}>
            <FileWarning aria-hidden="true" />
            <p><strong>{book.preservationLabel}</strong>{STATUS_EXPLANATIONS[book.sourceKind]}{book.sourceId === 'periochae' && ' 절 번호는 이 독서판에서 라틴어 문장을 나눈 번호입니다.'}</p>
          </aside>

          {book.passages.length === 0 ? (
            <section className="lost-volume">
              <span>LIBER XVII</span>
              <h2>본문이 전하지 않습니다</h2>
              <p>폴리비오스 《역사》 17권에 배정할 수 있는 연속 본문은 현전하지 않습니다. 다음 권의 단편으로 이동할 수 있습니다.</p>
            </section>
          ) : (
            <div className="passage-list" data-view={viewMode}>
              {book.passages.map((passage, index) => {
                const previous = book.passages[index - 1];
                const startsChapter = !(previous?.chapterRefs ?? [previous?.chapter]).includes(passage.chapter);
                const dated = passage.chronology && passage.chronology.label !== previous?.chronology?.label;
                const infoOpen = openPassage === passage.id;
                const toggleInfo = () => setOpenPassage(infoOpen ? null : passage.id);
                return (
                <article
                  className="passage"
                  id={`passage-${passage.id}`}
                  key={passage.id}
                  data-passage
                  data-passage-id={passage.id}
                  data-paragraph={passage.paragraph}
                  data-starts-chapter={startsChapter}
                >
                  {(startsChapter || dated) && (
                    <header className="passage-head">
                      {startsChapter && <h2>{chapterName(passage.chapter)}</h2>}
                      {dated && <button type="button" className="chronology-badge" data-scope={passage.chronology!.scope} aria-expanded={infoOpen} onClick={toggleInfo}>{chronologyName(passage.chronology!)}</button>}
                    </header>
                  )}
                  <div className="passage-margin">
                    <button type="button" className="section-number" aria-expanded={infoOpen} aria-label={`${passage.ref} 출전·연대·북마크·복사`} title="출전, 연대, 북마크, 복사" onClick={toggleInfo}>{sectionName(passage)}</button>
                    <div className="passage-tools">
                      <BookmarkToggle draft={passageBookmark(passage)} bookmarks={bookmarks} />
                      <button type="button" className="copy-button" onClick={() => void copyPassage(passage)} title="원문 포함 복사" aria-label={`${passage.ref} 원문과 직역 복사`}>
                        {copiedId === passage.id ? <Check /> : <Clipboard />}
                      </button>
                    </div>
                  </div>
                  {infoOpen && (
                    <section className="passage-info" aria-label={`${passage.ref} 정보`}>
                      <div>
                        <a href={`?source=${passage.sourceId}&book=${passage.book}&chapter=${encodeURIComponent(passage.chapter)}&section=${encodeURIComponent(passage.sectionStart)}`} aria-label={`${passage.ref} 영구 링크`}>{passage.ref}</a>
                        <span>읽기 단락 {passage.paragraph}</span>
                        <BookmarkToggle draft={passageBookmark(passage)} bookmarks={bookmarks} />
                        <button type="button" onClick={() => void copyPassage(passage)}>
                          {copiedId === passage.id ? <Check /> : <Clipboard />}{copiedId === passage.id ? '복사됨' : '원문 포함 복사'}
                        </button>
                      </div>
                      {passage.chronology && <p><strong>{chronologyName(passage.chronology)}</strong> {chronologyTitle(passage.chronology)}</p>}
                    </section>
                  )}

                  <div className="passage-columns">
                    <div className="original-column" lang={book.language}>
                      <span className="column-label">{book.languageLabel} 원문</span>
                      <p>{passage.original}</p>
                    </div>
                    <div className="korean-column" lang="ko">
                      <span className="column-label">한국어 직역</span>
                      {passage.korean ? <KoreanText passage={passage} firstNote={firstNotes[index]} /> : (
                        <p className="translation-pending">
                          직역 준비 중
                          <small>원문은 먼저 전권 공개했으며, 한국어는 직접 옮겨 순차적으로 덧붙입니다.</small>
                        </p>
                      )}
                    </div>
                  </div>
                  {passage.guide && <ReadingGuide guide={passage.guide} open={settings.guides === 'open'} />}
                  {passage.illustration && (
                    <figure className="passage-illustration">
                      <Image
                        src={publicDataUrl(basePath, passage.illustration.src)}
                        alt={passage.illustration.alt}
                        width={1536}
                        height={1024}
                        unoptimized
                        loading="lazy"
                      />
                      <figcaption>
                        <strong>장면 재구성</strong>
                        <span>{passage.illustration.caption}</span>
                        <small>본문의 공간 관계를 이해하기 위한 생성 이미지이며 정밀한 고고학 복원도는 아닙니다.</small>
                      </figcaption>
                    </figure>
                  )}
                </article>
                );
              })}
            </div>
          )}

          <nav className="volume-navigation" aria-label="앞뒤 권">
            <button
              type="button"
              disabled={!previousVolume || loading}
              onClick={() => previousVolume && void loadBook(book.sourceId, previousVolume.book)}
            >
              <ChevronLeft />
              <span><small>이전 권</small>{previousVolume ? `제${previousVolume.book}권` : '처음'}</span>
            </button>
            <span>{currentVolumeIndex + 1} / {currentCollection.volumes.length}</span>
            <button
              type="button"
              disabled={!nextVolume || loading}
              onClick={() => nextVolume && void loadBook(book.sourceId, nextVolume.book)}
            >
              <span><small>다음 권</small>{nextVolume ? `제${nextVolume.book}권` : '끝'}</span>
              <ChevronRight />
            </button>
          </nav>
          <p className="swipe-hint">모바일에서는 본문을 좌우로 밀어 앞뒤 권으로 이동할 수 있습니다.</p>
        </main>
      </div>

      {menuOpen && (
          <ReaderDialog className="drawer toc-drawer" label="전체 목차" onClose={() => setMenuOpen(false)}>
            <header><div><span>INDEX LIBRORUM</span><h2>전체 목차</h2></div><button type="button" onClick={() => setMenuOpen(false)} aria-label="닫기"><X /></button></header>
            <fieldset className="view-switch contents-tabs" aria-label="목차 종류">
              {([['chapters', `제${book.book}권의 장`], ['volumes', '모든 권'], ['timeline', '연대']] as Array<[ContentsTab, string]>).map(([id, label]) => (
                <button type="button" key={id} data-active={contentsTab === id} aria-pressed={contentsTab === id} onClick={() => setContentsTab(id)}>{label}</button>
              ))}
            </fieldset>
            {contentsTab === 'chapters' && <ChapterList book={book} active={activeChapter} onSelect={goToChapter} />}
            {contentsTab === 'timeline' && <>
              {timeline}
              <p className="method-note">소실된 리비우스는 요약과 병행 사료로 읽되, 어느 텍스트도 리비우스의 복원문으로 꾸미지 않습니다.</p>
            </>}
            {contentsTab === 'volumes' && <>
            <div className="drawer-filters">
              {SOURCE_FILTERS.map((id) => (
                <button type="button" key={id} data-active={tocFilter === id} aria-pressed={tocFilter === id} onClick={() => setTocFilter(id)}>
                  {filterLabel(id)}
                </button>
              ))}
            </div>
            <div className="volume-grid">
              {tocVolumes.map((volume) => (
                <button
                  type="button"
                  key={volumeKey(volume.sourceId, volume.book)}
                  data-active={requestedKey === volumeKey(volume.sourceId, volume.book)}
                  onClick={() => void loadBook(volume.sourceId, volume.book)}
                >
                  <span>{SOURCE_LABELS[volume.sourceId].short}</span>
                  <strong>제{volume.book}권</strong>
                  <small>{volume.periodLabel}</small>
                  <em>{volume.preservationLabel} · {volume.passageCount}단락</em>
                </button>
              ))}
            </div>
            </>}
          </ReaderDialog>
      )}

      {sourcesOpen && (
          <ReaderDialog className="drawer sources-drawer" label="판본과 원문 출처" onClose={() => setSourcesOpen(false)}>
            <header><div><span>FONTES</span><h2>판본과 원문 출처</h2></div><button type="button" onClick={() => setSourcesOpen(false)} aria-label="닫기"><X /></button></header>
            <p className="source-intro">원문은 고정된 공개 학술 데이터의 커밋과 해시를 기록해 재현할 수 있게 했습니다. 번역은 이 프로젝트에서 원문으로부터 직접 작성합니다.</p>
            <div className="source-cards">
              {manifest.sources.sources
                .map((source) => (
                  <article key={source.id}>
                    <span>{source.id}</span>
                    <h3>{source.edition}</h3>
                    <code>{source.urn}</code>
                    <small>SHA-256 {source.sha256.slice(0, 18)}…</small>
                    <a href={source.url} target="_blank" rel="noreferrer">원문 파일 열기 <ArrowRight /></a>
                  </article>
                ))}
            </div>
            <h3 className="source-subheading">연대 환산 근거</h3>
            <p className="source-intro chronology-method">{manifest.chronology.method}</p>
            <div className="source-cards chronology-sources">
              {Object.entries(manifest.chronology.sources).map(([id, source]) => (
                <article key={id}>
                  <span>{id}</span>
                  <h3>{source.title}</h3>
                  <a href={source.url} target="_blank" rel="noreferrer">대조 자료 열기 <ArrowRight /></a>
                </article>
              ))}
            </div>
          </ReaderDialog>
      )}

      {searchOpen && (
          <ReaderDialog className="search-dialog" label="검색 결과" onClose={() => setSearchOpen(false)}>
            <header>
              <div><span>QUAERE</span><h2>{submittedQuery ? `“${submittedQuery}” 검색` : '검색'}</h2></div>
              <button type="button" onClick={() => setSearchOpen(false)} aria-label="닫기"><X /></button>
            </header>
            {searchForm(searchScope, !submittedQuery)}
            <div className="drawer-filters">
              {SOURCE_FILTERS.map((id) => (
                <button type="button" key={id} data-active={searchScope === id} aria-pressed={searchScope === id} onClick={() => { if (submittedQuery) void runSearch(id); else setSearchScope(id); }}>{filterLabel(id)}</button>
              ))}
            </div>
            <output className="search-summary">{searching ? '색인을 불러오는 중…' : searchError || !submittedQuery ? searchError || '여러 낱말을 띄어 쓰면 모두 들어 있는 단락을 찾습니다.' : `${searchTotal.toLocaleString()}개 결과${searchTotal > searchResults.length ? ` 중 ${searchResults.length}개 표시 · 저작을 선택하면 범위를 좁힐 수 있습니다.` : ''}${otherSpellings.length ? ` · 다른 표기(${otherSpellings.join(', ')})도 함께 찾았습니다.` : ''}`}</output>
            <div className="search-results">
              {!searching && searchResults.map((result) => {
                const useOriginal = !result.korean || (!findMatches(result.korean, resultTerms).length && findMatches(result.original, resultTerms).length > 0);
                return (
                <button type="button" key={`${result.sourceId}-${result.id}`} onClick={() => moveFromSearch(result)}>
                  <span>{SOURCE_LABELS[result.sourceId].label} · {result.ref}</span>
                  <p lang={useOriginal ? collections.get(result.sourceId)!.language : 'ko'}>
                    {highlightExcerpt(useOriginal ? result.original : result.korean, resultTerms).map((part) => part.match
                      ? <mark key={part.start}>{part.text}</mark>
                      : <Fragment key={part.start}>{part.text}</Fragment>)}
                  </p>
                  <ArrowRight />
                </button>
                );
              })}
              {!searching && !searchError && submittedQuery && searchResults.length === 0 && <p className="empty-search">검색 결과가 없습니다.</p>}
            </div>
          </ReaderDialog>
      )}

      {copyFallback && <ReaderDialog className="search-dialog copy-dialog" label="원문과 직역 복사" onClose={() => setCopyFallback('')}>
        <header><h2>원문과 직역 복사</h2><button type="button" onClick={() => setCopyFallback('')} aria-label="닫기"><X /></button></header>
        <p className="source-intro">자동 복사가 허용되지 않았습니다. 아래 내용을 선택해 복사해 주세요.</p>
        <textarea aria-label="복사할 원문과 직역" readOnly value={copyFallback} onFocus={(event) => event.currentTarget.select()} />
      </ReaderDialog>}

      <div className="mobile-book-nav" aria-label="모바일 앞뒤 권">
        <button type="button" disabled={!previousVolume || loading} onClick={() => previousVolume && void loadBook(book.sourceId, previousVolume.book)}><ArrowLeft /> 이전</button>
        <button type="button" onClick={() => openContents('chapters')}><BookOpen /> 목차</button>
        <button type="button" onClick={() => setSearchOpen(true)}><Search /> 검색</button>
        <button type="button" aria-haspopup="dialog" onClick={() => setLibraryOpen(true)}><BookMarked /> 서재</button>
        <button type="button" disabled={!nextVolume || loading} onClick={() => nextVolume && void loadBook(book.sourceId, nextVolume.book)}>다음 <ArrowRight /></button>
      </div>
    </div>
  );
}
