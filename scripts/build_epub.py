#!/usr/bin/env python3
"""Build and audit a Korean-only EPUB 3 from the reader's published JSON.

Python standard library only; no remote fetches, translations, or source-text
blocks. This same exporter is shared by the four independent reader repos.
"""

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
from html import escape
import json
import os
from pathlib import Path
import posixpath
import re
import subprocess
from urllib.parse import unquote, urlencode, urlsplit
import uuid
import xml.etree.ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo


VERSION = 1
MAX_DOCUMENT_BYTES = 190_000
NS = {"x": "http://www.w3.org/1999/xhtml", "opf": "http://www.idpf.org/2007/opf"}
CONFIG = {
    "roman-history-reader": ("로마사 독서판", "리비우스 · 익명 요약자 · 폴리비오스"),
    "iliad-reader": ("일리아스", "호메로스"),
    "odyssey-reader": ("오디세이아", "호메로스"),
    "aeneid-reader": ("아이네이스", "푸블리우스 베르길리우스 마로"),
}
SCOPES = {
    "narrative": "현재 서술", "background": "회고·배경", "overview": "기간 개관",
    "composition": "저술 시기", "context": "문맥상 시기", "mixed": "복수 연대",
    "atemporal": "논설·전승·지리", "undated": "소실 문맥",
}
CSS = """@charset "UTF-8";
body { font-family: serif; line-height: 1.8; margin: 1em auto; padding: 0 .6em; max-width: 38em; }
h1, h2, h3 { line-height: 1.45; font-weight: bold; page-break-after: avoid; }
h1 { font-size: 1.65em; margin: 1em 0 .5em; }
h2 { font-size: 1.25em; margin: 1.7em 0 .65em; }
h3 { font-size: 1.05em; margin: 1.3em 0 .4em; }
p { margin: .6em 0; widows: 2; orphans: 2; }
a { color: inherit; text-decoration: underline; overflow-wrap: anywhere; }
article.passage { margin: 0 0 1.45em; }
.translation, .note-text, .reference-text { white-space: pre-line; text-align: left; }
.passage-meta { font-family: sans-serif; font-size: .72em; line-height: 1.7; margin: .7em 0 .15em; }
.passage-meta a { margin-right: .7em; }
.chronology { font-family: sans-serif; font-size: .76em; margin: .1em 0 .3em; }
.chronology-note { font-size: .88em; }
.translation { margin-top: .25em; }
.subtitle, .book-meta, .edition { font-family: sans-serif; font-size: .86em; line-height: 1.65; }
.titlepage { text-align: center; padding: 3em 0 2em; }
.titlepage h1 { font-size: 2em; margin-top: 1.4em; }
.titlepage .rule { width: 3em; border: 0; border-top: 1px solid; margin: 1.5em auto; }
.notes { border-top: 1px solid; margin-top: 2em; padding-top: .5em; }
.notes aside { margin: 1em 0; font-size: .88em; }
.note-label { font-weight: bold; }
.note-back { font-family: sans-serif; font-size: .85em; }
nav ol { padding-left: 1.4em; }
nav li { margin: .35em 0; }
.source-id { font-family: monospace; font-size: .75em; overflow-wrap: anywhere; word-wrap: break-word; }
.source-entry { margin-bottom: 1.5em; }
"""


def text(value):
    return escape(str(value), quote=True)


def identifier(value):
    # Existing source IDs are ASCII. Reject rather than silently collide.
    value = "p-" + str(value)
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]*", value):
        raise ValueError(f"Unsafe source ID: {value}")
    return value


def xhtml(title, body, body_type="bodymatter"):
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" '
        'xmlns:epub="http://www.idpf.org/2007/ops" lang="ko" xml:lang="ko">'
        f'<head><title>{text(title)}</title><link rel="stylesheet" href="styles.css" /></head>'
        f'<body epub:type="{body_type}">{body}</body></html>'
    )


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def chapter_label(chapter):
    return {"pr": "서문", "per": "요약"}.get(str(chapter), f"제{chapter}장")


