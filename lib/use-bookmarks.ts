'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BOOKMARK_EVENT, BOOKMARK_PREFIX, bookmarkId, readBookmarks, removeBookmark, saveBookmark,
  type BookmarkDraft, type BookmarkTarget, type ReaderBookmark } from './bookmark-store';

export function useBookmarks() {
  const [entries, setEntries] = useState<ReaderBookmark[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [unreadable, setUnreadable] = useState(0);
  const [notice, setNotice] = useState('');
  const [removed, setRemoved] = useState<ReaderBookmark | null>(null);
  const ids = useMemo(() => new Set(entries.map((entry) => entry.id)), [entries]);
  const refresh = useCallback(() => {
    try {
      const snapshot = readBookmarks(window.localStorage);
      setEntries(snapshot.entries);
      setUnreadable(snapshot.unreadable);
      setError('');
    } catch {
      setError('북마크 저장소에 접근할 수 없습니다. 브라우저의 사이트 저장 허용 설정을 확인해 주세요.');
    }
    setReady(true);
  }, []);
  useEffect(() => {
    const frame = window.requestAnimationFrame(refresh);
    const update = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(BOOKMARK_PREFIX)) refresh();
    };
    window.addEventListener('storage', update);
    window.addEventListener(BOOKMARK_EVENT, refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('storage', update);
      window.removeEventListener(BOOKMARK_EVENT, refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [refresh]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => { setNotice(''); setRemoved(null); }, 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const changed = () => window.dispatchEvent(new Event(BOOKMARK_EVENT));
  const remove = (target: BookmarkTarget) => {
    try {
      const entry = removeBookmark(window.localStorage, target);
      changed();
      setRemoved(entry ?? null);
      setNotice(entry ? '북마크를 해제했습니다.' : '이미 해제된 북마크입니다.');
    } catch { setError('북마크를 해제하지 못했습니다. 기존 북마크는 유지됩니다.'); }
  };
  const toggle = (draft: BookmarkDraft) => {
    if (!ready) return;
    if (ids.has(bookmarkId(draft.target))) { remove(draft.target); return; }
    try {
      saveBookmark(window.localStorage, draft);
      changed();
      setRemoved(null);
      setNotice('통합 북마크에 저장했습니다.');
    } catch { setError('북마크를 저장하지 못했습니다. 저장 공간과 사이트 저장 허용 설정을 확인해 주세요.'); }
  };
  const undo = () => {
    if (!removed) return;
    try {
      saveBookmark(window.localStorage, removed, removed.createdAt);
      changed();
      setRemoved(null);
      setNotice('북마크를 복원했습니다.');
    } catch { setError('북마크를 복원하지 못했습니다. 다시 시도해 주세요.'); }
  };
  return { entries, ready, error, unreadable, notice, removed, refresh, toggle, remove, undo,
    has: (target: BookmarkTarget) => ids.has(bookmarkId(target)), dismiss: () => { setError(''); setNotice(''); } };
}
