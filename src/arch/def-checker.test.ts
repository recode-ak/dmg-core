import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import {
  AggregateDef,
  type StateSchema,
} from '../domain/aggregate/aggregate-def';
import { EventReactionDef } from '../domain/contracts/event-reaction-def';
import { JobDef } from '../domain/contracts/job-def';
import { type AnyModuleDef, ModuleDef } from '../domain/contracts/module-def';
import {
  type AnyUseCaseDef,
  UseCaseDef,
} from '../domain/contracts/use-case-def';
import { type AnyEventDef, EventDef } from '../domain/events/event-def';
import { allowAll } from '../domain/policy/rule';
import {
  type AnyDomainRule,
  DomainRuleDef,
} from '../domain/rules/domain-rule-def';
import { DefIndex } from '../graph/def-index';
import { ErrorDef } from '../kernel/errors/error-def';
import { BaseEntityFields, F } from '../kernel/fields/fields';
import { ok } from '../kernel/result/result';
import {
  AddNoteErDef,
  AlphaModuleDef,
  BetaModuleDef,
  CreateItemUcDef,
  GetItemUcDef,
  ItemArDef,
  ItemErrors,
  ItemEvents,
  NoteArDef,
  NoteEvents,
  PurgeNotesJobDef,
} from './arch.fixture';
import { DefChecker } from './def-checker';

const report = (...roots: AnyModuleDef[]): string[] =>
  new DefChecker(DefIndex.from(roots)).check().map((v) => v.format());

const ThingEvents = EventDef.define('gamma.thing', {
  happened: {
    label: 'Случилось',
    description: 'Что-то случилось.',
    payload: v.object({ thingId: F.uuid('вещи') }),
  },
});

/** Модуль `gamma` с одним агрегатом и UC, который публикует его событие. */
function gamma(
  over: {
    label?: string;
    state?: StateSchema;
    input?: v.GenericSchema;
    events?: { readonly [key: string]: AnyEventDef };
    errors?: Parameters<typeof ErrorDef.define>[1];
    errorPrefix?: string;
  } = {},
): AnyModuleDef {
  const events = over.events ?? ThingEvents;
  const ThingArDef = AggregateDef.define({
    name: 'thing',
    label: 'Вещь',
    description: 'Вещь для негативных фикстур.',
    state: v.object({ ...BaseEntityFields }),
    ...(over.state ? { state: over.state } : {}),
    events,
    errors: ErrorDef.define(over.errorPrefix ?? 'THING', over.errors ?? {}),
  });
  const DoItUcDef = UseCaseDef.define({
    name: 'doIt',
    label: 'Сделать',
    description: 'Делает дело.',
    type: 'command',
    aggregate: ThingArDef,
    callers: ['user'],
    policy: allowAll,
    input: over.input ?? v.object({}),
    output: v.object({}),
    errors: [],
    emits: Object.values(events),
  });
  return ModuleDef.define({
    name: 'gamma',
    label: over.label ?? 'Гамма',
    description: 'Модуль негативных фикстур.',
    dependsOn: [],
    aggregates: [ThingArDef],
    useCases: [DoItUcDef],
    reactions: [],
    jobs: [],
  });
}

