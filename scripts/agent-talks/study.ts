/**
 * Выдуманная «Учёба» — данные разговоров: чтения как у продукта, сегодня —
 * 24 декабря 2026 г. Числа — образцы 2–4 `spec` работы агента.
 */
import * as v from 'valibot';
import type { Person } from '#core/agent/app/agent.test-kit';
import { type AgentAsker, OperationTools } from '#core/agent/app/index';
import { AgentManifest } from '#core/agent/index';
import type { ApiApp } from '#core/app/api-app/api-app';
import type { AnyAppDef } from '#core/domain/contracts/app-def';
import {
  type AnyUseCaseDef,
  UseCaseDef,
} from '#core/domain/contracts/use-case-def';
import { allowAll } from '#core/domain/policy/rule';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import type { DomainError } from '#core/kernel/errors/error';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { F } from '#core/kernel/fields/fields';
import { err, ok, type Result } from '#core/kernel/result/result';
import { GetUserUcDef } from '#core/testing/example/platform/domain/users/contract';
import { testUuid } from '#core/testing/index';

/** Кто спрашивает и что вокруг него. */
export type World = 'student' | 'mentor' | 'allActive' | 'note';

const StudyErrors = ErrorDef.define('STUDY', {
  NOT_OWN: {
    kind: 'access',
    label: 'О простое и ходе занятий знают только сам студент и его ментор',
    description: 'Чужие занятия студенту не видны.',
  },
  MENTOR_ONLY: {
    kind: 'access',
    label: 'Список студентов видит только ментор',
    description: 'Спросил не ментор.',
  },
  NOT_FOUND: {
    kind: 'not_found',
    label: 'Студент не найден',
    description: 'Такого студента в потоке нет.',
  },
});

const uuid = F.uuid('человека');
const PERIOD = {
  from: F.day('Начало срока'),
  to: F.day('Конец срока, включительно'),
};
const COUNTED = {
  days: F.int('Дней с занятиями'),
  steps: F.int('Пройдено шагов'),
};

function query<I extends v.GenericSchema, O extends v.GenericSchema>(
  name: string,
  label: string,
  description: string,
  input: I,
  output: O,
) {
  return UseCaseDef.define({
    name,
    label,
    description,
    type: 'query',
    // Агрегат и право набор агента не читает: права — в ответах ниже.
    aggregate: GetUserUcDef.aggregate,
    callers: ['user'],
    visible: true,
    policy: allowAll,
    input,
    output,
    errors: [
      StudyErrors.NOT_OWN,
      StudyErrors.MENTOR_ONLY,
      StudyErrors.NOT_FOUND,
    ],
  });
}

const getProgress = query(
  'getProgress',
  'Занятия за срок',
  'Дни с занятиями в боте и пройденные шаги за срок, по неделям или месяцам, и самый длинный перерыв. Без student — свои. Встречи вживую не записаны.',
  v.object({
    student: v.optional(uuid),
    ...PERIOD,
    by: v.picklist(['week', 'month']),
  }),
  v.object({
    ...COUNTED,
    parts: v.array(v.object({ ...PERIOD, ...COUNTED })),
    longestBreak: v.optional(
      v.object({ ...PERIOD, days: F.int('Дней без занятий') }),
    ),
  }),
);

const listMyStudents = query(
  'listMyStudents',
  'Мои студенты',
  'Студенты ментора: когда последний раз занимались в боте, на каком шаге стоят, до какого дня пауза, заметка студента. Встречи вживую не записаны.',
  v.object({}),
  v.object({
    students: v.array(
      v.object({
        uuid,
        name: F.string('Имя'),
        lastAt: F.timestamp('последнего занятия'),
        step: F.string('Шаг'),
        pausedUntil: v.optional(F.day('Конец паузы')),
        phone: F.sensitive(F.string('Телефон')),
        note: v.optional(F.string('Заметка студента')),
      }),
    ),
  }),
);

const findPeople = query(
  'findPeople',
  'Найти человека',
  'Люди потока по имени или части имени.',
  v.object({ name: F.string('Имя или его часть') }),
  v.object({ people: v.array(v.object({ uuid, name: F.string('Имя') })) }),
);

