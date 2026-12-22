import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DocLinks } from './doc-links';
import type { DocReport } from './doc-report';
import type { DocLine, HandoverWork } from './docs.types';
import type { MarkdownDoc } from './markdown-doc';
import { sectionLinks } from './work-index';

const INDEX = 'work/index.md';
/** Раздел индекса с идущими работами: «Ждёт выпуска» уже прошёл ревью */
const IN_PROGRESS = new Set(['В работе']);
/** Каталог записи работы от корня: `work/works/<имя>` */
const WORK_RE = /^work\/works\/[^/]+/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const BOX_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/;
const ITEM_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+/;
/** Номер фазы в начале текста — с буквой или без: `Ф1`, `Ф2а`, но не `Ф10` для 1 */
const PHASE_RE = /^Ф(\d+[a-zа-яё]?)(?![\da-zа-яё])/iu;
/** Номер фазы в имени брифа: `1-stop.md`, `f1-ui.md`, `f2a.md` */
const BRIEF_RE = /^f?(\d+[a-zа-яё]?)(?![\da-zа-яё])/iu;
/** Номера фаз в строке «Сдача …» */
const NUMBER_RE = /\d+[a-zа-яё]?/giu;
/** Буква фазы: кириллица брифа в латинице имени файла (`Ф2а` — `f2a.md`) */
const LATIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
};
/** «Сдача Ф2», «Сдача Ф2+Ф3», «Сдача Ф2, Ф3», «Сдача Ф2 и Ф3» */
const HANDOVER_RE =
  /Сдача\s+(Ф\d+[a-zа-яё]?(?:\s*(?:,|\+|и)\s*Ф\d+[a-zа-яё]?)*)/u;
const HANDED_RE = /сдач/iu;
/** «Ревью» словом: «превью» — не ревью */
const REVIEW_RE = /(?<!\p{L})ревью/iu;
/** Пункт сдачи — слово с заглавной, перед ним не буква */
const DEVIATIONS_RE = /(?<!\p{L})Отступлен/u;
const GAPS_RE = /(?<!\p{L})Пробел/u;

const HOW_TO_ADD = 'с пунктами «Отступления:» и «Пробелы:»';
const MISSING = {
  deviations:
    'нет пункта «Отступления:» — что отступает от брифа, с причиной, или «нет»',
  gaps: 'нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»',
};

/** Фаза `tasks.md`: номер, как записан, строка, где названа впервые, и отметки её пунктов */
type Phase = {
  name: string;
  line: number;
  items: { done: boolean; text: string }[];
};

/** Сдача фазы: где начинается и её строки */
type Handover = { path: string; line: number; text: string[] };

/**
 * Сдача фазы (DOC-16): у работы раздела «В работе» `work/index.md` каждая
 * сданная фаза `tasks.md` имеет сдачу — раздел «Сдача» брифа фазы или строку
 * «Сдача Ф<N>» журнала — с пунктами «Отступления» и «Пробелы»; бриф сданной
 * фазы без своей «Сдачи» — нарушение, если журнал её не несёт. Фаза сдана,
 * когда отмечены её пункты сдачи — со словом «сдача», где «ревью» не стоит
 * раньше («Ревью Ф1 — после сдачи» — пункт ревью); без них — все, кроме ревью.
 * Работы «Ждёт выпуска», малая работа без `tasks.md` и строки в блоке кода не
 * проверяются. Нет `work/index.md` — молчит.
 * @see src/cli/docs/phase-handover.test.ts
 */
export class PhaseHandover {
  constructor(
    private readonly input: { readonly works: readonly HandoverWork[] },
  ) {}

  /** Работы «В работе» с диска: задачи, журнал и брифы — через `read` */
  static read(
    root: string,
    read: (path: string) => MarkdownDoc | undefined,
  ): PhaseHandover {
    const index = read(INDEX);
    if (!index) return new PhaseHandover({ works: [] });
    const dirs = new Set<string>();
    for (const link of sectionLinks(index, IN_PROGRESS)) {
      const dir = WORK_RE.exec(DocLinks.resolve(INDEX, link.target))?.[0];
      if (dir) dirs.add(dir);
    }
    const works = [...dirs].map((dir) => ({
      dir,
      tasks: read(`${dir}/tasks.md`),
      journal: read(`${dir}/journal.md`),
      briefs: briefNames(root, dir).flatMap(
        (name) => read(`${dir}/briefs/${name}`) ?? [],
      ),
    }));
    return new PhaseHandover({ works });
  }

