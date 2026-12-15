import { posix } from 'node:path';
import type { LaunchPart } from '../../gen/launch-provider.types';
import { ProjectConfig } from '../../gen/project-config';
import { MarkdownDoc } from '../docs/markdown-doc';
import { ProjectEntry } from '../docs/project-entry';
import type { LaunchEntry } from './launch-catalog.types';
import { LaunchDoc } from './launch-doc';
import { LaunchPlan } from './launch-plan';
import type {
  LaunchReadinessGroups,
  LaunchReadinessInput,
  LaunchReadinessResult,
} from './launch-readiness.types';
import { LAUNCH_PARTS, LAUNCH_STEPS } from './launch-steps';

/**
 * Пометка «лист ждёт ответа человека»: цитата вне кода с начала строки —
 * допустимы отступ и маркер пункта списка, в том числе нумерованного.
 */
const FILL_RE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?>\s*\*\*Заполнить:\*\*\s*(.*)$/;
/** Пометка «человек решил вернуться позже» — в той же форме */
const LATER_RE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?>\s*\*\*Позже:\*\*\s*(.*)$/;

/** Строка цели персоны в продукте: `**Цель в продукте:** <фраза>` с начала строки, фраза — на ней же */
const GOAL_RE = /^\*\*Цель в продукте:\*\*[^\S\n]*\S/;

/** Текст пометки «Позже»: причина и когда вернуться */
const LATER_TEXT_RE = /^\S.* — \S/;
const LATER_FORM = '> **Позже:** <причина> — <когда вернуться>';

/** Правило документов о строке маршрута файла инструкций */
const ROUTE_RULE = 'DOC-13';
/** Чем грозит строка маршрута не на месте: риск листа — о его содержании */
const ROUTE_RISK = 'сессия не приходит на лист входа';

/** Лист входа документации: в дерево его вводит настройка входов, а не ссылка */
const ENTRY_SHEET = 'entry';

/** Расширение документа дерева: лист с таким путём по умолчанию — документ */
const DOC_EXT = '.md';

/** Пометка в документе: строка файла и текст после слова пометки */
type Mark = { readonly line: number; readonly text: string };

/** Находка: часть, группа вывода, строка и шаг, по которому она встаёт (нет — в конце) */
type Finding = {
  readonly part: LaunchPart;
  readonly group: keyof LaunchReadinessGroups;
  readonly step?: string;
  readonly text: string;
};

/**
 * Готовность к первой работе по частям — проект и продукт — по каталогу
 * листов, состоянию проекта, дереву документов и итогу их проверки. У листа
 * один исход — первый по порядку: файла нет, вне дерева (у файла инструкций
 * — нет строки маршрута), «Заполнить», своя проверка листа ядра, «Позже»,
 * свой путь. Документ вне каталога — к части по месту. Ничего не пишет.
 * @see src/cli/launch/launch-readiness.test.ts
 * @see docs/reference/launch.md
 */
export class LaunchReadiness {
  private readonly tree: ReadonlySet<string>;

  constructor(private readonly input: LaunchReadinessInput) {
    this.tree = new Set(input.docs.map((doc) => doc.path));
  }

  check(): LaunchReadinessResult {
    const { catalog, project } = this.input;
    const plan = new LaunchPlan(catalog, project);
    const { sheets, own } = plan.anchored();
    const found: Finding[] = [
      ...sheets.flatMap((sheet) => this.sheet(sheet)),
      ...this.fixed(),
      ...this.settings(plan),
      ...(own === undefined
        ? []
        : [{ part: 'project', group: 'own', text: own } as const]),
      ...this.beyond(sheets),
    ];
    const order = this.order(sheets);
    const lines = (part: LaunchPart, group: Finding['group']) =>
      found
        .filter((finding) => finding.part === part && finding.group === group)
        .sort((a, b) => order(a.step) - order(b.step))
        .map(({ text }) => text);
    const groups = (part: LaunchPart): LaunchReadinessGroups => ({
      missing: lines(part, 'missing'),
      later: lines(part, 'later'),
      own: lines(part, 'own'),
    });
    return { project: groups('project'), product: groups('product') };
  }

  /** Объявления `launch.own` файла инструкций: не действуют — «не хватает» */
  private fixed(): Finding[] {
    const sheets = this.input.catalog.sheets();
    return this.input.catalog.fixedOwn().flatMap(({ sheet: name, path }) => {
      const sheet = sheets.find((item) => item.name === name);
      if (sheet === undefined) return [];
      const { step, risk, part } = sheet;
      return [
        {
          part,
          group: 'missing',
          step,
          text: `шаг «${step}» — ${path} — launch.own называет ${path} — файл инструкций проекта один: ${ProjectEntry.file} в корне; убери объявление; ${risk}`,
        },
      ];
    });
  }

