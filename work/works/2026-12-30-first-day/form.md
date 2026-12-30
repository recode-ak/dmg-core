# Форма: чтение в `gen uc`, отказ «слоя нет», строка о `contract.ts` (DISC-157, п. 1, 4, 5)

Черновик проверен. Свежий `single`-проект с `list-*`, `get-*`, `create-*` даёт `bun run check` с кодом 0. Семь существующих тестов ядра на черновике красные: они сверяют старый вывод и usage (перечень в §5). Основной репозиторий не менялся.

## 1. Решение

### А. Имя выбирает заготовку, `--as` её переопределяет

**Правило.** Заготовок четыре: `create`, `update`, `get`, `list`. Берётся значение `--as`. Без него берётся первое слово имени, если это `create`, `get` или `list` (до дефиса или всё имя). Любое другое имя даёт `update`, то есть прежнюю команду над существующим агрегатом. `listing`, `getaway`, `find-course` и `change-list` остаются `update`. Новое понятие одно: заготовка.

| Заготовка | Вид | Вход | Выход | Ошибки | Тест |
|---|---|---|---|---|---|
| `create` | command | `{}` | `<a>Id` | нет | прежний |
| `update` | command | `<a>Id` | `{}` | NOT_FOUND | прежний |
| `get` | query | `<a>Id` | `<A>State` | NOT_FOUND | один сценарий: нет агрегата |
| `list` | query | `{}` | `v.array(<A>State)` | `[]` | нет (D-127: своего сценария нет) |

- У чтений нет `emits` и `uow` (MAN-14). Доступ прежний: `callers: ['user']` и `allowAll`, рядом комментарий, как закрыть чужое.
- **Порт умеет только `findById`.** `gen` его не трогает. `list` отвечает `ok([])`, в коде стоит `TODO` с образцом, в выводе — строка, куда добавить выборку.
- **Отказы, код 1:**
  - `Ошибка: --as: ожидается create, update, get или list, получено «query»`
  - `Ошибка: --as: нужно значение — create, update, get или list`
  - `Ошибка: --as — только у gen uc: какую заготовку создать` (прочие виды ядра и виды поставщиков)
- **Usage:** `… [--adopt] [--as create|update|get|list] [--calls <модуль>.<uc>] [--schedule <расписание>]`.
- **Имя обмануло.** До записи это видно в dry-run: первая строка подсказок называет заготовку и другие значения. После записи: удалить Def, реализацию и тест, затем повторить с `--as … --write`. Строки паспорта и карты не дублируются.

**Подсказки `gen uc`, по порядку:**
```
Заготовка: list — чтение списка; другая — --as create|update|get
Список пока пуст: выборка — свой метод find* в порту src/backend/courses/course/course.repo.ts, в json-repo и фейке (node_modules/dmg-core/docs/reference/repo-contract.md)
Событие created публикует UC создания (MAN-06): dmg-core gen uc courses.course create
Вызов: call courses.listCourses
Зовут извне модуля — экран, транспорт, другой модуль (D-45) — добавь в src/platform/domain/courses/contract.ts и поставь по порядку (bun run format): export { ListCoursesUcDef } from './course/uc/list-courses.uc';
<подсказка о фейке — если gen его создал>
```
- Первая строка печатается у каждого `gen uc`, вторая — только у `list`. Тексты: `create — команда, создаёт агрегат`, `update — команда над существующим агрегатом`, `get — чтение одного по id`.
- Строка о `created` теперь зависит от заготовки, а не от имени. Издатель ищется по файлу `create*.uc.ts` или по `<A>Events.created` в файлах `uc/`. Иначе после `enroll --as create` подсказка была бы ложной.

