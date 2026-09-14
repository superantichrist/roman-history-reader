"""Compile the reviewed chapter/sentence chronology map into bounded rules.

No network access and no forward-filling across books or lettered fragments.
The map records narrative dates separately from retrospective/atemporal prose.
"""
from __future__ import annotations

import re
from typing import Any


def expand_selector(selector: str) -> list[str]:
    result = []
    for item in selector.split(','):
        if '-' not in item:
            if not re.fullmatch(r'\d+[a-z]?', item):
                raise ValueError(f'Invalid chronology selector: {item}')
            result.append(item)
            continue
        first, last = item.split('-')
        if first.isdigit() and last.isdigit():
            if int(first) > int(last):
                raise ValueError(f'Reversed chronology selector: {item}')
            result.extend(str(n) for n in range(int(first), int(last) + 1))
            continue
        a = re.fullmatch(r'(\d+)([a-z])', first)
        b = re.fullmatch(r'(\d+)([a-z])', last)
        if not a or not b or a[1] != b[1] or a[2] > b[2]:
            raise ValueError(f'Invalid lettered chronology selector: {item}')
        result.extend(a[1] + chr(n) for n in range(ord(a[2]), ord(b[2]) + 1))
    if len(result) != len(set(result)):
        raise ValueError(f'Repeated chronology selector: {selector}')
    return result


def compile_supplement(payload: dict[str, Any]) -> list[dict[str, Any]]:
    rules = []
    for source_id in ('polybius', 'periochae'):
        for book_text, rows in payload[source_id].items():
            book = int(book_text)
            source_ids = (
                ['attalus-polybius', 'polybius-greek-context', 'polybius-shuckburgh']
                if source_id == 'polybius'
                else [f'livius-periochae-{ "16-20" if book <= 20 else "46-50" if book <= 50 else "51-55" }']
            )
            for row in rows:
                selector, years, scope, *notes = row
                if years is None:
                    if scope not in {'atemporal', 'undated'}:
                        raise ValueError(f'Missing year without explicit classification: {row}')
                    start_year = end_year = None
                    certainty = 'not-applicable' if scope == 'atemporal' else 'unknown'
                elif isinstance(years, int):
                    start_year = end_year = years
                    certainty = 'exact'
                else:
                    start_year, end_year = years
                    certainty = 'range' if scope == 'overview' else 'approximate'
                sources = list(source_ids)
                if source_id == 'polybius' and book == 8 and selector == '24-34':
                    sources.append('attalus-213')
                if source_id == 'periochae' and book == 48 and selector == '8-10':
                    sources.append('attalus-152')
                explicit_locations = source_id == 'polybius' and '.' in selector
                parts = [selector] if explicit_locations else expand_selector(selector)
                for part in parts:
                    if explicit_locations:
                        start_location, end_location = part.split('-')
                        if not all(re.fullmatch(r'\d+[a-z]*\.\d+[a-z]*', x) for x in (start_location, end_location)):
                            raise ValueError(f'Invalid section range: {part}')
                    else:
                        start_location = f'{part}.1' if source_id == 'polybius' else f'per.{part}'
                        end_location = f'{part}.9999' if source_id == 'polybius' else f'per.{part}'
                    rules.append({
                        'sourceId': source_id, 'book': book,
                        'start': start_location,
                        'end': end_location,
                        'yearStartBce': start_year, 'yearEndBce': end_year,
                        'certainty': certainty, 'scope': scope, 'sources': sources,
                        'resolution': 'chapter' if source_id == 'polybius' and not explicit_locations else 'passage',
                        **({'note': notes[0]} if notes else {}),
                    })
    return rules