  /** Незаданные настройки состояния и шаги гейта; имена скриптов не сверяются */
  private settings(plan: LaunchPlan): Finding[] {
    return plan
      .unset()
      .filter(({ file, steps }) => file === ProjectConfig.file || steps)
      .map((setting) => ({
        part: 'project',
        group: 'missing',
        step: setting.step,
        text: `шаг «${setting.step}» — ${setting.file} — впиши: ${LaunchPlan.insert(setting)}; ${setting.risk}`,
      }));
  }

  /**
   * «Не хватает» сверх листов `sheets`: неизвестные имена `launch.own` — к
   * проекту; пометки «Заполнить» в прочих документах дерева и нарушения
   * документов — к части по месту документа (`partOf`), нарушения — одной
   * строкой на часть, без нарушения строки маршрута, если его назвал лист.
   */
  private beyond(sheets: readonly LaunchEntry[]): Finding[] {
    const { catalog, docs, violations } = this.input;
    const paths = new Set(sheets.map((sheet) => sheet.path));
    const routed = paths.has(ProjectEntry.file);
    const partOf = this.partOf(sheets);
    const failed = violations
      .filter(({ rule }) => !routed || rule !== ROUTE_RULE)
      .map(({ file }) => (file === undefined ? 'project' : partOf(file)));
    return [
      ...catalog.unknownOwn().map(
        (name): Finding => ({
          part: 'project',
          group: 'missing',
          text: `launch.own: неизвестный лист ${name} — убери объявление или верни пакет, который принёс лист`,
        }),
      ),
      ...docs
        .filter((doc) => !paths.has(doc.path))
        .flatMap((doc) =>
          LaunchReadiness.marks(doc, FILL_RE).map(
            ({ line, text }): Finding => ({
              part: partOf(doc.path),
              group: 'missing',
              text: `${doc.path}:${line} — пометка «Заполнить»: ${text}`,
            }),
          ),
        ),
      ...LAUNCH_PARTS.flatMap((part): Finding[] => {
        const count = failed.filter((item) => item === part).length;
        return count === 0
          ? []
          : [
              {
                part,
                group: 'missing',
                text: `документы не проходят проверку (нарушений — ${count}): dmg-core docs --check`,
              },
            ];
      }),
    ];
  }

  /**
   * Часть документа по месту: файл листа каталога — часть листа; на документ
   * ссылаются листы каталога, и все — части продукта (файлы персон из
   * оглавления персон) — продукт; иначе — проект. Ссылки из документов вне
   * каталога и из входа документации (`entry`: называет всё дерево) не
   * считаются.
   */
  private partOf(sheets: readonly LaunchEntry[]): (path: string) => LaunchPart {
    const own = new Map(sheets.map((sheet) => [sheet.path, sheet.part]));
    const linked = new Map<string, Set<LaunchPart>>();
    const entry = sheets.find(({ name }) => name === 'entry')?.path;
    for (const doc of this.input.docs) {
      const part = own.get(doc.path);
      if (part === undefined || doc.path === entry) continue;
      const dir = posix.dirname(doc.path);
      for (const { target } of doc.links()) {
        const path = posix.normalize(
          posix.join(dir, target.split('#')[0] ?? ''),
        );
        linked.set(path, (linked.get(path) ?? new Set()).add(part));
      }
    }
    return (path) => {
      const part = own.get(path);
      if (part !== undefined) return part;
      const by = linked.get(path);
      return by !== undefined && by.size === 1 && by.has('product')
        ? 'product'
        : 'project';
    };
  }

  /** Место шага в выводе: шаги ядра, затем прочие по каталогу, без шага — в конце */
  private order(sheets: readonly LaunchEntry[]) {
    const steps = [
      ...new Set([
        ...LAUNCH_STEPS.map(({ name }) => name),
        ...sheets.map((sheet) => sheet.step),
      ]),
    ];
    return (step?: string) =>
      step === undefined ? steps.length : steps.indexOf(step);
  }

