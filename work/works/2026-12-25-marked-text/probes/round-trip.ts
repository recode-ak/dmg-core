// Круг «оформление → строка → оформление»: случайные тексты. bun round-trip.ts [число]
import { merged, parse, write, type Part, type Style } from './marked';
const N = Number(Bun.argv[2] ?? 200000);
let seed = 7;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const ALPHA = ['a', 'б', ' ', ' ', '*', '**', '_', '~', '~~', '`', '[', ']', '(', ')', '](', '\\', '#', '# ', '>', '> ', '\n', '1', '.', '- ', '😀', '```'];
const word = () => Array.from({ length: 1 + rnd(5) }, () => ALPHA[rnd(ALPHA.length)]).join('');
const STYLES: Style[][] = [[], [], ['bold'], ['italic'], ['strike'], ['bold', 'italic'], ['bold', 'strike'], ['bold', 'italic', 'strike'], ['code']];
// Сверка по видимым знакам: оформление пробела не видно; код с «`» и код в ссылке — просто слова.
const seen = (parts: readonly Part[]) => parts.flatMap((p) => p.text.split('').map((c) =>
  /\s/.test(c) ? `${c}` : `${c}|${p.link ?? ''}|${[...p.styles].sort().join()}`)).join('¦');
const normal = (parts: readonly Part[]): Part[] => merged(parts.map((p) => p.styles.includes('code') && p.link ? { ...p, styles: [] } : p));
let plain = 0, styled = 0, stable = 0;
const show = (kind: string, a: unknown, s: string, b: unknown) => console.log(kind, JSON.stringify(a), '→', JSON.stringify(s), '→', JSON.stringify(b));
for (let i = 0; i < N; i++) {
  const text = word() + word();
  const s = write([{ text, styles: [] }]);
  const back = parse(s);
  if (seen(back) !== seen([{ text, styles: [] }]) && plain++ < 5) show('простой', text, s, back);
  const parts = normal(Array.from({ length: 1 + rnd(4) }, () => {
    const styles = STYLES[rnd(STYLES.length)] as Style[];
    const raw = word();
    return { text: styles.includes('code') ? raw.replace(/[`\n]/g, 'x') : raw, styles, ...(rnd(5) === 0 ? { link: 'https://a.kz/x' } : {}) };
  }));
  const s2 = write(parts);
  const back2 = parse(s2);
  if (seen(back2) !== seen(parts) && styled++ < 8) show('оформленный', parts, s2, back2);
  if (write(back2) !== s2 && seen(parse(write(back2))) !== seen(back2)) stable++;
}
console.log(`случаев ${N}: простой текст разошёлся ${plain}, оформленный ${styled}, повторный круг ${stable}`);