**Def списка** (`list-courses.uc.ts`, домен):
```ts
import { allowAll, UseCaseDef } from 'dmg-core';
import * as v from 'valibot';
import { CourseArDef } from '../course.ar';
import { CourseState } from '../course.state';

export const ListCoursesUcDef = UseCaseDef.define({
  name: 'listCourses',
  label: 'TODO: название операции',
  description: 'TODO: что показывает операция',
  type: 'query',
  aggregate: CourseArDef,
  // Раннер каркаса: … (прежний комментарий, 3 строки)
  callers: ['user'],
  // Чужие записи отсекает выборка, а не право: владелец — из
  // this.subject(caller), не из входа.
  policy: allowAll,
  input: v.object({}),
  // Наружу — всё состояние агрегата; нужна часть —
  // v.pick(CourseState, ['uuid', …]).
  output: v.array(CourseState),
  errors: [],
});
```
**Реализация списка:**
```ts
import { ok } from 'dmg-core';
import { UseCaseFromDef } from 'dmg-core/app';
import {
  type CoursesModuleDef,
  ListCoursesUcDef,
} from '../../../../platform/domain/courses';
import type { CoursesDeps } from '../../courses.module';

export class ListCoursesUc extends UseCaseFromDef<
  typeof ListCoursesUcDef,
  CoursesDeps,
  undefined
> {
  constructor(deps: CoursesDeps, module: typeof CoursesModuleDef) {
    super(ListCoursesUcDef, deps, module);
  }

  protected async load() {
    return ok(undefined);
  }

  protected async execute() {
    // TODO: пока всегда пусто. Выборка — свой метод find* в порту CourseRepo:
    //   const rows = await this.resolve.courseRepo.find…(…);
    //   return ok(rows.map((row) => row.view()));
    return ok([]);
  }
}
```
**Def `get`** — отличия от Def списка (плюс импорт `CourseErrors`):
```ts
  // TODO: allowAll — запись видит любой из callers; только свою —
  // правило CoursePolicy.
  policy: allowAll,
  input: v.object({ courseId: CourseState.entries.uuid }),
  // Наружу — … (те же 2 строки)
  output: CourseState,
  errors: [CourseErrors.NOT_FOUND],
```
**Реализация `get`:**
```ts
import { ok } from 'dmg-core';
import { type ParsedInputOf, UseCaseFromDef } from 'dmg-core/app';
import {
  type CourseAr,
  CourseErrors,
  type CoursesModuleDef,
  GetCourseUcDef,
} from '../../../../platform/domain/courses';
import type { CoursesDeps } from '../../courses.module';

type Input = ParsedInputOf<typeof GetCourseUcDef>;

/** Загруженное: агрегат операции — его видят Policy и `execute`. */
type Loaded = { readonly course: CourseAr };

export class GetCourseUc extends UseCaseFromDef<
  typeof GetCourseUcDef,
  CoursesDeps,
  Loaded
> {
  constructor(deps: CoursesDeps, module: typeof CoursesModuleDef) {
    super(GetCourseUcDef, deps, module);
  }

  protected async load({ courseId }: Input) {
    const course = await this.resolve.courseRepo.findById(courseId);
    return course ? ok({ course }) : CourseErrors.NOT_FOUND.err({ courseId });
  }

  protected async execute(_input: Input, { course }: Loaded) {
    return ok(course.view());
  }
}
```
**Тест `get`** — каркас прежнего теста `update`, один сценарий без проверки `repo.saved`:
```ts
describe('GetCourseUc', () => {
  it('нет агрегата — COURSE_NOT_FOUND', async () => {
    const res = await uc.handle(input, user, trace);
    const error = expectErr(res, 'COURSE_NOT_FOUND');
    expect(error.payload).toEqual(input);
  });
});
```

**Чего форма намеренно не умеет:**
- страницы, фильтры, сортировка;
- выборка в порту;
- UC без агрегата;
- `find-*`, `search-*`, `preview-*` по имени — для них `--as`;
- выход списка объектом `{ items, … }`;
- смена заготовки у уже созданного UC.

### Б. Отказ «слоя нет»
```
Ошибка: слой «ui» не задан в .dmg/config.json (layers) — его просит вид «ui-module» пакета dmg-ui; как подключить — node_modules/dmg-ui/llms.txt
```
Без `llms.txt` конец строки: `…; как подключить — в документах пакета dmg-ui`.

- **Откуда ядро знает.** Вид и пакет есть в реестре видов. Путь считает `ProviderPackage.docs()`: `node_modules/<имя>/llms.txt`, иначе настоящий корень пакета (workspaces), иначе ничего. Контракт `GenProvider` не меняется.
- `GenLayout.place()` бросает `LayerMissingError extends GenError` с прежним текстом, дополняет его `planProvided` в `main.ts`.
- Вызов из скрипта проекта даёт прежний текст. Свои виды ядра слой так не запрашивают, а своих видов помимо поставщиков у проекта не бывает.
- Текст ведёт к инструкции и не велит вписать `layers`: по пробе keeper один этот блок без набора и поставщика графа делает `check` красным.

### В. Строка о `contract.ts`
Текст — последняя строка примера в А. Место — сразу после «Вызов: …», у каждого `gen uc`. Сам файл `gen` не правит (D-45). Слова про `bun run format` добавлены по пробе: строка, дописанная в конец `contract.ts`, роняла `lint` («Sort these exports»).

