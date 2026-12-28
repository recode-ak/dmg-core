#!/usr/bin/env python3
"""python3 work/works/2026-12-28-app-contract/probes/05-lagging-app.py <каталог с vX.Y.Z.json> [--each | --stands <версия приложения> | <версия приложения> <выпуск> [--no-trace]]
Приложение стоит на старой версии несколько выпусков: что из опасного новое, а что было уже в прошлом выпуске.
Новое = опасное(приложение → выпуск) − опасное(приложение → прошлый выпуск). 
Вычитать можно, только если прошлый выпуск сверял это приложение на этой версии; следа нет (--no-trace) — новое всё.
Входы — вывод consumers-dump.ts на каждый тег. Новые отказы не считаются опасными (решение 3)."""
import re, subprocess, sys
from pathlib import Path

root = Path(sys.argv[1])
diff = Path(__file__).with_name('consumers-diff.py')
tags = sorted((p.stem for p in root.glob('v*.json')), key=lambda t: tuple(map(int, re.findall(r'\d+', t))))


def danger(client, service):
    if client == service:
        return set(), 0
    out = subprocess.run([sys.executable, diff, root / f'{client}.json', root / f'{service}.json', '--full'], capture_output=True, text=True, check=True).stdout
    rows = {l.strip() for l in out.splitlines() if re.match(r'\s+(сразу|условно) \|', l)}
    soft = {r for r in rows if '| новый отказ |' in r or ' отказ ' in r.split(' | ')[2]}
    return rows - soft, len(soft)


if sys.argv[2:3] == ['--stands']:
    app = sys.argv[3]
    at = tags.index(app)
    print(f'приложение стоит на {app}; выпуск: новых / прежних')
    for prev, new in zip(tags[at:], tags[at + 1:]):
        before, _ = danger(app, prev)
        now, _ = danger(app, new)
        print(f'  {new:8} {len(now - before)}/{len(now & before)}')
elif len(sys.argv) > 3:
    app, new = sys.argv[2:4]
    prev = tags[tags.index(new) - 1]
    before = set() if '--no-trace' in sys.argv else danger(app, prev)[0]
    now, soft = danger(app, new)
    print(f'{app} → {new}, прошлый выпуск {prev}: новых {len(now - before)}, прежних {len(now & before)}, снято {len(before - now)}, новых отказов {soft}')
    for title, rows in (('новое', now - before), ('прежнее', now & before)):
        for r in sorted(rows):
            print(f'  {title}: {r}')
else:
    print('приложение отстаёт на 1, 2, 3 выпуска: новых / прежних опасных строк')
    for i, new in enumerate(tags[1:], 1):
        cells = []
        for lag in (1, 2, 3):
            if i - lag < 0:
                continue
            before, _ = danger(tags[i - lag], tags[i - 1])
            now, _ = danger(tags[i - lag], new)
            cells.append(f'{tags[i - lag]}: {len(now - before)}/{len(now & before)}')
        print(f'  {new:8}', '; '.join(cells))
    last = [danger(a, b) for a, b in zip(tags, tags[1:])]
    print(f'отстаёт на один: из {len(last)} выпусков с опасным {sum(bool(d) for d, _ in last)}, вместе с новыми отказами {sum(bool(d) or s > 0 for d, s in last)}')
