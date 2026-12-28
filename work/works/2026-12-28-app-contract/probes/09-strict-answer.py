#!/usr/bin/env python3
"""python3 work/works/2026-12-28-app-contract/probes/09-strict-answer.py <каталог с vX.Y.Z.json>
Новое поле ответа безобидно, только если приложение лишнее срезает. Где в ответах договора объект строгий
(`v.strictObject`, `additionalProperties: false`), прежнее приложение на новом поле ответ не прочтёт (проба 01, случай 5а).
Входы — вывод consumers-dump.ts на каждый тег."""
import json, re, sys
from pathlib import Path


def strict(schema, path=''):
    if isinstance(schema, list):
        return [p for i, x in enumerate(schema) for p in strict(x, f'{path}[{i}]')]
    if not isinstance(schema, dict):
        return []
    own = [path] if schema.get('additionalProperties') is False else []
    return own + [p for k, x in schema.items() for p in strict(x, path if k in ('properties', 'items') else f'{path}.{k}')]


for f in sorted(Path(sys.argv[1]).glob('v*.json'), key=lambda f: tuple(map(int, re.findall(r'\d+', f.stem)))):
    doc = json.loads(f.read_text())
    rows = [f'{op}{p}' for m in doc.values() for op, uc in m['ops'].items() for p in strict(uc['output'])]
    print(f'{f.stem:8} строгих мест в ответах: {len(rows)}', '; '.join(rows))