## 2. Варианты А

| | A1. Имя + `--as` (рекомендую) | A2. Только флаг | A3. Только имя |
|---|---|---|---|
| Агент продукта | `list-courses` сразу даёт чтение | без флага снова команда, как сейчас; о флаге надо знать | как A1 |
| Разработчик | выбор и замена видны в выводе | всё явно, но пишет флаг при каждом чтении | имя обмануло — переделывает руками |
| Автор слоя | ничего: у его видов `--as` — отказ | то же | ничего |
| Почему нет | — | не чинит сам случай | нет выхода при ошибке |

Также отклонено:
- `--type query|command`: не различает одно и список.
- Метод `findAll` в порту от генератора: правит файлы автора, где нет маркеров, и при `allowAll` молча отдаёт все записи.
- `throw` вместо `[]`: свежий UC падал бы при вызове. Цена `[]` — забытая выборка выглядит как «ничего нет»; её показывают подсказка и `TODO` в коде, но `check` её не ловит.

**Основание по именам.** По Def четырёх продуктов: `get-*` 70, `list-*` 52, `find-*` 1, `preview-*` 1. По счёту keeper, ни одна из 133 команд не начинается с `get-`, `list-` или `find-`.

**Заготовка подходит не всем.** NOT_FOUND есть у 38 из 70 `get-*`. Массивом отвечают 16 из 52 `list-*`, остальные 36 — объектом, их автор переделает.

## 3. Совместимость

Не ломает; предлагаю `0.36.0`. `GenProvider` прежний. Файлы для имён не на `get`/`list` совпадают с версией до правки байт в байт. Меняются заготовка для `get`/`list` и текст вывода. Запись решения нужна: появляются соглашение об именах и флаг CLI.

> ### D-189. Заготовку `gen uc` выбирает имя, переопределяет `--as`.
> - *Что:* заготовок четыре — `create`, `update`, `get`, `list`. Первое слово имени `create`, `get` или `list` выбирает свою, прочие имена — `update`; `--as <заготовка>` сильнее имени.
> - *Почему:* `gen uc … list-courses` создавал команду с загрузкой по id, и чтение переписывали целиком. В продуктах `get-*` и `list-*` — всегда чтения.
> - *Порт не меняется:* `list` отвечает пустым списком, выборку `find*` добавляет автор: какие записи и чьи, генератор не знает.
> - *Не взято:* только флаг — о нём не знает тот, кому он нужен; только имя — нет выхода, когда оно обмануло; `find-*` и `search-*` — неоднозначны.
> - *Цена:* забытая выборка — пустой ответ, а не ошибка; её показывают вывод `gen` и `TODO`.
> - *Совместимость:* не ломает. Прочие имена дают прежние файлы, созданное не меняется.

## 4. Пробы

Всё в `/tmp/claude-1000/s/005127279682/scratchpad/form/`; скрипты `probe.sh`, `probe2.sh`…`probe5.sh`.

| Проба | Итог |
|---|---|
| Упакованный черновик → `init --profile single` → модуль, агрегат, `list-courses`, `get-course`, `create-course` → `docs:gen` → `check` | **код 0** |
| То же до `create-course` | код 1, нарушение одно — MAN-06 (`created` никто не публикует). Правило прежнее, подсказка печатается |
| Выборка `findAll` в порту, json-repo и фейке, оба Def в `contract.ts`, `get-in-line --as update`, `active-courses --as list` → `check` | сначала код 1 (порядок экспортов); после `bun run format` — **код 0** |
| `call` через `src/runners/cli/main.ts` | список `[]` → создание → список из одной записи; `getCourse` — запись; чужой id — `COURSE_NOT_FOUND`, код 2 |
| Имя обмануло: `get-in-line --write`, удалить три файла, `--as update --write` | код 0, строки не дублируются |
| Неверные `--as`: значение, пусто, у `er`, у `ui-module` | код 1, тексты из §1 |
| Прежние имена: генератор `d607f873` против черновика (8 UC, `get-in-line --as update`, er, job), `diff -r` | код 0, различий нет |
| Б: `init --provider dmg-ui` (0.66.0), `gen ui-module courses --write` | код 1, текст из §1, файл по пути есть; без `llms.txt` — запасной текст |
| Ядро: `tsc`, biome | код 0 |
| Ядро: `src/gen/e2e.test.ts` с новыми короткими и длинными именами | 5 из 5. Сначала поймал неверный перенос `execute` у `get` с длинным агрегатом, исправлено |
| Ядро: тесты `src/gen` и три файла `src/cli` | 414 прошли, **7 красных** — старые ожидания |