def passage_url(base, passage, roman):
    if roman:
        query = {"source": passage["sourceId"], "book": passage["book"],
                 "chapter": passage["chapter"], "section": passage["sectionStart"]}
    else:
        query = {"book": passage["book"], "line": passage["lineStart"]}
    return base + "?" + urlencode(query)


def passage_ref(passage, roman):
    if roman:
        return passage["ref"]
    start, end = str(passage["lineStart"]), str(passage["lineEnd"])
    return f'제{passage["book"]}권 {start}' + (f"–{end}" if start != end else "") + "행"


def load_corpus(repo):
    name = json.loads((repo / "package.json").read_text(encoding="utf-8"))["name"]
    if name not in CONFIG:
        raise ValueError(f"Unsupported reader: {name}")
    roman = name == "roman-history-reader"
    manifest = read_json(repo / "public/data/manifest.json")
    books, groups = [], []
    if roman:
        for collection in manifest["collections"]:
            group = {"id": collection["id"],
                     "title": collection["authorKo"] + " · " + collection["workTitleKo"]}
            groups.append(group)
            for volume in collection["volumes"]:
                book = read_json(repo / "public" / volume["path"])
                books.append({"key": f'{collection["id"]}-{book["book"]:02}',
                              "group": group["id"], "title": group["title"] + " · " + book["bookLabel"],
                              "book": book["book"], "label": book["bookLabel"], "data": book,
                              "passages": book["passages"]})
        source = manifest["sources"]
        reference = None
    else:
        groups.append({"id": name, "title": CONFIG[name][0]})
        for volume in manifest["books"]:
            number = int(volume["book"])
            book = read_json(repo / f"public/data/books/{number:02}.json")
            books.append({"key": f'book-{number:02}', "group": name,
                          "title": CONFIG[name][0] + " · " + book["labelKorean"],
                          "book": number, "label": book["labelKorean"], "data": book,
                          "passages": book["paragraphs"]})
        source = read_json(repo / "sources/source.json")
        reference = read_json(repo / "public/data/reference.json")
    passages = [p for b in books for p in b["passages"]]
    if not passages or any(not p.get("korean", "").strip() for p in passages):
        raise ValueError("Refusing to publish an EPUB with missing Korean translations")
    ids = [p["id"] for p in passages]
    if len(ids) != len(set(ids)):
        raise ValueError("Duplicate passage IDs")
    expected = manifest["stats"]["passages" if roman else "paragraphs"]
    if len(passages) != expected:
        raise ValueError("Manifest/body passage count mismatch")
    if roman and any(not p.get("chronology") for p in passages):
        raise ValueError("Complete chronology before exporting Roman history")
    return {"name": name, "roman": roman, "title": CONFIG[name][0], "author": CONFIG[name][1],
            "base": f"https://superantichrist.github.io/{name}/", "manifest": manifest,
            "books": books, "groups": groups, "passages": passages, "source": source,
            "reference": reference}