describe('DefChecker', () => {
  it('чистые модули — без нарушений', () => {
    expect(report(AlphaModuleDef)).toEqual([]);
    expect(report(gamma())).toEqual([]);
  });

  describe('MAN-01 — описания Def', () => {
    it('пустой label модуля', () => {
      expect(report(gamma({ label: ' ' }))).toEqual([
        'MAN-01: модуль gamma: пустой label',
      ]);
    });

    it('пустой description события', () => {
      const events = EventDef.define('gamma.thing', {
        happened: {
          label: 'Случилось',
          description: '',
          payload: v.object({}),
        },
      });
      expect(report(gamma({ events }))).toEqual([
        'MAN-01: событие gamma.thing.happened: пустой description',
      ]);
    });
  });

  describe('модуль из пакета (suppliedBy)', () => {
    const supplied = (suppliedBy: string, external = false): AnyModuleDef =>
      ModuleDef.define({ ...gamma(), suppliedBy, external });

    it('имя пакета задано — без нарушений', () => {
      expect(report(supplied('dmg-core'))).toEqual([]);
    });

    it('вместе с external — MAN-06', () => {
      expect(report(supplied('dmg-core', true))).toEqual([
        'MAN-06: модуль gamma: suppliedBy вместе с external — модуль либо поставляет пакет, либо реализован вне приложения',
      ]);
    });

    it('пустая строка — MAN-01', () => {
      expect(report(supplied(''))).toEqual([
        'MAN-01: модуль gamma: пустой suppliedBy',
      ]);
    });

    it('одни пробелы — MAN-01', () => {
      expect(report(supplied('  '))).toEqual([
        'MAN-01: модуль gamma: пустой suppliedBy',
      ]);
    });
  });

  describe('хозяин внешнего модуля (ownerApp)', () => {
    const owned = (ownerApp: string, external = true): AnyModuleDef =>
      ModuleDef.define({ ...gamma(), ownerApp, external });

    it('у внешнего модуля — без нарушений', () => {
      expect(report(owned('depot'))).toEqual([]);
    });

    it('без external — MAN-06', () => {
      expect(report(owned('depot', false))).toEqual([
        'MAN-06: модуль gamma: ownerApp без external — хозяина называет только внешний модуль',
      ]);
    });

    it.each(['', '  '])('пустая строка «%s» — MAN-01', (ownerApp) => {
      expect(report(owned(ownerApp))).toEqual([
        'MAN-01: модуль gamma: пустой ownerApp',
      ]);
    });
  });

  describe('MAN-01 — незаполненные TODO (предупреждения)', () => {
    const todos = (...roots: AnyModuleDef[]): string[] =>
      new DefChecker(DefIndex.from(roots)).todos().map((v) => v.format());

    it('label и description с TODO — предупреждения, не нарушения', () => {
      const events = EventDef.define('gamma.thing', {
        happened: {
          label: 'TODO: событие',
          description: '  TODO когда возникает',
          payload: v.object({ thingId: F.uuid('вещи') }),
        },
      });
      const m = gamma({ label: 'TODO: название модуля', events });
      expect(report(m)).toEqual([]);
      expect(todos(m)).toEqual([
        'MAN-01: модуль gamma: label не заполнен — «TODO: название модуля»',
        'MAN-01: событие gamma.thing.happened: label не заполнен — «TODO: событие»',
        'MAN-01: событие gamma.thing.happened: description не заполнен — «TODO когда возникает»',
      ]);
    });

    it('заполненные описания и TODO не в начале — без предупреждений', () => {
      expect(todos(gamma({ label: 'Гамма (TODO позже)' }))).toEqual([]);
      expect(todos(AlphaModuleDef)).toEqual([]);
    });

    it('без учёта регистра: todo:, Todo — предупреждения', () => {
      expect(todos(gamma({ label: 'todo: модуль' }))).toEqual([
        'MAN-01: модуль gamma: label не заполнен — «todo: модуль»',
      ]);
      expect(todos(gamma({ label: 'Todo' }))).toHaveLength(1);
    });

    it('TODO — только отдельное слово: Todoist, TODOшка, todo-list — не TODO', () => {
      for (const label of ['Todoist', 'TODOшка', 'todo-list', 'TODO_X']) {
        expect(todos(gamma({ label }))).toEqual([]);
      }
    });

    it('метки статусов агрегата', () => {
      const ThingArDef = AggregateDef.define({
        name: 'thing',
        label: 'Вещь',
        description: 'Вещь со статусами.',
        state: v.object({
          ...BaseEntityFields,
          status: F.picklist(['active', 'done'], 'Статус'),
        }),
        statuses: {
          active: { label: 'TODO: статус' },
          done: { label: 'Готово' },
        },
        transitions: {},
        events: ThingEvents,
        errors: ErrorDef.define('THING', {}),
      });
      const m = ModuleDef.define({
        name: 'gamma',
        label: 'Гамма',
        description: 'Модуль со статусами.',
        dependsOn: [],
        aggregates: [ThingArDef],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(todos(m)).toEqual([
        'MAN-01: агрегат gamma.thing статус active: label не заполнен — «TODO: статус»',
      ]);
    });
  });

  describe('MAN-02 — описания полей схем', () => {
    it('поле без description, в том числе вложенное', () => {
      const state = v.object({
        ...BaseEntityFields,
        title: v.string(),
        meta: v.pipe(v.object({ tag: v.string() }), v.description('Мета')),
      });
      expect(report(gamma({ state }))).toEqual([
        'MAN-02: агрегат gamma.thing state: поле title без description',
        'MAN-02: агрегат gamma.thing state: поле meta.tag без description',
      ]);
    });

    it('поля элементов массива объектов', () => {
      const input = v.object({
        rows: v.pipe(
          v.array(v.object({ n: v.number() })),
          v.description('Строки'),
        ),
      });
      expect(report(gamma({ input }))).toEqual([
        'MAN-02: UC gamma.doIt input: поле rows[].n без description',
      ]);
    });

    it('пустое и пробельное описание — как отсутствующее', () => {
      const input = v.object({
        a: F.string(''),
        b: v.pipe(v.object({ c: F.int('  ') }), v.description('Б')),
      });
      expect(report(gamma({ input }))).toEqual([
        'MAN-02: UC gamma.doIt input: поле a без description',
        'MAN-02: UC gamma.doIt input: поле b.c без description',
      ]);
    });

    const inner = v.object({ n: F.int(' ') });

    it.each<[string, v.GenericSchema, string]>([
      ['списка', v.array(inner), 'x[].n'],
      ['кортежа', v.tuple([F.string('А'), inner]), 'x[].n'],
      ['хвоста кортежа', v.tupleWithRest([F.string('А')], inner), 'x[].n'],
      ['словаря', v.record(v.string(), inner), 'x{}.n'],
      ['allOf', v.intersect([inner, v.object({ b: F.int('Б') })]), 'x.n'],
    ])('пустое описание внутри %s', (_name, field, path) => {
      const input = v.object({ x: v.pipe(field, v.description('Х')) });
      expect(report(gamma({ input }))).toEqual([
        `MAN-02: UC gamma.doIt input: поле ${path} без description`,
      ]);
    });
  });

  describe('MAN-03 — JSON Schema', () => {
    it('непереводимая схема — нарушение, MAN-02 для неё молчит', () => {
      const input = v.object({ x: v.custom<string>(() => true) });
      const [first, ...rest] = report(gamma({ input }));
      expect(first).toStartWith(
        'MAN-03: UC gamma.doIt input: не переводится в JSON Schema — ',
      );
      expect(rest).toEqual([]);
    });

    it('v.trim — в нарушении замена, а сама замена переводится', () => {
      const trimmed = (x: v.GenericSchema) =>
        report(gamma({ input: v.object({ x }) }));
      expect(trimmed(v.pipe(F.string('Х'), v.trim()))[0]).toContain(
        "v.pipe(F.string('…'), v.transform((s) => s.trim()), v.nonEmpty())",
      );
      expect(trimmed(v.pipe(F.string('Х'), v.trim()))[0]).toContain(
        'описание и пределы — до transform',
      );
      expect(trimmed(v.pipe(F.string('Х'), v.toLowerCase()))[0]).not.toContain(
        'Вместо v.trim()',
      );
      expect(
        trimmed(
          v.pipe(
            F.string('Х'),
            v.transform((s) => s.trim()),
            v.nonEmpty(),
          ),
        ),
      ).toEqual([]);
    });

    it('проверка-уточнение под v.forward — не нарушение (D-115)', () => {
      const input = v.pipe(
        v.object({
          a: v.pipe(v.number(), v.description('Начало')),
          b: v.pipe(v.number(), v.description('Конец')),
        }),
        v.forward(
          v.partialCheck([['a'], ['b']], (x) => x.a <= x.b),
          ['b'],
        ),
      );
      expect(report(gamma({ input }))).toEqual([]);
    });
  });

  describe('MAN-06 — связность', () => {
    it('неопубликованное событие и висячий подписчик', () => {
      const beta = ModuleDef.define({ ...BetaModuleDef, useCases: [] });
      const alpha = ModuleDef.define({ ...AlphaModuleDef, dependsOn: [beta] });
      expect(report(alpha)).toEqual([
        'MAN-06: ER alpha.addNote: UC getItem не входит ни в один модуль',
        'MAN-06: ER alpha.addNote слушает beta.item.created, которое никто не публикует',
        'MAN-06: событие beta.item.created никто не публикует',
      ]);
    });

    it('операция трогает агрегат и публикует событие чужого модуля', () => {
      const er = EventReactionDef.define({
        ...AddNoteErDef,
        touches: [ItemArDef],
        emits: [ItemEvents.created],
      });
      const alpha = ModuleDef.define({
        ...AlphaModuleDef,
        reactions: [er],
      });
      expect(report(alpha)).toEqual([
        'MAN-06: ER alpha.addNote: публикует событие beta.item.created другого модуля',
        'MAN-06: событие alpha.note.added никто не публикует',
        'MAN-13: ER alpha.addNote: агрегат beta.item модуля beta',
      ]);
    });

    it('Def вне модулей: агрегат UC, событие и ошибка', () => {
      const LostErrors = ErrorDef.define('LOST', {
        GONE: { kind: 'not_found', label: 'Нет', description: 'Пропало.' },
      });
      const uc = UseCaseDef.define({
        ...CreateItemUcDef,
        aggregate: NoteArDef,
        errors: [LostErrors.GONE],
      });
      const beta = ModuleDef.define({ ...BetaModuleDef, useCases: [uc] });
      expect(report(beta)).toEqual([
        'MAN-06: UC beta.createItem: агрегат note не входит ни в один модуль',
        'MAN-06: UC beta.createItem: ошибка LOST_GONE не входит ни в один модуль',
      ]);
    });

    it('подписка на событие вне модулей', () => {
      const er = EventReactionDef.define({
        ...AddNoteErDef,
        on: [NoteEvents.added],
        emits: [],
        calls: [],
      });
      const beta = ModuleDef.define({
        ...BetaModuleDef,
        aggregates: [ItemArDef],
        reactions: [er],
      });
      expect(report(beta)).toContain(
        'MAN-06: ER beta.addNote: событие alpha.note.added не входит ни в один модуль',
      );
    });
  });

  describe('MAN-13 — один UoW — один модуль (D-28)', () => {
    const man13 = (...roots: AnyModuleDef[]): string[] =>
      report(...roots).filter((l) => l.startsWith('MAN-13'));

    it('UC, ER и Job с агрегатом чужого модуля — нарушение', () => {
      const uc = UseCaseDef.define({
        ...CreateItemUcDef,
        name: 'createNote',
        aggregate: ItemArDef,
      });
      const er = EventReactionDef.define({
        ...AddNoteErDef,
        touches: [NoteArDef, ItemArDef],
      });
      const job = JobDef.define({ ...PurgeNotesJobDef, scans: [ItemArDef] });
      const alpha = ModuleDef.define({
        ...AlphaModuleDef,
        useCases: [uc],
        reactions: [er],
        jobs: [job],
      });
      expect(man13(alpha)).toEqual([
        'MAN-13: UC alpha.createNote: агрегат beta.item модуля beta',
        'MAN-13: ER alpha.addNote: агрегат beta.item модуля beta',
        'MAN-13: Job alpha.purgeNotes: агрегат beta.item модуля beta',
      ]);
    });

    it('агрегаты своего модуля — без нарушений', () => {
      expect(man13(AlphaModuleDef)).toEqual([]);
    });
  });

  describe('MAN-08 — FQN событий', () => {
    it('префикс не совпадает с модулем и агрегатом', () => {
      const events = EventDef.define('gamma.other', {
        happened: {
          label: 'Случилось',
          description: 'Что-то случилось.',
          payload: v.object({}),
        },
      });
      expect(report(gamma({ events }))).toEqual([
        'MAN-08: событие gamma.other.happened агрегата gamma.thing: ожидается префикс gamma.thing.',
      ]);
    });
  });

  describe('ARC-04 — ссылки Def ⊆ dependsOn', () => {
    it('событие и UC из calls модуля вне dependsOn', () => {
      const alpha = ModuleDef.define({ ...AlphaModuleDef, dependsOn: [] });
      expect(report(alpha, BetaModuleDef)).toEqual([
        'ARC-04: ER alpha.addNote: событие beta.item.created модуля beta, которого нет в dependsOn alpha',
        'ARC-04: ER alpha.addNote: UC beta.getItem модуля beta, которого нет в dependsOn alpha',
      ]);
    });

    it('calls UC и Job — тоже ⊆ dependsOn', () => {
      const ShowUcDef = UseCaseDef.define({
        name: 'showNote',
        label: 'Показать заметку',
        description: 'Заметка с позицией каталога.',
        type: 'query',
        aggregate: NoteArDef,
        callers: ['user'],
        policy: allowAll,
        calls: [GetItemUcDef],
        input: v.object({}),
        output: v.object({}),
        errors: [],
      });
      const alpha = ModuleDef.define({
        ...AlphaModuleDef,
        dependsOn: [],
        useCases: [ShowUcDef],
        reactions: [],
        jobs: [JobDef.define({ ...PurgeNotesJobDef, calls: [GetItemUcDef] })],
      });
      const arc04 = report(alpha, BetaModuleDef).filter((l) =>
        l.startsWith('ARC-04'),
      );
      expect(arc04).toEqual([
        'ARC-04: UC alpha.showNote: UC beta.getItem модуля beta, которого нет в dependsOn alpha',
        'ARC-04: Job alpha.purgeNotes: UC beta.getItem модуля beta, которого нет в dependsOn alpha',
      ]);
    });
  });

  describe('MAN-05 — calls (D-42)', () => {
    const withCalls = (calls: AnyUseCaseDef[], extra: AnyUseCaseDef[] = []) =>
      ModuleDef.define({
        ...AlphaModuleDef,
        useCases: extra,
        reactions: [EventReactionDef.define({ ...AddNoteErDef, calls })],
      });

    it('UC своего модуля в calls — нарушение', () => {
      const OwnUcDef = UseCaseDef.define({
        ...GetItemUcDef,
        name: 'getNote',
        aggregate: NoteArDef,
        errors: [],
      });
      expect(report(withCalls([OwnUcDef], [OwnUcDef]))).toEqual([
        'MAN-05: ER alpha.addNote: UC alpha.getNote своего модуля — calls только для UC других модулей',
      ]);
    });

    it('вызываемый UC не допускает system в callers — нарушение', () => {
      expect(report(withCalls([CreateItemUcDef]))).toEqual([
        'MAN-05: ER alpha.addNote: UC beta.createItem не объявляет system в callers',
      ]);
    });

    it('UC вне модулей в calls — MAN-06', () => {
      const LostUcDef = UseCaseDef.define({ ...GetItemUcDef, name: 'lost' });
      expect(report(withCalls([LostUcDef]))).toEqual([
        'MAN-06: ER alpha.addNote: UC lost не входит ни в один модуль',
      ]);
    });
  });

  describe('MAN-14 — query вызывает только query (D-89)', () => {
    const WriteItemUcDef = UseCaseDef.define({
      ...CreateItemUcDef,
      name: 'writeItem',
      callers: ['user', 'system'],
    });
    const betaWith = ModuleDef.define({
      ...BetaModuleDef,
      useCases: [...BetaModuleDef.useCases, WriteItemUcDef],
    });
    const alphaWith = (
      type: 'query' | 'command',
      calls: AnyUseCaseDef[],
    ): AnyModuleDef => {
      const CallerUcDef = UseCaseDef.define({
        name: 'showNote',
        label: 'Показать заметку',
        description: 'Заметка с позицией каталога.',
        type,
        aggregate: NoteArDef,
        callers: ['user'],
        policy: allowAll,
        calls,
        input: v.object({}),
        output: v.object({}),
        errors: [],
      });
      return ModuleDef.define({
        ...AlphaModuleDef,
        dependsOn: [betaWith],
        useCases: [CallerUcDef],
        reactions: [],
        jobs: [],
      });
    };
    const man14 = (m: AnyModuleDef): string[] =>
      report(m, betaWith).filter((l) => l.startsWith('MAN-14'));

    it('query с command в calls — нарушение с именами обоих UC', () => {
      const lines = man14(alphaWith('query', [WriteItemUcDef]));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('alpha.showNote');
      expect(lines[0]).toContain('beta.writeItem');
    });

    it('query с query в calls — без нарушения', () => {
      expect(man14(alphaWith('query', [GetItemUcDef]))).toEqual([]);
    });

    it('command с command в calls — MAN-14 не касается', () => {
      expect(man14(alphaWith('command', [WriteItemUcDef]))).toEqual([]);
    });
  });

  describe('ARC-05 — dependsOn без циклов', () => {
    it('цикл назван путём', () => {
      const deps: AnyModuleDef[] = [];
      const a = ModuleDef.define({ ...gamma(), name: 'a', dependsOn: deps });
      const b = ModuleDef.define({ ...gamma(), name: 'b', dependsOn: [a] });
      deps.push(b);
      expect(report(a).filter((m) => m.startsWith('ARC-05'))).toEqual([
        'ARC-05: цикл dependsOn: a → b → a',
      ]);
    });
  });

  describe('ERR-04 — коды ошибок', () => {
    it('один код у разных Def', () => {
      const Twin = ErrorDef.define('ITEM', {
        NOT_FOUND: { kind: 'not_found', label: 'Нет', description: 'Нет.' },
      });
      const twinAr = AggregateDef.define({
        ...ItemArDef,
        name: 'twin',
        errors: Twin,
      });
      const beta = ModuleDef.define({
        ...BetaModuleDef,
        aggregates: [ItemArDef, twinAr],
      });
      expect(report(beta)).toContain(
        'ERR-04: код ITEM_NOT_FOUND объявлен в 2 разных Def',
      );
    });

    it('совпадение с базовой ошибкой ядра', () => {
      const m = gamma({
        errorPrefix: '',
        errors: {
          UNAUTHORIZED: {
            kind: 'unauthorized',
            label: 'Нельзя',
            description: 'Нельзя.',
          },
        },
      });
      expect(report(m)).toEqual([
        'ERR-04: ошибка UNAUTHORIZED агрегата gamma.thing: ожидается префикс THING_',
        'ERR-04: код UNAUTHORIZED объявлен в 2 разных Def',
      ]);
    });

    it('агрегат с дефисом — префикс UPPER_SNAKE', () => {
      const StudyGroupErrors = ErrorDef.define('STUDY_GROUP', {
        GONE: { kind: 'not_found', label: 'Нет', description: 'Нет.' },
      });
      const studyGroupAr = AggregateDef.define({
        ...ItemArDef,
        name: 'study-group',
        errors: StudyGroupErrors,
      });
      const beta = ModuleDef.define({
        ...BetaModuleDef,
        aggregates: [ItemArDef, studyGroupAr],
      });
      expect(report(beta).filter((m) => m.startsWith('ERR-04'))).toEqual([]);
    });

    it('префикс не совпадает с агрегатом', () => {
      const m = gamma({
        errorPrefix: 'THINGS',
        errors: {
          LOST: { kind: 'not_found', label: 'Нет', description: 'Нет.' },
        },
      });
      expect(report(m)).toEqual([
        'ERR-04: ошибка THINGS_LOST агрегата gamma.thing: ожидается префикс THING_',
      ]);
    });
  });

  describe('MAN-12 — отказы переходов из группы ошибок агрегата', () => {
    it('ошибка отказа чужой группы', () => {
      const Foreign = ErrorDef.define('OTHER', {
        CLOSED: { kind: 'conflict', label: 'Закрыта', description: 'Чужая.' },
      });
      const Own = ErrorDef.define('DOOR', {
        OPEN: { kind: 'conflict', label: 'Открыта', description: 'Своя.' },
      });
      const DoorEvents = EventDef.define('delta.door', {});
      const DoorArDef = AggregateDef.define({
        name: 'door',
        label: 'Дверь',
        description: 'Дверь для фикстуры переходов.',
        state: v.object({
          ...BaseEntityFields,
          status: F.picklist(['open', 'closed'], 'Положение'),
        }),
        statuses: { open: { label: 'Открыта' }, closed: { label: 'Закрыта' } },
        transitions: {
          close: {
            from: ['open'],
            to: 'closed',
            rejects: { closed: Foreign.CLOSED },
          },
          open: { from: ['closed'], to: 'open', rejects: { open: Own.OPEN } },
        },
        events: DoorEvents,
        errors: Own,
      });
      const m = ModuleDef.define({
        name: 'delta',
        label: 'Дельта',
        description: 'Модуль фикстуры переходов.',
        dependsOn: [],
        aggregates: [DoorArDef],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(report(m).filter((l) => l.startsWith('MAN-12'))).toEqual([
        'MAN-12: агрегат delta.door, переход close: отказ OTHER_CLOSED не из ошибок агрегата',
      ]);
    });

    it('повтор (`idempotent`) с отказом для `to`: граф показал бы отказ, которого нет', () => {
      const Own = ErrorDef.define('DOOR', {
        CLOSED: { kind: 'conflict', label: 'Закрыта', description: 'Своя.' },
      });
      const DoorEvents = EventDef.define('delta.door', {});
      const DoorArDef = AggregateDef.define({
        name: 'door',
        label: 'Дверь',
        description: 'Дверь для фикстуры переходов.',
        state: v.object({
          ...BaseEntityFields,
          status: F.picklist(['open', 'closed'], 'Положение'),
        }),
        statuses: { open: { label: 'Открыта' }, closed: { label: 'Закрыта' } },
        transitions: {
          close: {
            from: ['open'],
            to: 'closed',
            idempotent: true,
            // @ts-expect-error отказ для `to` у повтора — тип ловит, тест — для обхода типа
            rejects: { closed: Own.CLOSED },
          },
        },
        events: DoorEvents,
        errors: Own,
      });
      const m = ModuleDef.define({
        name: 'delta',
        label: 'Дельта',
        description: 'Модуль фикстуры переходов.',
        dependsOn: [],
        aggregates: [DoorArDef],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(report(m).filter((l) => l.startsWith('MAN-12'))).toEqual([
        'MAN-12: агрегат delta.door, переход close: отказ DOOR_CLOSED для статуса closed, а из него — повтор (idempotent)',
      ]);
    });

    it('отказ для статуса из `from`: граф показал бы отказ, а переход идёт', () => {
      const Own = ErrorDef.define('DOOR', {
        OPEN: { kind: 'conflict', label: 'Открыта', description: 'Своя.' },
        CLOSED: { kind: 'conflict', label: 'Закрыта', description: 'Своя.' },
      });
      const DoorEvents = EventDef.define('delta.door', {});
      const DoorArDef = AggregateDef.define({
        name: 'door',
        label: 'Дверь',
        description: 'Дверь для фикстуры переходов.',
        state: v.object({
          ...BaseEntityFields,
          status: F.picklist(['open', 'closed'], 'Положение'),
        }),
        statuses: { open: { label: 'Открыта' }, closed: { label: 'Закрыта' } },
        transitions: {
          close: {
            from: ['open'],
            to: 'closed',
            // @ts-expect-error отказ для статуса из `from` — тип ловит, тест — для обхода типа
            rejects: { open: Own.OPEN, closed: Own.CLOSED },
          },
        },
        events: DoorEvents,
        errors: Own,
      });
      const m = ModuleDef.define({
        name: 'delta',
        label: 'Дельта',
        description: 'Модуль фикстуры переходов.',
        dependsOn: [],
        aggregates: [DoorArDef],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(report(m).filter((l) => l.startsWith('MAN-12'))).toEqual([
        'MAN-12: агрегат delta.door, переход close: отказ DOOR_OPEN для статуса open, а из него — переход (from)',
      ]);
    });

    it('повтор (`idempotent`) при статусе `to` в `from`', () => {
      const DoorEvents = EventDef.define('delta.door', {});
      const DoorArDef = AggregateDef.define({
        name: 'door',
        label: 'Дверь',
        description: 'Дверь для фикстуры переходов.',
        state: v.object({
          ...BaseEntityFields,
          status: F.picklist(['open', 'closed'], 'Положение'),
        }),
        statuses: { open: { label: 'Открыта' }, closed: { label: 'Закрыта' } },
        transitions: {
          close: {
            from: ['open', 'closed'],
            to: 'closed',
            // @ts-expect-error `idempotent` при `to` в `from` — тип ловит, тест — для обхода типа
            idempotent: true,
            rejects: {},
          },
        },
        events: DoorEvents,
        errors: {},
      });
      const m = ModuleDef.define({
        name: 'delta',
        label: 'Дельта',
        description: 'Модуль фикстуры переходов.',
        dependsOn: [],
        aggregates: [DoorArDef],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(report(m).filter((l) => l.startsWith('MAN-12'))).toEqual([
        'MAN-12: агрегат delta.door, переход close: повтор (idempotent) при статусе closed в from — переход и повтор сразу',
      ]);
    });
  });

  describe('MAN-06 — внешний модуль (только контракт)', () => {
    const OuterEvents = EventDef.define('outer.item', {
      appeared: {
        label: 'Появилась',
        description: 'Запись появилась во внешней системе.',
        exposed: true,
        payload: v.object({ itemId: F.uuid('записи') }),
      },
    });
    const OuterItemArDef = AggregateDef.define({
      name: 'item',
      label: 'Запись',
      description: 'Запись внешнего модуля.',
      state: v.object({ ...BaseEntityFields }),
      events: OuterEvents,
      errors: ErrorDef.define('ITEM', {}),
    });
    const outer = (over: Partial<AnyModuleDef> = {}) =>
      ModuleDef.define({
        name: 'outer',
        label: 'Внешний',
        description: 'Модуль вне приложения: известен только контракт.',
        external: true,
        dependsOn: [],
        aggregates: [OuterItemArDef],
        useCases: [],
        reactions: [],
        jobs: [],
        ...over,
      });

    it('события внешнего модуля публикует внешняя сторона — подписка допустима', () => {
      const Outer = outer();
      const WatchErDef = EventReactionDef.define({
        name: 'watchOuter',
        label: 'Следить',
        description: 'Реагирует на внешнее событие.',
        on: [OuterEvents.appeared],
        touches: [],
        calls: [],
        emits: [],
      });
      const inner = ModuleDef.define({
        name: 'inner',
        label: 'Внутренний',
        description: 'Слушает внешний модуль.',
        dependsOn: [Outer],
        aggregates: [],
        useCases: [],
        reactions: [WatchErDef],
        jobs: [],
      });
      expect(report(inner).filter((l) => l.startsWith('MAN-06'))).toEqual([]);
    });

    const OuterGetUcDef = UseCaseDef.define({
      name: 'getOuterItem',
      label: 'Внешняя запись',
      description: 'Запись внешнего модуля — Def без реализации.',
      type: 'query',
      aggregate: OuterItemArDef,
      callers: ['system'],
      policy: allowAll,
      input: v.object({ itemId: F.uuid('записи') }),
      output: v.object({}),
      errors: [],
    });

    it('Def UC без реализации — контракт, на него ссылаются calls (D-42)', () => {
      const Outer = outer({ useCases: [OuterGetUcDef] });
      const WatchErDef = EventReactionDef.define({
        name: 'watchOuter',
        label: 'Следить',
        description: 'Читает внешнюю запись через фасад.',
        on: [OuterEvents.appeared],
        calls: [OuterGetUcDef],
      });
      const inner = ModuleDef.define({
        name: 'inner',
        label: 'Внутренний',
        description: 'Вызывает UC внешнего модуля.',
        dependsOn: [Outer],
        aggregates: [],
        useCases: [],
        reactions: [WatchErDef],
        jobs: [],
      });
      expect(report(inner)).toEqual([]);
    });

    it('реакция на событие без exposed — нарушение', () => {
      const Hidden = EventDef.define('outer.item', {
        appeared: {
          label: 'Появилась',
          description: 'Запись появилась во внешней системе.',
          payload: v.object({}),
        },
      });
      const Outer = outer({
        aggregates: [
          AggregateDef.define({
            name: 'item',
            label: 'Запись',
            description: 'Запись внешнего модуля.',
            state: v.object({ ...BaseEntityFields }),
            events: Hidden,
            errors: ErrorDef.define('ITEM', {}),
          }),
        ],
      });
      const WatchErDef = EventReactionDef.define({
        name: 'watchOuter',
        label: 'Следить',
        description: 'Реагирует на внешнее событие.',
        on: [Hidden.appeared],
        calls: [],
      });
      const inner = ModuleDef.define({
        name: 'inner',
        label: 'Внутренний',
        description: 'Слушает внешний модуль.',
        dependsOn: [Outer],
        aggregates: [],
        useCases: [],
        reactions: [WatchErDef],
        jobs: [],
      });
      expect(report(inner).filter((l) => l.startsWith('MAN-06'))).toEqual([
        'MAN-06: ER inner.watchOuter слушает outer.item.appeared внешнего модуля outer, а событие не публичное (exposed)',
      ]);
    });

    it('у внешнего модуля нет ER и Job', () => {
      const m = outer({ jobs: [PurgeNotesJobDef] });
      expect(report(m)).toContain(
        'MAN-06: модуль outer внешний — ER и Job у него не объявляются',
      );
    });
  });

  describe('доменные правила UC', () => {
    const itemExists = (label = 'Позиция есть') =>
      DomainRuleDef.define({
        name: 'itemExists',
        label,
        description: 'Действие допустимо только над существующей позицией.',
        error: ItemErrors.NOT_FOUND,
        check: (_: unknown) => ok(),
      });
    const withRules = (
      rules: readonly ReturnType<typeof itemExists>[],
      errors = [ItemErrors.NOT_FOUND],
    ) =>
      ModuleDef.define({
        ...BetaModuleDef,
        useCases: [UseCaseDef.define({ ...CreateItemUcDef, errors, rules })],
      });

    it('объявленная ошибка правила — без нарушений', () => {
      expect(report(withRules([itemExists()]))).toEqual([]);
    });

    it('ERR-02: ошибка правила не объявлена в errors UC', () => {
      expect(report(withRules([itemExists()], []))).toEqual([
        'ERR-02: UC beta.createItem: ошибка ITEM_NOT_FOUND правила itemExists не объявлена в errors',
      ]);
    });

    it('DOM-16: одно правило дважды в rules UC', () => {
      const rule = itemExists();
      expect(report(withRules([rule, rule]))).toEqual([
        'DOM-16: UC beta.createItem: правило itemExists указано в rules дважды',
      ]);
    });

    it('MAN-01: пустой label правила', () => {
      expect(report(withRules([itemExists(' ')]))).toEqual([
        'MAN-01: правило beta.item.itemExists: пустой label',
      ]);
    });

    it('MAN-01: правило чужого модуля — заголовок по владельцу ошибки', () => {
      const m = ModuleDef.define({
        ...AlphaModuleDef,
        useCases: [
          UseCaseDef.define({
            ...CreateItemUcDef,
            name: 'noteItem',
            aggregate: NoteArDef,
            emits: [],
            errors: [ItemErrors.NOT_FOUND],
            rules: [itemExists(' ')],
          }),
        ],
      });
      expect(report(m).filter((l) => l.startsWith('MAN-01'))).toEqual([
        'MAN-01: правило beta.item.itemExists: пустой label',
      ]);
    });
  });

  describe('MAN-16 — имена одного пространства графа уникальны (D-95)', () => {
    const man16 = (...roots: AnyModuleDef[]) =>
      report(...roots).filter((l) => l.startsWith('MAN-16'));

    const ClashEvents = EventDef.define('clash.thing', {
      checked: {
        label: 'Проверено',
        description: 'Вещь проверена.',
        payload: v.object({}),
      },
    });
    const ClashErrors = ErrorDef.define('THING', {
      DUPLICATE: {
        kind: 'conflict',
        label: 'Дубль',
        description: 'Такая вещь уже есть.',
      },
    });
    const ClashArDef = AggregateDef.define({
      name: 'thing',
      label: 'Вещь',
      description: 'Агрегат для коллизий имён.',
      state: v.object({ ...BaseEntityFields }),
      events: ClashEvents,
      errors: ClashErrors,
    });
    const uc = (name: string, over: { rules?: AnyDomainRule[] } = {}) =>
      UseCaseDef.define({
        name,
        label: name,
        description: `UC ${name}.`,
        type: 'command',
        aggregate: ClashArDef,
        callers: ['user'],
        policy: allowAll,
        input: v.object({}),
        output: v.object({}),
        errors: over.rules ? [ClashErrors.DUPLICATE] : [],
        ...(over.rules ? { rules: over.rules } : {}),
      });
    const er = (name: string) =>
      EventReactionDef.define({
        name,
        label: name,
        description: `ER ${name}.`,
        on: [ClashEvents.checked],
        touches: [ClashArDef],
      });
    const clash = (over: {
      aggregates?: (typeof ClashArDef)[];
      useCases?: AnyUseCaseDef[];
      reactions?: ReturnType<typeof er>[];
    }) =>
      ModuleDef.define({
        name: 'clash',
        label: 'Коллизии',
        description: 'Модуль с совпадающими именами.',
        dependsOn: [],
        aggregates: over.aggregates ?? [ClashArDef],
        useCases: over.useCases ?? [],
        reactions: over.reactions ?? [],
        jobs: [],
      });

    it('агрегат и UC с одним именем в модуле', () => {
      expect(man16(clash({ useCases: [uc('thing')] }))).toEqual([
        'MAN-16: агрегат clash.thing и UC clash.thing: одно имя «thing» в модуле clash',
      ]);
    });

    it('UC и ER с одним именем в модуле', () => {
      expect(
        man16(clash({ useCases: [uc('sync')], reactions: [er('sync')] })),
      ).toEqual([
        'MAN-16: UC clash.sync и ER clash.sync: одно имя «sync» в модуле clash',
      ]);
    });

    it('событие и правило одного агрегата — одно имя в агрегате', () => {
      const checked = DomainRuleDef.define({
        name: 'checked',
        label: 'Проверено',
        description: 'Правило с именем события.',
        error: ClashErrors.DUPLICATE,
        check: (_: unknown) => ok(),
      });
      expect(
        man16(clash({ useCases: [uc('doIt', { rules: [checked] })] })),
      ).toEqual([
        'MAN-16: событие clash.thing.checked и правило clash.thing.checked: одно имя «checked» в агрегате clash.thing',
      ]);
    });

    it('имена из разных пространств не пересекаются: событие и UC', () => {
      expect(man16(clash({ useCases: [uc('checked')] }))).toEqual([]);
    });

    it('событие и ошибка одного агрегата — короткое имя совпало с кодом', () => {
      const GadgetArDef = AggregateDef.define({
        name: 'gadget',
        label: 'Прибор',
        description: 'Событие названо кодом ошибки.',
        state: v.object({ ...BaseEntityFields }),
        events: EventDef.define('clash.gadget', {
          GADGET_LOST: {
            label: 'Потерян',
            description: 'Прибор потерян.',
            payload: v.object({}),
          },
        }),
        errors: ErrorDef.define('GADGET', {
          LOST: {
            kind: 'not_found',
            label: 'Потерян',
            description: 'Прибора нет.',
          },
        }),
      });
      const m = ModuleDef.define({
        name: 'clash',
        label: 'Коллизии',
        description: 'Модуль с совпадающими именами.',
        dependsOn: [],
        aggregates: [GadgetArDef],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(man16(m)).toEqual([
        'MAN-16: событие clash.gadget.GADGET_LOST и ошибка GADGET_LOST: одно имя «GADGET_LOST» в агрегате clash.gadget',
      ]);
    });

    it('правило, на которое ссылаются два UC, — не коллизия', () => {
      const once = DomainRuleDef.define({
        name: 'once',
        label: 'Один раз',
        description: 'Правило двух UC.',
        error: ClashErrors.DUPLICATE,
        check: (_: unknown) => ok(),
      });
      const useCases = [
        uc('first', { rules: [once] }),
        uc('second', { rules: [once] }),
      ];
      expect(man16(clash({ useCases }))).toEqual([]);
    });

    it('два модуля с одним именем в замыкании dependsOn', () => {
      const twin = clash({ aggregates: [] });
      const host = ModuleDef.define({
        name: 'host',
        label: 'Хозяин',
        description: 'Зависит от модуля с занятым именем.',
        dependsOn: [twin],
        aggregates: [],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      expect(man16(clash({}), host)).toEqual([
        'MAN-16: модуль clash и модуль clash: одно имя «clash» в приложении',
      ]);
    });
  });
});
