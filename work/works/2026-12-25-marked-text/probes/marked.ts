// Набросок разбора и записи текста с оформлением — только для пробы, не код пакета.
export type Style = 'bold' | 'italic' | 'strike' | 'code' | 'codeBlock' | 'quote';
export type Part = { text: string; styles: readonly Style[]; link?: string };
type Toggle = 'bold' | 'italic' | 'strike';

export const safe = (url: string) => /^https?:\/\/[^\s\\@]+$/i.test(url);
const FENCE = /^[ \t]*```[^\n`]*\n([\s\S]*?)\n?[ \t]*```[ \t]*$/gm;
const HEADING = /^#{1,6}\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const LINK = /\[((?:\\.|[^[\]\\])+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/y;
const SPECIAL = '\\*~`[]>#';

type Token =
  | { t: 'text'; text: string; code?: true; link?: string }
  | { t: 'mark'; raw: string; styles: Toggle[]; open: boolean; close: boolean; on: Set<Toggle>; link?: string };

const tokens = (line: string, link?: string): Token[] => {
  const out: Token[] = [];
  const text = (value: string, code?: true) =>
    out.push({ t: 'text', text: value, ...(code ? { code } : {}), ...(link ? { link } : {}) });
  for (let i = 0; i < line.length; ) {
    const c = line[i] as string;
    if (c === '\\' && SPECIAL.includes(line[i + 1] ?? ' ')) {
      text(line[i + 1] as string);
      i += 2;
      continue;
    }
    if (c === '`') {
      const end = line.indexOf('`', i + 1);
      if (end > i + 1) {
        text(line.slice(i + 1, end), true);
        i = end + 1;
        continue;
      }
    }
    if (c === '[' && link === undefined) {
      LINK.lastIndex = i;
      const m = LINK.exec(line);
      if (m && safe(m[2] as string)) {
        out.push(...tokens(m[1] as string, m[2]));
        i = LINK.lastIndex;
        continue;
      }
    }
    if (c === '*' || c === '~') {
      let n = 1;
      while (line[i + n] === c) n++;
      const styles: Toggle[] =
        c === '~' ? (n === 2 ? ['strike'] : [])
          : n === 1 ? ['italic'] : n === 2 ? ['bold'] : n === 3 ? ['bold', 'italic'] : [];
      const raw = line.slice(i, i + n);
      if (styles.length === 0) text(raw);
      else out.push({
        t: 'mark', raw, styles, on: new Set(),
        open: /\S/.test(line[i + n] ?? (link ? 'x' : ' ')),
        close: /\S/.test(line[i - 1] ?? (link ? 'x' : ' ')),
        ...(link ? { link } : {}),
      });
      i += n;
      continue;
    }
    text(c);
    i++;
  }
  return out;
};

const inline = (line: string): Part[] => {
  const list = tokens(line);
  for (const style of ['bold', 'italic', 'strike'] as const) {
    let start: Extract<Token, { t: 'mark' }> | undefined;
    for (const token of list) {
      if (token.t !== 'mark' || !token.styles.includes(style)) continue;
      if (start === undefined) { if (token.open) start = token; }
      else if (token.close) { start.on.add(style); token.on.add(style); start = undefined; }
    }
  }
  const active = new Set<Toggle>();
  const out: Part[] = [];
  for (const token of list) {
    const link = token.link ? { link: token.link } : {};
    if (token.t === 'mark') {
      const left = token.styles.filter((s) => !token.on.has(s));
      if (left.length === token.styles.length) out.push({ text: token.raw, styles: [...active], ...link });
      else if (left.length) out.push({ text: left[0] === 'bold' ? '**' : '*', styles: [...active], ...link });
      for (const s of token.on) active.has(s) ? active.delete(s) : active.add(s);
    } else out.push({ text: token.text, styles: token.code ? ['code'] : [...active], ...link });
  }
  return out;
};

const same = (a: Part, b: Part) =>
  a.link === b.link && [...a.styles].sort().join() === [...b.styles].sort().join();
export const merged = (parts: readonly Part[]): Part[] => {
  const out: Part[] = [];
  for (const p of parts) {
    if (p.text === '') continue;
    const last = out.at(-1);
    if (last && same(last, p)) last.text += p.text;
    else out.push({ ...p });
  }
  return out;
};

const lines = (value: string): Part[] => {
  const out: Part[] = [];
  let quoted = false;
  value.split('\n').forEach((line, i) => {
    const q = QUOTE.exec(line);
    if (i > 0) out.push({ text: '\n', styles: q && quoted ? ['quote'] : [] });
    quoted = q !== null;
    const h = HEADING.exec(line);
    if (q) out.push(...inline(q[1] ?? '').map((p) => ({ ...p, styles: [...p.styles, 'quote' as const] })));
    else if (h) out.push(...inline(h[1] ?? '').map((p) => ({ ...p, styles: p.styles.includes('code') ? p.styles : [...new Set([...p.styles, 'bold' as const])] })));
    else out.push(...inline(line));
  });
  return out;
};