def modified_date(repo):
    epoch = os.environ.get("SOURCE_DATE_EPOCH")
    if epoch is None:
        result = subprocess.run(["git", "log", "-1", "--format=%ct"], cwd=repo,
                                capture_output=True, text=True, check=True)
        epoch = result.stdout.strip()
    return datetime.fromtimestamp(int(epoch), timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def render_passage(corpus, p, note_start):
    pid = identifier(p["id"])
    ref = passage_ref(p, corpus["roman"])
    url = passage_url(corpus["base"], p, corpus["roman"])
    meta = f'<a class="source-link" href="{text(url)}">{text(ref)} · 원문 대조 ↗</a>'
    notes = []
    for index, note in enumerate(p.get("notes", []), 1):
        nid = f"{pid}-note-{index}"
        rid = nid + "-ref"
        number = note_start + index
        meta += f'<a epub:type="noteref" role="doc-noteref" id="{rid}" href="#{nid}">[주 {number}]</a>'
        label = note.get("label") or "주석"
        line = f' · {note["line"]}행' if note.get("line") else ""
        notes.append(
            f'<aside epub:type="footnote" role="doc-footnote" id="{nid}">'
            f'<p class="note-label">주 {number} · {text(ref + line)} · {text(label)}</p>'
            f'<p class="note-text" data-passage="{text(p["id"])}" data-index="{index}">{text(note["text"])}</p>'
            f'<p class="note-back"><a href="#{rid}">본문으로 돌아가기 ↑</a></p></aside>'
        )
    chrono = p.get("chronology")
    date_html = ""
    if chrono:
        date_html = f'<p class="chronology">{text(chrono["label"])} · {text(SCOPES[chrono["scope"]])}'
        if chrono.get("note"):
            nid, rid = pid + "-date", pid + "-date-ref"
            date_html += f' <a epub:type="noteref" role="doc-noteref" id="{rid}" href="#{nid}">[연대 설명]</a>'
            notes.append(
                f'<aside epub:type="footnote" role="doc-footnote" id="{nid}">'
                f'<p class="note-label">{text(ref)} · 연대 설명</p>'
                f'<p class="chronology-note">{text(chrono["note"])}</p>'
                f'<p class="note-back"><a href="#{rid}">본문으로 돌아가기 ↑</a></p></aside>'
            )
        date_html += "</p>"
    block = (f'<article class="passage" id="{pid}"><p class="passage-meta">{meta}</p>{date_html}'
             f'<p class="translation">{text(p["korean"])}</p></article>')
    return {"passage": p, "body": block, "notes": "".join(notes),
            "bytes": len((block + "".join(notes)).encode("utf-8")) + 300}


def split_blocks(blocks, limit=MAX_DOCUMENT_BYTES):
    chunks, chunk, size = [], [], 0
    for block in blocks:
        if chunk and size + block["bytes"] > limit:
            chunks.append(chunk)
            chunk, size = [], 0
        chunk.append(block)
        size += block["bytes"]
    if chunk or not chunks:
        chunks.append(chunk)
    return chunks


def render_books(corpus):
    docs, toc, targets = {}, [], {}
    for group in corpus["groups"]:
        group_node = {"label": group["title"], "href": "", "children": []}
        for book in (b for b in corpus["books"] if b["group"] == group["id"]):
            blocks, note_count = [], 0
            for p in book["passages"]:
                blocks.append(render_passage(corpus, p, note_count))
                note_count += len(p.get("notes", []))
            chunks = split_blocks(blocks)
            book_node = {"label": book["label"], "href": "", "children": []}
            seen_chapters = set()
            for index, chunk in enumerate(chunks, 1):
                filename = f'{book["key"]}-{index:02}.xhtml'
                if not book_node["href"]:
                    book_node["href"] = filename
                suffix = f" · {index}/{len(chunks)}" if len(chunks) > 1 else ""
                content = f'<section epub:type="chapter"><h1>{text(book["title"] + suffix)}</h1>'
                if corpus["roman"]:
                    info = " · ".join(filter(None, [book["data"].get("preservationLabel"), book["data"].get("periodLabel")]))
                    content += f'<p class="book-meta">{text(info)}</p>'
                if not chunk:
                    content += '<p>수록한 판본에 이 권의 본문이 전하지 않습니다. 번역 누락이 아닙니다.</p>'
                last_chapter = None
                for block in chunk:
                    p = block["passage"]
                    href = filename + "#" + identifier(p["id"])
                    targets[p["id"]] = href
                    if corpus["roman"]:
                        chapter = str(p["chapter"])
                        if chapter != last_chapter:
                            content += f'<h2>{text(chapter_label(chapter))}</h2>'
                            last_chapter = chapter
                        for chapter in p.get("chapterRefs", [p["chapter"]]):
                            chapter = str(chapter)
                            if chapter not in seen_chapters:
                                seen_chapters.add(chapter)
                                book_node["children"].append({"label": chapter_label(chapter), "href": href, "children": []})
                    content += block["body"]
                notes = "".join(block["notes"] for block in chunk)
                if notes:
                    content += f'<section class="notes" epub:type="footnotes"><h2>주석</h2>{notes}</section>'
                content += "</section>"
                docs[filename] = xhtml(book["title"] + suffix, content)
                if not corpus["roman"] and len(chunks) > 1 and chunk:
                    first, last = chunk[0]["passage"], chunk[-1]["passage"]
                    book_node["children"].append({"label": f'{first["lineStart"]}–{last["lineEnd"]}행',
                                                  "href": filename, "children": []})
            group_node["children"].append(book_node)
        group_node["href"] = group_node["children"][0]["href"]
        toc.append(group_node)
    return docs, toc, targets


def render_reference(corpus, targets):
    if not corpus["reference"]:
        return "", []
    body = '<h1>읽기 길잡이</h1><p>사이트의 용어·인물·지명·판본 안내를 함께 수록했습니다.</p>'
    nodes = []
    by_line = {(p["book"], str(line)): targets[p["id"]]
               for p in corpus["passages"] for line in p["lineRefs"]}
    for key, section in corpus["reference"]["sections"].items():
        if not section["entries"]:
            continue
        sid = "ref-" + key
        nodes.append({"label": section["title"], "href": "reference.xhtml#" + sid, "children": []})
        body += f'<section id="{sid}"><h2>{text(section["title"])}</h2><p>{text(section["description"])}</p>'
        for entry in section["entries"]:
            body += f'<section><h3>{text(entry.get("nameKo") or entry["title"])}</h3>'
            for field in ["role", "kind", "scope", "status", "summary", "details"]:
                if entry.get(field):
                    body += f'<p class="reference-text">{text(entry[field])}</p>'
            for ref in entry.get("refs", []):
                label = f'제{ref["book"]}권 {ref["line"]}행' + (" · " + ref["label"] if ref.get("label") else "")
                href = by_line.get((ref["book"], str(ref["line"])))
                if not href:
                    raise ValueError(f"Appendix points to absent line: {label}")
                body += f'<p><a href="{text(href)}">{text(label)}</a></p>'
            for source in entry.get("sources", []):
                body += f'<p class="edition"><a href="{text(source["url"])}">{text(source["label"])}</a></p>'
            body += "</section>"
        body += "</section>"
    return xhtml("읽기 길잡이", body, "backmatter"), nodes


def render_front(corpus, modified):
    count = len(corpus["passages"])
    body = (f'<section class="titlepage" epub:type="titlepage"><p>고전 독서판</p><h1>{text(corpus["title"])}</h1>'
            f'<hr class="rule" /><p>{text(corpus["author"])}</p><p class="subtitle">한국어 번역 전용 · 출전과 주석</p>'
            f'<p class="edition">{modified[:10]} · {count:,}개 문단</p></section>'
            '<section id="guide"><h2>이 책 읽는 법</h2>'
            '<p>사이트에서 현재 제공하는 한국어 번역을 문단 순서 그대로 수록했습니다. '
            '그리스어·라틴어 원문 본문은 싣지 않았습니다. 각 문단 위의 출전 번호와 ‘원문 대조’를 '
            '누르면 해당 사이트의 같은 위치가 열립니다. 원문 대조에는 인터넷 연결이 필요합니다.</p>'
            '<p>권별 목차와 문단의 출전 번호로 위치를 찾을 수 있습니다. 주 번호를 누르면 주석으로, '
            '‘본문으로 돌아가기’를 누르면 읽던 위치로 이동합니다. 전자책 앱에 따라 주석이 팝업으로 열릴 수도 있습니다. '
            '설명에 필요한 원어 용어는 기존 주석 안에 보존했습니다.</p>'
            '<p>글자 크기·글꼴·배경색은 전자책 앱에서 조절할 수 있습니다. 사이트의 북마크와 전자책 앱의 '
            '독서 위치는 서로 동기화되지 않습니다. 사이트에서 번역을 수정하면 이후 내려받는 EPUB에 반영되며, '
            '이미 내려받은 파일은 자동으로 갱신되지 않습니다.</p>')
    if corpus["roman"]:
        body += ('<h2>수록 범위와 연대</h2><ul>'
                 '<li>리비우스 《로마사》: 현전하는 제1–10권과 제21–45권</li>'
                 '<li>익명 요약자의 《페리오카이》: 사이트에 수록된 제11–20권과 제46–52권</li>'
                 '<li>폴리비오스 《역사》: 제1–39권의 현전 본문·단편. 제17권은 본문 소실 안내만 수록</li></ul>'
                 '<p>이는 서로 다른 사료 세 편을 묶은 독서판이지, 소실된 고대 저작 전체를 복원한 책은 아닙니다. '
                 '사료를 합쳐 새 문장을 만들지 않고, 작품·권 순으로 각각 보존했습니다. '
                 '페리오카이 출전의 마지막 숫자는 이 사이트가 붙인 문장 번호이며, 다른 판본의 절 번호와 다를 수 있습니다.</p>'
                 f'<p>{text(corpus["manifest"]["chronology"]["method"])}</p>'
                 '<p>연대 옆의 ‘현재 서술’, ‘회고·배경’, ‘기간 개관’ 등을 함께 읽으십시오. '
                 '‘단일 연도 없음’과 ‘연대 미상’은 의도적인 구분이며, 연도를 임의로 채운 것이 아닙니다. '
                 '지형 그림 등 시각 보조 자료는 원문 대조 링크로 연결되는 사이트에서 볼 수 있습니다.</p>')
    else:
        body += ('<h2>수록 범위</h2><p>사이트에 수록한 전 권의 한국어 번역과 문단별 주석을 모두 담았습니다. '
                 '고정 판본의 행 번호와 문단 구분을 유지하므로, 판본에 존재하는 행 번호 공백이나 보충 행도 '
                 '임의로 다시 매기지 않습니다. 자세한 판본 정보는 책 뒤의 ‘읽기 길잡이’와 ‘판본과 이용 조건’에 있습니다.</p>')
    statuses = Counter(p.get("translationStatus", "unspecified") for p in corpus["passages"])
    labels = {"first-pass": "1차 번역", "reviewed": "감수 표시", "unspecified": "상태 미표기"}
    status_text = " · ".join(f"{labels.get(k, k)} {v:,}개" for k, v in sorted(statuses.items()))
    body += (f'<h2>번역 판본</h2><p>{text(status_text)}. 이는 사이트 데이터의 편집 상태를 그대로 옮긴 것입니다. '
             'EPUB 제작 자체가 새로운 전체 감수를 뜻하지는 않습니다. 현대 출판사의 번역을 복제한 판본이 아닙니다.</p>'
             f'<p><a href="{text(corpus["base"])}">공개 독서 사이트 열기 ↗</a></p></section>')
    return xhtml(corpus["title"] + " · 안내", body, "frontmatter")


def render_credits(corpus, digest, modified):
    body = f'<h1>판본과 이용 조건</h1><p>한국어 번역·독서판: superantichrist 프로젝트 · {modified[:10]}</p>'
    if corpus["roman"]:
        body += ('<p>한국어 번역은 프로젝트에서 고대 원문을 바탕으로 새로 작성한 별도 저작물입니다. '
                 '프로젝트의 기존 이용 조건에 따라 명시적 허락 없이 상업 출판 번역으로 재배포할 수 없습니다. '
                 '원문 데이터에는 각각의 PerseusDL 저장소 이용 조건이 적용됩니다.</p>')
        sources = corpus["source"]["sources"]
    else:
        body += ('<p>이 프로젝트의 한국어 직역과 원문 기반 데이터는 '
                 '<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>으로 제공합니다. '
                 '재사용할 때 프로젝트와 원문 출처를 밝히고, 변경 사실을 표시하며, 같은 라이선스로 공유해야 합니다.</p>')
        sources = [corpus["source"]]
    body += (f'<p><a href="https://github.com/superantichrist/{corpus["name"]}">프로젝트 저장소와 이용 조건 ↗</a></p>'
             '<h2>번역의 바탕이 된 원문 판본</h2>')
    for source in sources:
        url = source.get("sourceUrl") or source["url"]
        sha = source.get("sourceSha256") or source.get("sha256", "")
        body += (f'<section class="source-entry"><h3>{text(source.get("id", corpus["title"]))}</h3>'
                 f'<p>{text(source["edition"])}</p><p><a href="{text(url)}">고정 원문 데이터 ↗</a></p>'
                 f'<p class="source-id">{text(source["urn"])}</p><p class="source-id">SHA-256: {sha}</p></section>')
    if corpus["roman"]:
        body += '<h2>연대 대조 자료</h2><p>다음 자료는 연대 편집의 근거이며 번역문을 복제한 출처 목록이 아닙니다.</p><ul>'
        for source in corpus["manifest"]["chronology"]["sources"].values():
            body += f'<li><a href="{text(source["url"])}">{text(source["title"])}</a></li>'
        body += '</ul>'
    body += f'<h2>전자책 식별 정보</h2><p class="source-id">데이터 SHA-256: {digest}</p>'
    return xhtml("판본과 이용 조건", body, "backmatter")


def toc_list(nodes):
    return '<ol>' + ''.join(
        f'<li><a href="{text(n["href"])}">{text(n["label"])}</a>' +
        (toc_list(n["children"]) if n["children"] else "") + '</li>' for n in nodes
    ) + '</ol>'


def render_ncx(nodes, title, uid):
    counter = 0
    orders = {}
    def walk(entries):
        nonlocal counter
        result = ""
        for entry in entries:
            counter += 1
            # A collection and its first book can share the same destination.
            # NCX requires equal playOrder values for equal destinations.
            order = orders.setdefault(entry["href"], len(orders) + 1)
            result += (f'<navPoint id="nav-{counter}" playOrder="{order}"><navLabel><text>{text(entry["label"])}</text></navLabel>'
                       f'<content src="{text(entry["href"])}" />{walk(entry["children"])}</navPoint>')
        return result
    return ('<?xml version="1.0" encoding="utf-8"?>'
            '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="ko">'
            f'<head><meta name="dtb:uid" content="{uid}" /><meta name="dtb:depth" content="3" />'
            '<meta name="dtb:totalPageCount" content="0" /><meta name="dtb:maxPageNumber" content="0" /></head>'
            f'<docTitle><text>{text(title)}</text></docTitle><navMap>{walk(nodes)}</navMap></ncx>')


def make_package(corpus, docs, uid, modified):
    items, spine = [], []
    for index, filename in enumerate(docs):
        ext = filename.rsplit(".", 1)[-1]
        media = {"xhtml": "application/xhtml+xml", "css": "text/css", "ncx": "application/x-dtbncx+xml"}[ext]
        item_id = "ncx" if ext == "ncx" else f"item-{index}"
        props = ' properties="nav"' if filename == "nav.xhtml" else ""
        items.append(f'<item id="{item_id}" href="{filename}" media-type="{media}"{props} />')
        if ext == "xhtml":
            # The large Roman TOC is available from the app's Contents control
            # without putting hundreds of chapter links before the reading text.
            linear = ' linear="no"' if filename == "nav.xhtml" else ""
            spine.append(f'<itemref idref="{item_id}"{linear} />')
    rights = "프로젝트 이용 조건 참조" if corpus["roman"] else "CC BY-SA 4.0"
    return ('<?xml version="1.0" encoding="utf-8"?>'
            '<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" '
            'version="3.0" unique-identifier="book-id" xml:lang="ko">'
            f'<metadata><dc:identifier id="book-id">{uid}</dc:identifier><dc:title>{text(corpus["title"])} · 한국어 번역</dc:title>'
            f'<dc:creator>{text(corpus["author"])}</dc:creator><dc:contributor>superantichrist 프로젝트 · 한국어 번역과 편집</dc:contributor>'
            '<dc:language>ko</dc:language><dc:publisher>superantichrist</dc:publisher>'
            f'<dc:source>{text(corpus["base"])}</dc:source><dc:rights>{rights}</dc:rights>'
            f'<dc:date>{modified[:10]}</dc:date><meta property="dcterms:modified">{modified}</meta>'
            '<meta property="rendition:layout">reflowable</meta>'
            '<meta property="schema:accessMode">textual</meta><meta property="schema:accessModeSufficient">textual</meta>'
            '<meta property="schema:accessibilityFeature">tableOfContents</meta>'
            '<meta property="schema:accessibilityFeature">structuralNavigation</meta>'
            '<meta property="schema:accessibilityHazard">none</meta>'
            '</metadata><manifest>' + ''.join(items) + '</manifest><spine toc="ncx">' + ''.join(spine) + '</spine></package>')


def validate_epub(path, corpus):
    with ZipFile(path) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names)), "Duplicate ZIP entries"
        assert names[0] == "mimetype" and archive.getinfo("mimetype").compress_type == ZIP_STORED
        assert archive.read("mimetype") == b"application/epub+zip"
        assert archive.testzip() is None
        trees = {name: ET.fromstring(archive.read(name)) for name in names if name.endswith((".xhtml", ".opf", ".ncx", ".xml"))}
        id_maps = {}
        for name, tree in trees.items():
            ids = [e.attrib["id"] for e in tree.iter() if "id" in e.attrib]
            assert len(ids) == len(set(ids)), f"Duplicate XHTML ID: {name}"
            id_maps[name] = set(ids)
        for name, tree in trees.items():
            for element in tree.iter():
                for attr in ("href", "src"):
                    if attr not in element.attrib:
                        continue
                    link = urlsplit(element.attrib[attr])
                    if link.scheme:
                        assert link.scheme in {"https", "http"}, "Unexpected external scheme"
                        continue
                    target = posixpath.normpath(posixpath.join(posixpath.dirname(name), unquote(link.path))) if link.path else name
                    assert target in names, f"Broken resource: {name} -> {target}"
                    if link.fragment:
                        assert unquote(link.fragment) in id_maps[target], f"Broken anchor: {name} -> {element.attrib[attr]}"
        package = trees["OEBPS/package.opf"]
        manifest_items = {e.attrib["id"]: e.attrib["href"] for e in package.findall("opf:manifest/opf:item", NS)}
        actual, notes, originals, dates = [], {}, 0, 0
        for item in package.findall("opf:spine/opf:itemref", NS):
            tree = trees["OEBPS/" + manifest_items[item.attrib["idref"]]]
            for article in tree.findall('.//x:article[@class="passage"]', NS):
                translation = article.find('x:p[@class="translation"]', NS)
                actual.append((article.attrib["id"], "".join(translation.itertext()),
                               article.find('.//x:a[@class="source-link"]', NS).attrib["href"]))
                dates += len(article.findall('x:p[@class="chronology"]', NS))
            for note in tree.findall('.//x:p[@class="note-text"]', NS):
                key = (note.attrib["data-passage"], int(note.attrib["data-index"]))
                assert key not in notes, "Duplicate note"
                notes[key] = "".join(note.itertext())
            originals += len(tree.findall('.//*[@class="original"]'))
            assert tree.find('.//x:script', NS) is None, "EPUB must work without scripts"
        expected = [(identifier(p["id"]), p["korean"], passage_url(corpus["base"], p, corpus["roman"])) for p in corpus["passages"]]
        assert actual == expected, "Korean passage/order/site-link mismatch"
        expected_notes = {(p["id"], i): n["text"] for p in corpus["passages"] for i, n in enumerate(p.get("notes", []), 1)}
        assert notes == expected_notes, "Dropped or altered footnotes"
        assert not originals, "Original-language passage blocks are forbidden"
        if corpus["roman"]:
            assert dates == len(expected), "Chronology lost in EPUB"
        assert set(names) == {"mimetype", "META-INF/container.xml", "OEBPS/package.opf"} | {"OEBPS/" + v for v in manifest_items.values()}
        return {"passages": len(actual), "notes": len(notes), "chronologyLabels": dates,
                "originalPassageBlocks": originals, "internalLinksValid": True,
                "koreanAndNotesMatchSource": True, "xhtmlDocuments": sum(n.endswith(".xhtml") for n in names)}