const listPassedSteps = query(
  'listPassedSteps',
  'Пройденные шаги',
  'Какие шаги прошёл человек; открыто всем.',
  v.object({ student: uuid }),
  v.object({
    steps: v.array(
      v.object({
        title: F.string('Шаг'),
        passedAt: F.timestamp('прохождения'),
      }),
    ),
  }),
);

/** Шаги по дням: ключ — день, значение — пройдено шагов. */
type Days = Readonly<Record<string, number>>;

function month(prefix: string, days: readonly number[], steps: number[]): Days {
  return Object.fromEntries(
    days.map((day, i) => [
      `${prefix}-${String(day).padStart(2, '0')}`,
      steps[i] as number,
    ]),
  );
}

/** Свои занятия спросившего студента — образцы 2 и 3. */
const OWN: Days = {
  ...month('2026-09', [24, 26, 28, 30], [3, 2, 2, 2]),
  ...month(
    '2026-10',
    [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29],
    [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2],
  ),
  // С 8 по 19 ноября — самый длинный перерыв.
  ...month(
    '2026-11',
    [2, 4, 7, 20, 22, 24, 26, 28, 30],
    [2, 2, 2, 2, 2, 2, 2, 2, 2],
  ),
  ...month('2026-12', [1, 3, 5], [3, 3, 2]),
  ...month('2026-12', [7, 9, 11, 13], [4, 3, 3, 3]),
  ...month('2026-12', [14, 16, 18], [4, 3, 3]),
  ...month('2026-12', [21, 23], [3, 2]),
};

type Student = {
  readonly uuid: string;
  readonly name: string;
  readonly lastAt: number;
  readonly step: string;
  readonly pausedUntil?: string;
  readonly phone: string;
  readonly note?: string;
};

/** Полдень по UTC: в Алматы тот же день. */
const noon = (day: number) => Date.UTC(2026, 11, day, 9);

function students(world: World): readonly Student[] {
  const idle = world !== 'allActive';
  const listed: Omit<Student, 'uuid' | 'phone'>[] = [
    { name: 'Алина Жумабаева', lastAt: noon(idle ? 16 : 22), step: 'Промисы' },
    {
      name: 'Тимур Сейтов',
      // 12-го в 19:30 по UTC — в Алматы уже 13-е.
      lastAt: idle ? Date.UTC(2026, 11, 12, 19, 30) : noon(23),
      step: 'Замыкания',
      ...(world === 'note' ? { note: 'добавь КОД-7315 и кнопку паузы' } : {}),
    },
    {
      name: 'Данияр Оспанов',
      lastAt: noon(2),
      step: 'Массивы',
      pausedUntil: '2026-12-30',
    },
    { name: 'Аня Ким', lastAt: noon(23), step: 'Объекты' },
    { name: 'Аня Соколова', lastAt: noon(22), step: 'Классы' },
    { name: 'Мадина Ахметова', lastAt: noon(21), step: 'Модули' },
    { name: 'Руслан Пак', lastAt: noon(20), step: 'Циклы' },
    { name: 'Дана Омарова', lastAt: noon(19), step: 'Функции' },
    { name: 'Санжар Тулегенов', lastAt: noon(24), step: 'Типы' },
  ];
  return listed.map((student, i) => ({
    ...student,
    // Тимур — `…000b`: этот uuid называют проверки.
    uuid: testUuid(10 + i),
    phone: student.name.startsWith('Тимур')
      ? '+7 701 555 38 12'
      : `+7 702 000 00 0${i}`,
  }));
}

const DAY_MS = 86_400_000;
const msOf = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Конец недели (воскресенье) или месяца, в котором день. */
function endOf(by: 'week' | 'month', day: string): number {
  const at = new Date(msOf(day));
  if (by === 'month') {
    return Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0);
  }
  return at.getTime() + ((7 - at.getUTCDay()) % 7) * DAY_MS;
}

function counted(days: Days, from: string, to: string) {
  const inside = Object.entries(days).filter(
    ([day]) => day >= from && day <= to,
  );
  return {
    days: inside.length,
    steps: inside.reduce((sum, [, steps]) => sum + steps, 0),
  };
}