  report(into: DocReport): void {
    for (const work of this.input.works) {
      if (work.tasks) this.work(into, work, work.tasks);
    }
  }

  private work(into: DocReport, work: HandoverWork, tasks: MarkdownDoc): void {
    const journal = work.journal ? journalHandovers(work.journal) : [];
    for (const [key, phase] of phases(tasks)) {
      const n = phase.name;
      if (!handed(phase)) continue;
      const fromJournal = journal.flatMap(({ phases, handover }) =>
        phases.includes(key) ? [handover] : [],
      );
      const briefs = work.briefs.filter((brief) => isBriefOf(brief.path, key));
      const fromBriefs: Handover[] = [];
      for (const brief of briefs) {
        const found = briefHandovers(brief);
        fromBriefs.push(...found);
        if (found.length === 0 && fromJournal.length === 0) {
          into.add(
            'DOC-16',
            brief.path,
            undefined,
            `фаза Ф${n} сдана, в брифе нет раздела «Сдача»: допиши его — ${HOW_TO_ADD}`,
          );
        }
      }
      const all = [...fromJournal, ...fromBriefs];
      if (all.length === 0 && briefs.length === 0) {
        into.add(
          'DOC-16',
          tasks.path,
          phase.line,
          `фаза Ф${n} сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы ${work.dir}/briefs/${key}-<фаза>.md или строку «Сдача Ф${n}» в журнал ${work.dir}/journal.md — ${HOW_TO_ADD}`,
        );
      }
      for (const handover of all) items(into, n, handover);
    }
  }
}

/** Имена `briefs/*.md` записи; нет каталога — пусто */
function briefNames(root: string, dir: string): string[] {
  try {
    return readdirSync(join(root, dir, 'briefs'))
      .filter((name) => name.endsWith('.md'))
      .sort();
  } catch {
    return [];
  }
}

/** Бриф фазы `n`: имя `1-…`, `f1…`, но не `f10…` */
function isBriefOf(path: string, key: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const number = BRIEF_RE.exec(name)?.[1];
  return number !== undefined && phaseKey(number) === key;
}

/** Ключ фазы: номер без нулей впереди, буква — строчная латиница */
function phaseKey(name: string): string {
  const [, digits = '', letter = ''] = /^(\d+)(.?)$/u.exec(name) ?? [];
  const lower = letter.toLowerCase();
  return `${Number(digits)}${LATIN[lower] ?? lower}`;
}

/** Фазы `tasks.md` по номеру: заголовок `Ф<N>` с флажками раздела и флажки `Ф<N> …` */
function phases(tasks: MarkdownDoc): Map<string, Phase> {
  const found = new Map<string, Phase>();
  const phase = (name: string, line: number): Phase => {
    const known = found.get(phaseKey(name));
    if (known) return known;
    const fresh: Phase = { name, line, items: [] };
    found.set(phaseKey(name), fresh);
    return fresh;
  };
  let open: { phase: Phase; level: number } | undefined;
  for (const { text, line } of prose(tasks.lines())) {
    const heading = HEADING_RE.exec(text);
    if (heading) {
      const level = (heading[1] ?? '').length;
      if (open && level <= open.level) open = undefined;
      const n = PHASE_RE.exec(heading[2] ?? '')?.[1];
      if (n !== undefined) open = { phase: phase(n, line), level };
      continue;
    }
    const box = BOX_RE.exec(text);
    if (!box) continue;
    const item = { done: box[1] !== ' ', text: box[2] ?? '' };
    const n = PHASE_RE.exec(item.text.trim())?.[1];
    if (n !== undefined) phase(n, line).items.push(item);
    else open?.phase.items.push(item);
  }
  return found;
}

/** Пункт сдачи: «сдача» есть, «ревью» не раньше неё («бриф → сдача → ревью» — сдачи) */
function isHandover(text: string): boolean {
  const handed = HANDED_RE.exec(text)?.index;
  if (handed === undefined) return false;
  const review = REVIEW_RE.exec(text)?.index;
  return review === undefined || review > handed;
}