def build(repo, output=None):
    corpus = load_corpus(repo)
    modified = modified_date(repo)
    # Fingerprint only publication inputs, never bundle the original JSON.
    exported = {"version": VERSION, "name": corpus["name"], "source": corpus["source"],
                "reference": corpus["reference"], "chronology": corpus["manifest"].get("chronology"),
                "books": [{"title": b["title"], "key": b["key"],
                           "metadata": {k: b["data"][k] for k in ("sourceKind", "preservationLabel", "periodLabel", "lineCount", "lineNumberGaps", "supplementaryLineRefs") if k in b["data"]},
                           "passages": [
                    {k: p[k] for k in ("id", "korean", "notes", "translationStatus", "chronology", "ref", "book", "sourceId", "chapter", "chapterRefs", "sectionStart", "sectionRefs", "lineStart", "lineEnd", "lineRefs") if k in p}
                    for p in b["passages"]]} for b in corpus["books"]]}
    digest = hashlib.sha256(json.dumps(exported, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    uid = "urn:uuid:" + str(uuid.uuid5(uuid.NAMESPACE_URL, corpus["base"] + "#ko-" + digest))
    body_docs, book_toc, targets = render_books(corpus)
    appendix, appendix_toc = render_reference(corpus, targets)
    toc = [{"label": "이 책 읽는 법", "href": "front.xhtml#guide", "children": []}]
    toc.extend(book_toc if corpus["roman"] else book_toc[0]["children"])
    if appendix:
        toc.append({"label": "읽기 길잡이", "href": "reference.xhtml", "children": appendix_toc})
    toc.append({"label": "판본과 이용 조건", "href": "credits.xhtml", "children": []})
    first_body = next(iter(body_docs))
    nav = ('<nav epub:type="toc" id="toc" role="doc-toc"><h1>목차</h1>' + toc_list(toc) + '</nav>'
           '<nav epub:type="landmarks" hidden="hidden"><h2>주요 위치</h2><ol>'
           '<li><a epub:type="titlepage" href="front.xhtml">표제지</a></li>'
           f'<li><a epub:type="bodymatter" href="{first_body}">본문</a></li>'
           '<li><a epub:type="toc" href="nav.xhtml#toc">목차</a></li></ol></nav>')
    docs = {"styles.css": CSS, "front.xhtml": render_front(corpus, modified), "nav.xhtml": xhtml("목차", nav)}
    docs.update(body_docs)
    if appendix:
        docs["reference.xhtml"] = appendix
    docs["credits.xhtml"] = render_credits(corpus, digest, modified)
    docs["toc.ncx"] = render_ncx(toc, corpus["title"], uid)
    package = make_package(corpus, docs, uid, modified)
    container = ('<?xml version="1.0" encoding="utf-8"?><container version="1.0" '
                 'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
                 '<rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml" />'
                 '</rootfiles></container>')
    output = output or repo / "public/downloads/reader.epub"
    output.parent.mkdir(parents=True, exist_ok=True)
    # Fixed entry timestamps make builds with identical inputs reproducible.
    with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name, content in [("mimetype", "application/epub+zip"), ("META-INF/container.xml", container),
                              ("OEBPS/package.opf", package), *[("OEBPS/" + n, value) for n, value in docs.items()]]:
            info = ZipInfo(name, (2000, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_STORED if name == "mimetype" else ZIP_DEFLATED
            archive.writestr(info, content.encode("utf-8"))
    report = validate_epub(output, corpus)
    report.update({"schemaVersion": 1, "title": corpus["title"], "language": "ko", "format": "EPUB 3",
                   "path": "downloads/reader.epub", "site": corpus["base"], "snapshotDate": modified,
                   "dataSha256": digest, "sha256": hashlib.sha256(output.read_bytes()).hexdigest(),
                   "bytes": output.stat().st_size, "books": len(corpus["books"]),
                   "translationStatus": dict(Counter(p.get("translationStatus", "unspecified") for p in corpus["passages"]))})
    (output.parent / "epub-manifest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"file": str(output), **report}, ensure_ascii=False, indent=2))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    build(args.repo.resolve(), args.output.resolve() if args.output else None)