  /** Находки листа: «не хватает» — одна, первая по порядку; «позже» — по пометке */
  private sheet(sheet: LaunchEntry): Finding[] {
    const { name, path, step, risk, part } = sheet;
    const head = `шаг «${step}» — ${path}`;
    const missing = (what: string, threat = risk): Finding[] => [
      { part, group: 'missing', step, text: `${head} — ${what}; ${threat}` },
    ];
    // Свой лист на месте документа — документ: иначе в дерево он не войдёт.
    if (sheet.byDefault.endsWith(DOC_EXT) && !path.endsWith(DOC_EXT)) {
      return missing(
        `launch.own называет ${path} — лист должен быть документом ${DOC_EXT}`,
      );
    }
    const text = this.input.project.read(path);
    if (text === undefined) {
      return missing(
        sheet.own
          ? `launch.own называет ${path}, файла нет: создай файл или поправь объявление`
          : `файла нет: dmg-core launch --write ${sheet.item}${
              // Файл инструкций своим не объявляется: его место одно.
              path === ProjectEntry.file
                ? ''
                : ` — или объяви свой лист: launch.own, лист ${name}`
            }`,
      );
    }
    // Файл инструкций в дерево не входит: его место держит строка маршрута.
    if (path === ProjectEntry.file) {
      if (this.input.violations.some(({ rule }) => rule === ROUTE_RULE)) {
        return missing(
          `строка маршрута на лист входа не на месте (${ROUTE_RULE}): dmg-core docs --check`,
          ROUTE_RISK,
        );
      }
    } else if (!this.tree.has(path)) {
      return missing(`вне дерева документов: ${this.outside(sheet)}`);
    }
    const doc = new MarkdownDoc(path, text);
    const fill = LaunchReadiness.marks(doc, FILL_RE);
    if (fill.length > 0) {
      return missing(
        `заполни по пометкам «Заполнить» (строки: ${fill.map(({ line }) => line).join(', ')})`,
      );
    }
    const problem = this.problem(sheet, doc);
    if (problem !== undefined) return missing(problem);
    const later = LaunchReadiness.marks(doc, LATER_RE);
    const bad = later.find((mark) => !LATER_TEXT_RE.test(mark.text));
    if (bad) {
      return missing(
        `пометка «Позже» в строке ${bad.line} — без причины или срока: ${LATER_FORM}`,
      );
    }
    const [first] = later;
    if (first && sheet.required) {
      return missing(
        `пометка «Позже» в строке ${first.line} не принимается: шаг обязателен к первой работе`,
      );
    }
    if (first) {
      return later.map(
        (mark): Finding => ({
          part,
          group: 'later',
          step,
          text: `${head} — ${mark.text}`,
        }),
      );
    }
    return sheet.own
      ? [{ part, group: 'own', step, text: `${name} — ${path}` }]
      : [];
  }

  /** Что сделать с листом вне дерева: строка его основного места или, если файла места нет, что сначала */
  private outside({ name, path, links }: LaunchEntry): string {
    const [place] = links;
    if (place === undefined) {
      return name === ENTRY_SHEET
        ? `назови его входом: docs.entries в ${ProjectConfig.file}`
        : 'назови его в документе дерева';
    }
    const host = this.input.project.read(place.file);
    if (host === undefined) {
      return `файла места ${place.file} нет — ${
        place.own
          ? `путь листа ${place.in} объявлен в launch.own`
          : `сначала dmg-core launch --write ${place.item}`
      }`;
    }
    const named = new LaunchDoc(place.file, host).names(path);
    if (named && !this.tree.has(place.file)) {
      return `его называет ${place.file}, а тот сам вне дерева`;
    }
    const section =
      place.under === undefined ? '' : `, раздел «${place.under}»`;
    return `впиши в ${place.file}${section} строку: ${place.line}`;
  }

  /**
   * Своя проверка листа ядра по его имени; прошла или её нет — undefined.
   * Форма своего листа продукта (`launch.own`) не сверяется: она своя.
   */
  private problem(sheet: LaunchEntry, doc: MarkdownDoc): string | undefined {
    if (sheet.name === 'product' && !sheet.own) {
      const headings = new Set(doc.headings().map(({ text }) => text));
      if (!headings.has('Для кого')) {
        return 'нет раздела «Для кого»: назови людей продукта';
      }
      return headings.has('Цели')
        ? undefined
        : 'нет раздела «Цели»: чего владелец хочет добиться';
    }
    if (sheet.name === 'personas') {
      const files = this.personas(doc);
      if (files.length === 0) {
        return 'оглавление не называет ни одного существующего файла персоны: заведи файл рядом с оглавлением и назови его ссылкой';
      }
      const aimless = files.filter(
        (path) =>
          !new MarkdownDoc(path, this.input.project.read(path) ?? '')
            .lines()
            .some(({ text, code }) => !code && GOAL_RE.test(text)),
      );
      return aimless.length === 0
        ? undefined
        : `нет строки **Цель в продукте:** в файлах персон: ${aimless.map((path) => posix.basename(path)).join(', ')} — зачем человек приходит в продукт, одной фразой`;
    }
    return undefined;
  }

  /** Файлы персон оглавления: существующие `.md` его каталога — не оно само и не лист склада (ни свой, ни по умолчанию) */
  private personas(doc: MarkdownDoc): string[] {
    const dir = posix.dirname(doc.path);
    const traits = this.input.catalog
      .sheets()
      .find((sheet) => sheet.name === 'traits');
    const skip = new Set([traits?.path, traits?.byDefault]);
    return doc
      .links()
      .map(({ target }) => posix.normalize(posix.join(dir, target)))
      .filter(
        (path, index, all) =>
          all.indexOf(path) === index &&
          path.endsWith('.md') &&
          posix.dirname(path) === dir &&
          path !== doc.path &&
          !skip.has(path) &&
          this.input.project.read(path) !== undefined,
      );
  }

  /** Пометки документа: строки вне кода; `\r` файла с CRLF срезается */
  private static marks(doc: MarkdownDoc, pattern: RegExp): Mark[] {
    return doc.lines().flatMap(({ text, line, code }) => {
      const mark = pattern.exec(text.replace(/\r$/, ''));
      return mark && !code ? [{ line, text: (mark[1] ?? '').trim() }] : [];
    });
  }
}
