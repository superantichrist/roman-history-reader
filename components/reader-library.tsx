'use client';

import { Bookmark, BookMarked, Download, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { READER_SITES, bookmarkUrl, type BookmarkDraft, type ReaderSite } from '@/lib/bookmark-store';
import type { useBookmarks } from '@/lib/use-bookmarks';

type BookmarkController = ReturnType<typeof useBookmarks>;

export function BookmarkToggle({ draft, bookmarks, showLabel = false }: {
  draft: BookmarkDraft; bookmarks: BookmarkController; showLabel?: boolean;
}) {
  const saved = bookmarks.has(draft.target);
  return (
    <Button type="button" variant="ghost" size={showLabel ? 'sm' : 'icon-sm'}
      className="bookmark-toggle" aria-pressed={saved} disabled={!bookmarks.ready}
      aria-label={draft.reference + (saved ? ' 북마크 해제' : ' 북마크 저장')}
      title={saved ? '북마크 해제' : '북마크 저장'} onClick={() => bookmarks.toggle(draft)}>
      <Bookmark fill={saved ? 'currentColor' : 'none'} />
      {showLabel && <span>{saved ? '저장된 위치' : '현재 위치 저장'}</span>}
    </Button>
  );
}

export function ReaderLibrary({ site, bookmarks, current, open, onOpenChange }: {
  site: ReaderSite; bookmarks: BookmarkController; current?: BookmarkDraft;
  open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const [filter, setFilter] = useState<ReaderSite | 'all'>('all');
  const currentSite = READER_SITES.find((item) => item.id === site)!;
  const entries = bookmarks.entries.filter((entry) => filter === 'all' || entry.target.site === filter);
  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetTrigger render={<Button variant="outline" size="sm" className="library-trigger" aria-label="통합 서재와 북마크 열기" />}>
          <BookMarked /><span>통합 서재</span>
        </SheetTrigger>
        <SheetContent side="right" className="library-sheet">
          <SheetHeader>
            <SheetTitle>통합 서재</SheetTitle>
            <SheetDescription>네 사이트의 북마크를 이 브라우저에서 함께 보관합니다.</SheetDescription>
          </SheetHeader>
          <div className="library-tools">
            <nav className="reader-site-links" aria-label="네 사이트 간 이동">
              {READER_SITES.map((item) => (
                <a key={item.id} href={'https://superantichrist.github.io' + item.path}
                  aria-current={item.id === site ? 'page' : undefined}>{item.title}</a>
              ))}
            </nav>
            <div className="library-download">
              <a href={'https://superantichrist.github.io' + currentSite.path + 'downloads/reader.epub'}
                download={currentSite.id + '-korean.epub'} type="application/epub+zip">
                <Download /><span>{currentSite.title} 한국어 EPUB 내려받기</span>
              </a>
              <p>원문 제외 · 각주와 출전 · 사이트 원문 대조 링크 포함</p>
            </div>
            {current && <div className="bookmark-current">
              <div><span>현재 읽는 곳</span><strong>{current.title} · {current.reference}</strong></div>
              <BookmarkToggle draft={current} bookmarks={bookmarks} showLabel />
            </div>}
            <fieldset className="bookmark-filters">
              <legend className="sr-only">북마크 작품 선택</legend>
              {[{id: 'all' as const, title: '전체'}, ...READER_SITES].map((item) => (
                <button type="button" key={item.id} aria-pressed={filter === item.id}
                  onClick={() => setFilter(item.id)}>{item.title}</button>
              ))}
            </fieldset>
          </div>
          <div className="bookmark-list">
            <p className="bookmark-count">북마크 {entries.length}개</p>
            {bookmarks.error && <div className="bookmark-warning" role="alert">
              <p>{bookmarks.error}</p><Button variant="outline" size="sm" onClick={bookmarks.refresh}>다시 확인</Button>
            </div>}
            {bookmarks.unreadable > 0 && <p className="bookmark-warning">
              북마크 {bookmarks.unreadable}개의 형식을 읽지 못했습니다. 해당 데이터는 삭제하지 않고 보존했습니다.
            </p>}
            {!bookmarks.ready && <p>북마크를 불러오는 중…</p>}
            {bookmarks.ready && !bookmarks.error && entries.length === 0 && <p className="bookmark-empty">
              {filter === 'all' ? '저장한 북마크가 없습니다. 문단의 절 번호를 누르면 책갈피 버튼이 나옵니다.' : '이 작품에 저장한 북마크가 없습니다.'}
            </p>}
            {entries.map((entry) => (
              <article className="bookmark-entry" key={entry.id}>
                <a href={bookmarkUrl(entry.target)}>
                  <span>{entry.title}</span>
                  <strong>{entry.reference}</strong>
                  <p>{entry.excerpt}</p>
                </a>
                <Button variant="ghost" size="icon-sm" aria-label={entry.reference + ' 북마크 해제'}
                  onClick={() => bookmarks.remove(entry.target)}><Trash2 /></Button>
              </article>
            ))}
            <p className="bookmark-storage-note">이 기기·브라우저에 저장됩니다. 브라우저의 사이트 데이터를 삭제하면 북마크도 삭제됩니다. 다른 기기나 다른 이용자에게는 공유되지 않습니다.</p>
          </div>
        </SheetContent>
      </Sheet>
      {bookmarks.ready && (bookmarks.notice || bookmarks.error) && createPortal(<div className="bookmark-feedback">
        <output>{bookmarks.error || bookmarks.notice}</output>
        {bookmarks.removed && !bookmarks.error && <button type="button" onClick={bookmarks.undo}>되돌리기</button>}
        <button type="button" aria-label="북마크 알림 닫기" onClick={bookmarks.dismiss}><X /></button>
      </div>, document.body)}
    </>
  );
}
