#!/usr/bin/env python3
"""python3 work/works/2026-12-28-app-contract/probes/consumers-diff.py <договор клиента>.json <договор сервиса>.json [--full]
Клиент на первом договоре зовёт сервис на втором. Входы — вывод consumers-dump.ts.
Рода: сразу — ломает любой вызов; условно — ломает, когда встретится значение или отказ;
тише — проходит, но смысл поля клиенту не виден или вход стал строже по длине; безобидно — новое, что клиент не зовёт и не видит.
Уточнения (check, partial_check) в JSON Schema не попадают — их перемен здесь не видно."""
import json, sys

client, service = (json.load(open(p)) for p in sys.argv[1:3])
full = '--full' in sys.argv
found = []


def add(sev, kind, where, what=''):
    found.append((sev, kind, where, what))


def variants(s):
    for k in ('anyOf', 'oneOf'):
        if k in s:
            return [y for x in s[k] for y in variants(x)]
    return [s]


def tags(s):
    return {k: v['const'] for k, v in s.get('properties', {}).items() if 'const' in v}


def values(s):
    if 'const' in s:
        return {json.dumps(s['const'])}
    if 'enum' in s:
        return {json.dumps(x) for x in s['enum']}
    return None


def fits(prod, cons, path, out, side):
    """Что пишет prod, прочтёт cons? side: 'вход' или 'ответ'."""
    pv, cv = variants(prod), variants(cons)
    if len(pv) > 1 or len(cv) > 1:
        for p in pv:
            tp = tags(p)
            same = [c for c in cv if tp and any(tags(c).get(k) == v for k, v in tp.items()) and all(tags(c).get(k, v) == v for k, v in tp.items())]
            if tp and not same and any(tags(c) for c in cv):
                out.append(('условно', 'новый вариант', path, json.dumps(tp, ensure_ascii=False)))
                continue
            best = None
            for c in same or cv:
                if not tp and p.get('type') != c.get('type') and c:
                    continue
                o = []
                fits(p, c, path + (f"<{'/'.join(map(str, tp.values()))}>" if tp else ''), o, side)
                if best is None or len(o) < len(best):
                    best = o
            if best is None:
                out.append(('условно', 'новый вариант', path, p.get('type', '?')))
            else:
                out.extend(best)
        return
    p, c = pv[0], cv[0]
    vp, vc = values(p), values(c)
    if vc is not None:
        extra = None if vp is None else vp - vc
        if vp is None:
            out.append(('условно', 'список стал открытым', path, ''))
        elif extra:
            out.append(('условно', 'новое значение списка', path, ', '.join(sorted(extra))))
        return
    if vp is None and p.get('type') != c.get('type') and c.get('type'):
        out.append(('сразу', 'другой тип', path, f"{p.get('type')} → {c.get('type')}"))
        return
    if c.get('type') == 'object':
        pp, cp = p.get('properties', {}), c.get('properties', {})
        pr, cr = set(p.get('required', [])), set(c.get('required', []))
        for k in sorted(cr - set(pp)):
            out.append(('сразу', 'нет обязательного поля', f'{path}.{k}', ''))
        for k in sorted((cr & set(pp)) - pr):
            out.append(('условно', 'поле стало необязательным' if side == 'ответ' else 'поле стало обязательным', f'{path}.{k}', ''))
        for k in sorted(set(pp) - set(cp)):
            if side == 'вход' and c.get('additionalProperties') is False:
                out.append(('условно' if k not in pr else 'сразу', 'лишнее поле входа', f'{path}.{k}', ''))
            elif side == 'ответ' and c.get('additionalProperties') is False:
                # v.strictObject у клиента лишнее поле не срезает, а отвергает весь ответ
                out.append(('сразу' if k in pr else 'условно', 'лишнее поле строгого ответа', f'{path}.{k}', ''))
            elif side == 'ответ':
                out.append(('безобидно', 'поле ответа клиенту не видно', f'{path}.{k}', ''))
        for k in sorted(set(cp) - set(pp) - cr):
            out.append(('безобидно' if side == 'вход' else 'тише', 'необязательного поля нет', f'{path}.{k}', ''))
        for k in sorted(set(pp) & set(cp)):
            fits(pp[k], cp[k], f'{path}.{k}', out, side)
    elif c.get('type') == 'array' and 'items' in c and 'items' in p:
        fits(p['items'], c['items'], path + '[]', out, side)
    for k, worse in (('minLength', lambda a, b: a < b), ('minimum', lambda a, b: a < b), ('minItems', lambda a, b: a < b), ('maxLength', lambda a, b: a > b), ('maximum', lambda a, b: a > b), ('maxItems', lambda a, b: a > b)):
        if k in c:
            a = p.get(k, float('-inf') if k.startswith('min') else float('inf'))
            if worse(a, c[k]):
                out.append(('тише', f'предел {k}', path, f'{a} → {c[k]}'))
    for k in ('format', 'pattern'):
        if k in c and p.get(k) != c[k]:
            out.append(('условно', k, path, f'{p.get(k)} → {c[k]}'))


for m in sorted(set(client) | set(service)):
    a, b = client.get(m, {}).get('ops', {}), service.get(m, {}).get('ops', {})
    for op in sorted(set(a) - set(b)):
        add('сразу', 'операции нет', f'{m}.{op}')
    for op in sorted(set(b) - set(a)):
        add('безобидно', 'новая операция', f'{m}.{op}')
    for op in sorted(set(a) & set(b)):
        A, B, out = a[op], b[op], []
        fits(A['input'], B['input'], f'{m}.{op} вход', out, 'вход')
        fits(B['output'], A['output'], f'{m}.{op} ответ', out, 'ответ')
        for code in sorted(set(B['errors']) - set(A['errors'])):
            out.append(('условно', 'новый отказ', f'{m}.{op}', code))
        for code in sorted(set(A['errors']) - set(B['errors'])):
            out.append(('безобидно', 'отказа больше нет', f'{m}.{op}', code))
        for code in sorted(set(A['errors']) & set(B['errors'])):
            pa, pb = A['errors'][code], B['errors'][code]
            if pa and pb:
                fits(pb, pa, f'{m}.{op} отказ {code}', out, 'ответ')
        gone = set(A['callers']) - set(B['callers'])
        if gone:
            out.append(('условно', 'вызывающему закрыто', f'{m}.{op}', ', '.join(sorted(gone))))
        found.extend(out)

found = list(dict.fromkeys(found))
order = ['сразу', 'условно', 'тише', 'безобидно']
count = {s: sum(f[0] == s for f in found) for s in order}
ops = {s: len({f[2].split(' ')[0].split('[')[0] for f in found if f[0] == s}) for s in order}
kinds = {}
for s, k, w, x in found:
    kinds[(s, k)] = kinds.get((s, k), 0) + 1
print(json.dumps({'строк': count, 'операций': ops}, ensure_ascii=False))
for (s, k), n in sorted(kinds.items(), key=lambda x: (order.index(x[0][0]), -x[1])):
    print(f'  {s}: {k} — {n}')
if full:
    for f in sorted(found, key=lambda f: order.index(f[0])):
        if f[0] != 'безобидно':
            print('   ', ' | '.join(f))