Слова «и поставь по порядку (bun run format)» внесены после последней упаковки: проверены biome и тестами, в проекте не печатались.

**Находка вне задачи, есть и до правки.** У модуля и агрегата с длинными именами (`professional-development.certification-application`) `gen aggregate` пишет в `app.ts` строку `join(…)` длиннее нормы, и `lint` свежего проекта красный. Повторил на `d607f873`. Стоит завести отдельной записью.

## 5. Бриф исполнителю

**Черновик:** `/tmp/claude-1000/s/005127279682/scratchpad/form/core`, от `d607f873`, не закоммичен. 10 файлов, +321 −71:
- `src/gen/`: `cli.ts`, `gen-flags.ts`, `main.ts`, `layout.ts`, `gen-kinds.ts`, `gen-kinds.types.ts`, `kinds/operation.ts`, `e2e.test.ts`;
- `src/cli/`: `dmg-core-cli.ts`, `provider-package.ts`.

**Обновить 7 красных тестов:**
- `operation.test.ts` — «адрес вызова раннером» и два «MAN-06…» (новые подсказки);
- «uc: модуль.агрегат + имя…» (поле `as`);
- «вид поставщика: слоя нет в раскладке…» (текст Б);
- два теста usage: «без поставщиков…» и «с поставщиками…».

**Добавить случаи:**
- **Разбор:** `get`, `list`, `create` без дефиса; `listing`, `getaway`, `find-x` → `update`; `--as` сильнее имени; последний `--as` побеждает; три отказа, в том числе у вида поставщика.
- **Заготовки:** `get` и `list` — `query`, без `emits` и `uow`; у `list` нет теста; порт и репозиторий не в плане; `update` и `create` — прежний текст.
- **Подсказки:** порядок; строка о списке только у `list`; `enroll --as create` гасит напоминание о `created`.
- **Б:** `docs()` — `node_modules`, настоящий корень, нет файла; чужой `GenError` поставщика не дополняется.

**Документы.** `docs:impact` по путям правки называет шесть; прочитать и отметить `verified`:
- править: `docs/reference/gen.md` (синтаксис, строка `gen uc`), `docs/guides/use-case.md` §2, `docs/guides/provider-extension.md` §4 (`--as` — отказ, текст Б);
- проверить: `docs/reference/naming.md`, `docs/guides/layer-code.md`, `docs/concepts/reading-a-module.md`.

`docs:impact` не назвал, но править: `docs/guides/project.md` (строка 101 «Остальные — `load`…»), `docs/decisions.md` (D-189), `docs/roadmap/discussion.md` (DISC-157), журнал выпуска. По желанию — `docs/guides/facade.md`, `module.md`.

`scripts/consumer-e2e.sh` новых имён не использует, менять не нужно. Правка меняет CLI, поэтому после коммита фазы — `bun run e2e`.

## 6. Вопрос Нурболату

> Сейчас `gen uc courses.course list-courses` создаёт команду, которая ищет один курс по id, и чтение приходится переписывать. Как выбирать заготовку?
> 1. **По имени, с поправкой флагом (рекомендую).** `list-…` даёт чтение списка, `get-…` — чтение одного, остальные имена — как раньше. Команда пишет, что выбрала; если имя обмануло — `--as update`. Список сначала пустой: какие записи показывать, решает автор.
> 2. **Только флагом.** Ничего не угадывается, но без флага `list-courses` снова даст команду, а о флаге надо знать.
> 3. **Только по имени.** Проще всего, но команду с именем на `get-` придётся переделывать руками.

## 7. Не проверено

- Полный `check` и `e2e` ядра (по заданию), Windows, профиль `monorepo`, раскладки с `domainImport`.
- `gen er --calls` на `get`-UC чужого модуля. В пробе я указал свой модуль и получил законный отказ (D-43).
- Поставщик из workspaces (ветка «настоящий корень» в `docs()`).
- Ведёт ли `llms.txt` у `dmg-ui` прямо к блоку `layers`. По keeper — нет; это правка `dmg-ui`, без неё путь из ошибки приводит только к оглавлению.
- На свежем агенте форма не пробовалась.
- Подсчёт имён — скриптом по Def, без чтения каждого UC; «ни одной команды на get/list/find» — счёт keeper, я его не повторял.