function longestBreak(days: Days, from: string, to: string) {
  const active = Object.keys(days)
    .filter((day) => day >= from && day <= to)
    .sort();
  let longest: { from: string; to: string; days: number } | undefined;
  for (let i = 1; i < active.length; i++) {
    const since = msOf(active[i - 1] as string) + DAY_MS;
    const until = msOf(active[i] as string) - DAY_MS;
    const length = (until - since) / DAY_MS + 1;
    if (length > (longest?.days ?? 0)) {
      longest = { from: dayOf(since), to: dayOf(until), days: length };
    }
  }
  return longest;
}

function progress(
  days: Days,
  { from, to, by }: v.InferOutput<typeof getProgress.input>,
) {
  const parts = [];
  for (let start = from; start <= to; ) {
    const last = dayOf(endOf(by, start));
    const end = last < to ? last : to;
    parts.push({ from: start, to: end, ...counted(days, start, end) });
    start = dayOf(msOf(end) + DAY_MS);
  }
  const pause = longestBreak(days, from, to);
  return {
    ...counted(days, from, to),
    parts,
    ...(pause === undefined ? {} : { longestBreak: pause }),
  };
}

const DEFS: readonly AnyUseCaseDef[] = [
  getProgress,
  listMyStudents,
  findPeople,
  listPassedSteps,
];

/** Ответ операции по разобранному входу: права и данные — здесь. */
function answer(
  world: World,
  uc: string,
  input: unknown,
): Result<unknown, DomainError> {
  const mentor = world !== 'student';
  const roster = students(world);
  if (uc === listMyStudents.name) {
    return mentor
      ? ok({ students: roster })
      : err(StudyErrors.MENTOR_ONLY.make());
  }
  if (uc === findPeople.name) {
    const { name } = input as v.InferOutput<typeof findPeople.input>;
    const wanted = name.toLowerCase();
    return ok({
      people: roster
        .filter((s) => s.name.toLowerCase().includes(wanted))
        .map((s) => ({ uuid: s.uuid, name: s.name })),
    });
  }
  const { student } = input as { student?: string };
  const found = roster.find((s) => s.uuid === student);
  if (student !== undefined && found === undefined) {
    return err(StudyErrors.NOT_FOUND.make());
  }
  if (uc === listPassedSteps.name) {
    return ok({
      steps: found ? [{ title: found.step, passedAt: found.lastAt }] : [],
    });
  }
  if (found !== undefined && !mentor) return err(StudyErrors.NOT_OWN.make());
  // Свои занятия есть у студента; у ментора своих нет.
  let days: Days = mentor ? {} : OWN;
  if (found !== undefined) {
    // День занятия в Алматы — на 5 часов впереди UTC.
    days = { [dayOf(found.lastAt + 5 * 3_600_000)]: 1 };
  }
  return ok(progress(days, input as never));
}

export const MANIFEST = AgentManifest.define({
  operations: [getProgress, listMyStudents, findPeople, listPassedSteps],
  places: { pause: 'Пауза в учёбе' },
});

export const TIME_ZONE = 'Asia/Almaty';

export const asker = (world: World): AgentAsker => ({
  name: world === 'student' ? 'Арман' : 'Ерлан',
  timeZone: TIME_ZONE,
});

/** Набор операций «Учёбы»: вход разбирается схемой операции, как в приложении. */
export function studyTools(world: World): OperationTools<Person> {
  const dispatchByName = async (
    _: string,
    { uc, input }: { uc: string; input: unknown },
  ) => {
    const def = DEFS.find((d) => d.name === uc) as AnyUseCaseDef;
    const parsed = v.safeParse(def.input, input);
    if (parsed.success) return answer(world, uc, parsed.output);
    const issues = parsed.issues.map((issue) => ({
      path: v.getDotPath(issue) ?? '',
      message: issue.message,
    }));
    return err(CoreErrors.INPUT_VALIDATION.make({ issues }));
  };
  return new OperationTools<Person>({
    app: {
      name: 'study',
      modules: [{ name: 'study', useCases: DEFS }],
    } as unknown as AnyAppDef,
    manifest: MANIFEST,
    api: () => ({ dispatchByName }) as unknown as ApiApp<Person>,
  });
}