export const parse = (source: string): Part[] => {
  const out: Part[] = [];
  let rest = 0;
  for (const m of source.matchAll(FENCE)) {
    out.push(...lines(source.slice(rest, m.index)));
    out.push({ text: m[1] ?? '', styles: ['codeBlock'] });
    rest = m.index + m[0].length;
  }
  out.push(...lines(source.slice(rest)));
  return merged(out);
};

type Char = { c: string; s: Set<Style>; link?: string };
const TOGGLES = { bold: '**', italic: '*', strike: '~~' } as const;

const writeLine = (chars: Char[]): string => {
  const raw = chars.map((x) => x.c).join('');
  const quoted = chars.some((x) => x.s.has('quote'));
  const at: string[] = Array(chars.length + 1).fill('');
  const code = (x: Char | undefined) => x !== undefined && x.s.has('code') && !x.link && !x.c.includes('`');
  for (const style of ['bold', 'italic', 'strike'] as const) {
    for (let i = 0; i < chars.length; ) {
      const has = (k: number) => k < chars.length && chars[k]?.s.has(style) && !code(chars[k]);
      if (!has(i)) { i++; continue; }
      let j = i;
      while (has(j)) j++;
      let [a, b] = [i, j];
      while (a < b && /\s/.test(chars[a]?.c ?? '')) a++;
      while (b > a && /\s/.test(chars[b - 1]?.c ?? '')) b--;
      if (a < b) { at[a] += TOGGLES[style]; at[b] += TOGGLES[style]; }
      i = j;
    }
  }
  const strikes = chars.some((x) => x.s.has('strike')) || raw.includes('~~');
  const links = raw.includes('](');
  let out = '';
  chars.forEach((x, i) => {
    const prev = chars[i - 1];
    const next = chars[i + 1];
    if (code(prev) && !code(x)) out += '`';
    if (prev?.link && prev.link !== x.link) out += `](${prev.link})`;
    out += at[i];
    if (x.link && prev?.link !== x.link) out += '[';
    if (code(x) && !code(prev)) out += '`';
    const lone = /\s/.test(prev?.c ?? ' ') && /\s/.test(next?.c ?? ' ') && x.s.size === 0 && !x.link;
    const escape = !code(x) && (
      x.c === '\\' || x.c === '`' || (x.c === '*' && !lone) || (x.c === '~' && strikes) ||
      ((x.c === '[' || x.c === ']') && (links || x.link !== undefined)) ||
      (i === 0 && (x.c === '>' || (x.c === '#' && HEADING.test(raw)))));
    out += (escape ? '\\' : '') + x.c;
  });
  const last = chars.at(-1);
  if (code(last)) out += '`';
  if (last?.link) out += `](${last.link})`;
  out += at[chars.length];
  return (quoted ? '> ' : '') + out;
};

export const write = (parts: readonly Part[]): string => {
  const out: string[] = [];
  let line: Char[] = [];
  const flush = () => { out.push(writeLine(line)); line = []; };
  let afterBlock = false;
  for (const p of parts) {
    if (p.styles.includes('codeBlock') && !p.text.includes('```')) {
      if (line.length) flush();
      else if (out.length && !afterBlock) { /* строка уже начата переводом */ }
      out.push(`\`\`\`\n${p.text}\n\`\`\``);
      afterBlock = true;
      continue;
    }
    for (const c of p.text.split('')) {
      if (c === '\n') { if (afterBlock) afterBlock = false; else flush(); continue; }
      afterBlock = false;
      line.push({ c, s: new Set(p.styles.filter((s) => s !== 'codeBlock')), ...(p.link && safe(p.link) ? { link: p.link.replaceAll('(', '%28').replaceAll(')', '%29') } : {}) });
    }
  }
  if (line.length || !afterBlock) flush();
  return out.join('\n');
};

type Entity = { type: string; offset: number; length: number; url?: string };
const ENTITY: Record<string, Style> = {
  bold: 'bold', italic: 'italic', strikethrough: 'strike', code: 'code', pre: 'codeBlock',
  blockquote: 'quote', expandable_blockquote: 'quote',
};
/** Входящее Telegram: текст и `entities` → части. Незнакомое — только слова. */
export const fromTelegram = (text: string, entities: readonly Entity[]): Part[] =>
  merged(text.split('').map((c, i) => {
    const on = entities.filter((e) => e.offset <= i && i < e.offset + e.length);
    const link = on.find((e) => e.type === 'text_link')?.url;
    const styles = [...new Set(on.flatMap((e) => ENTITY[e.type] ?? []))];
    return { text: c, styles, ...(link ? { link } : {}) };
  }));
