// Уроки школы: видимый текст нынешнего разбора (StepBody) против общего. Только чтение:
// bun lessons.ts <open-school>
import { TextBuilder } from '../../../../../dmg-ui/packages/chat-ui/src/index';
import { parse } from './marked';
const root = Bun.argv[2] as string;
const { StepBody } = await import(`${root}/frontend/learning/chat/src/shared/step-body.ts`);
const steps = Object.values(await Bun.file(`${root}/data/courses/steps.json`).json()) as { uuid: string; kind: string; content?: string }[];
// Сверка без пробелов, знаков разметки и адресов под подписью: прочее обязано совпасть.
const bare = (t: string) => t.replace(/\]\(https?:(?:[^()\s]|\([^()\s]*\))*\)/g, '').replace(/[\s*`>[\]#\\]/g, '');
const counts: Record<string, number> = {};
const lost: string[] = [];
let checked = 0, cut = 0;
for (const { uuid, kind, content = '' } of steps) {
  if (kind !== 'text') continue;
  const parts = parse(content);
  for (const s of new Set(parts.flatMap((p) => [...p.styles, ...(p.link ? ['link'] : [])]))) counts[s] = (counts[s] ?? 0) + 1;
  const old = StepBody.of({ kind: 'text', text: content }).write(new TextBuilder()).build().map((f: { text: string }) => f.text).join('');
  if (old.includes('Контент сокращён')) { cut++; continue; }
  checked++;
  if (bare(old) !== bare(parts.map((p) => p.text).join(''))) lost.push(uuid);
}
console.log({ сверено: checked, обрезаныШколой: cut, разошлись: lost, шаговСоСтилем: counts });