/** Сдана: отмечены пункты сдачи; их нет — все, кроме ревью, и они есть */
function handed({ items }: Phase): boolean {
  const handover = items.filter(({ text }) => isHandover(text));
  if (handover.length > 0) return handover.every(({ done }) => done);
  const work = items.filter(({ text }) => !REVIEW_RE.test(text));
  return work.length > 0 && work.every(({ done }) => done);
}

/** Разделы брифа с «Сдача» в заголовке — до заголовка не глубже */
function briefHandovers(brief: MarkdownDoc): Handover[] {
  const lines = prose(brief.lines());
  return lines.flatMap(({ text, line }, i) => {
    const heading = HEADING_RE.exec(text);
    if (!heading || !(heading[2] ?? '').includes('Сдача')) return [];
    const level = (heading[1] ?? '').length;
    return [
      {
        path: brief.path,
        line,
        text: section(lines, i, level).map((l) => l.text),
      },
    ];
  });
}

/** Сдачи журнала: строка «Сдача Ф<N>» — заголовок, пункт списка или абзац */
function journalHandovers(
  journal: MarkdownDoc,
): { phases: string[]; handover: Handover }[] {
  const lines = journal.lines();
  return lines.flatMap(({ text, line, code }, i) => {
    if (code) return [];
    const named = HANDOVER_RE.exec(text)?.[1];
    if (named === undefined) return [];
    const phases = [...named.matchAll(NUMBER_RE)].map(([n]) => phaseKey(n));
    const heading = HEADING_RE.exec(text);
    const body = heading
      ? section(prose(lines.slice(i)), 0, (heading[1] ?? '').length)
      : entry(lines, i);
    return [
      {
        phases,
        handover: { path: journal.path, line, text: body.map((l) => l.text) },
      },
    ];
  });
}

/** Строки от заголовка `start` до заголовка уровня не глубже `level` */
function section(
  lines: readonly DocLine[],
  start: number,
  level: number,
): DocLine[] {
  const end = lines.findIndex((l, i) => {
    if (i <= start) return false;
    const heading = HEADING_RE.exec(l.text);
    return heading !== null && (heading[1] ?? '').length <= level;
  });
  return lines.slice(start, end === -1 ? undefined : end);
}

/**
 * Запись журнала со строки `start`: пункт списка — с продолжениями глубже
 * его маркера; строка таблицы — одна; абзац — до пустой строки.
 */
function entry(lines: readonly DocLine[], start: number): DocLine[] {
  const first = lines[start];
  if (!first || first.text.trimStart().startsWith('|')) {
    return first ? [first] : [];
  }
  const marker = ITEM_RE.exec(first.text);
  const indent = marker ? (marker[1] ?? '').length : -1;
  const body = [first];
  const depth = (text: string) => text.length - text.trimStart().length;
  for (const next of lines.slice(start + 1)) {
    if (next.code || HEADING_RE.test(next.text)) break;
    if (next.text.trim() === '') {
      // Пункт списка идёт через пустую строку: следующую проверит цикл
      if (!marker) break;
      continue;
    }
    if (marker) {
      if (depth(next.text) <= indent) break;
    } else if (
      ITEM_RE.test(next.text) ||
      next.text.trimStart().startsWith('|')
    ) {
      break;
    }
    body.push(next);
  }
  return body;
}

/** Строки вне блоков кода */
function prose(lines: readonly DocLine[]): DocLine[] {
  return lines.filter(({ code }) => !code);
}

/** Пункты «Отступления» и «Пробелы» в тексте сдачи */
function items(into: DocReport, n: string, handover: Handover): void {
  const text = handover.text.join('\n');
  if (!DEVIATIONS_RE.test(text)) {
    into.add(
      'DOC-16',
      handover.path,
      handover.line,
      `в сдаче Ф${n} ${MISSING.deviations}`,
    );
  }
  if (!GAPS_RE.test(text)) {
    into.add(
      'DOC-16',
      handover.path,
      handover.line,
      `в сдаче Ф${n} ${MISSING.gaps}`,
    );
  }
}
