"""Regression checks for the shared Korean-only EPUB exporter."""
from pathlib import Path
import sys
import unittest
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_epub import (NS, identifier, passage_ref, passage_url, render_ncx,
                        render_passage, split_blocks, xhtml)


class KoreanEpubTests(unittest.TestCase):
    def setUp(self):
        self.corpus = {"roman": False, "base": "https://superantichrist.github.io/aeneid-reader/"}
        self.passage = {"id": "ae-10-p004", "book": 10, "lineStart": "62b", "lineEnd": "65",
                        "korean": '말했다.\n“<이름> & 뜻을 보라.”', "latin": "ORIGINAL MUST NOT BE EXPORTED",
                        "notes": [{"label": "말", "text": "설명 & 문맥 <그대로>"}]}

    def test_supplementary_line_is_not_coerced_to_integer(self):
        self.assertTrue(passage_url(self.corpus["base"], self.passage, False).endswith("book=10&line=62b"))
        self.assertEqual(passage_ref(self.passage, False), "제10권 62b–65행")

    def test_only_korean_text_is_emitted_and_xml_is_escaped(self):
        block = render_passage(self.corpus, self.passage, 0)
        xml = xhtml("검사", block["body"] + block["notes"])
        tree = ET.fromstring(xml)
        paragraph = tree.find('.//x:p[@class="translation"]', NS)
        self.assertEqual("".join(paragraph.itertext()), self.passage["korean"])
        self.assertNotIn(self.passage["latin"], xml)
        self.assertEqual("".join(tree.find('.//x:p[@class="note-text"]', NS).itertext()), self.passage["notes"][0]["text"])

    def test_notes_have_bidirectional_targets(self):
        block = render_passage(self.corpus, self.passage, 4)
        tree = ET.fromstring(xhtml("검사", block["body"] + block["notes"]))
        ids = {e.attrib["id"] for e in tree.iter() if "id" in e.attrib}
        links = [e.attrib["href"][1:] for e in tree.findall('.//x:a', NS) if e.attrib["href"].startswith("#")]
        self.assertEqual(len(links), 2)
        self.assertTrue(all(link in ids for link in links))
        self.assertIn("[주 5]", block["body"])

    def test_chunking_keeps_every_passage_in_order(self):
        blocks = [{"bytes": size, "id": index} for index, size in enumerate([2, 4, 12, 2, 3])]
        chunks = split_blocks(blocks, limit=6)
        self.assertEqual([b for chunk in chunks for b in chunk], blocks)
        self.assertEqual([len(chunk) for chunk in chunks], [2, 1, 2])
        self.assertEqual(split_blocks([]), [[]])  # lost book keeps its place

    def test_ncx_shared_targets_share_play_order(self):
        nodes = [{"label": "작품", "href": "book.xhtml", "children": [
            {"label": "제1권", "href": "book.xhtml", "children": []}]}]
        tree = ET.fromstring(render_ncx(nodes, "검사", "urn:uuid:test"))
        points = tree.findall('.//{http://www.daisy.org/z3986/2005/ncx/}navPoint')
        self.assertEqual([p.attrib["playOrder"] for p in points], ["1", "1"])
        self.assertEqual(len({p.attrib["id"] for p in points}), 2)

    def test_undated_is_explicit_and_roman_link_keeps_lettered_chapter(self):
        corpus = {"roman": True, "base": "https://superantichrist.github.io/roman-history-reader/"}
        passage = {**self.passage, "sourceId": "polybius", "book": 7, "chapter": "14b", "sectionStart": "1",
                   "ref": "Polyb. 7.14b.1", "chronology": {"label": "연대 미상", "scope": "undated", "note": "문맥 소실"}}
        block = render_passage(corpus, passage, 0)
        self.assertIn("연대 미상 · 소실 문맥", block["body"])
        self.assertIn("[연대 설명]", block["body"])
        self.assertIn("chapter=14b", passage_url(corpus["base"], passage, True))

    def test_rejects_unsafe_ids_instead_of_silently_colliding(self):
        self.assertEqual(identifier("od-01-p001"), "p-od-01-p001")
        with self.assertRaises(ValueError):
            identifier('bad"onclick="')


if __name__ == "__main__":
    unittest.main()
