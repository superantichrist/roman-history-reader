import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from build_data import chronology_location, passage_chronology, validate_chronology
from chronology_supplement import expand_selector


class ChronologyTests(unittest.TestCase):
    def test_configuration_validates(self):
        validate_chronology()

    def test_lettered_fragments_do_not_inherit_numeric_chapter(self):
        self.assertEqual(expand_selector('10-11,11a,11b'), ['10','11','11a','11b'])
        self.assertLess(chronology_location('11.9999'), chronology_location('11a.1'))
        self.assertEqual(passage_chronology('polybius',6,['11a.1'])['scope'],'atemporal')
        self.assertEqual(passage_chronology('polybius',6,['11.1'])['scope'],'overview')

    def test_dates_do_not_spill_between_books(self):
        self.assertIsNone(passage_chronology('polybius',17,['1.1']))
        self.assertEqual(passage_chronology('polybius',3,['115.1'])['yearStartBce'],216)
        self.assertEqual(passage_chronology('polybius',4,['3.1'])['yearStartBce'],221)

    def test_retrospective_and_undated_are_explicit(self):
        self.assertEqual(passage_chronology('polybius',5,['88.1'])['yearStartBce'],226)
        self.assertEqual(passage_chronology('polybius',5,['88.1'])['scope'],'background')
        self.assertEqual(passage_chronology('polybius',34,['10.1'])['certainty'],'not-applicable')
        self.assertIsNone(passage_chronology('polybius',34,['10.1'])['yearStartBce'])
        self.assertEqual(passage_chronology('polybius',7,['14b.1'])['certainty'],'unknown')

    def test_boundaries_and_anomalous_tei_label(self):
        result = passage_chronology('polybius',3,['105.9','106.1'])
        self.assertEqual((result['yearStartBce'],result['yearEndBce']),(217,216))
        self.assertEqual(passage_chronology('polybius',13,['10.d5'])['scope'],'atemporal')
        self.assertIsNone(passage_chronology('polybius',3,['118.1','999.1']))

    def test_all_published_passages_have_classified_chronology(self):
        counts = {}
        for file in sorted((ROOT/'public/data/books').rglob('*.json')):
            book = json.loads(file.read_text(encoding='utf-8'))
            for p in book['passages']:
                c = p.get('chronology')
                self.assertIsNotNone(c,p['id'])
                counts[p['sourceId']] = counts.get(p['sourceId'],0)+1
                if c['yearStartBce'] is None:
                    self.assertIn(c['certainty'],['not-applicable','unknown'])
                else:
                    self.assertGreaterEqual(c['yearStartBce'],c['yearEndBce'])
                    self.assertGreater(c['yearEndBce'],0)
                self.assertTrue(c['sourceIds'])
        self.assertEqual(counts,{'livy':6310,'periochae':218,'polybius':3767})


if __name__ == '__main__':
    unittest.main()
