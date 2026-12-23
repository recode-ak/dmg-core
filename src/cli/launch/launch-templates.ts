import type { LaunchSheet } from '../../gen/launch-provider.types';
import { ProjectEntry } from '../docs/project-entry';
import { LaunchCatalog } from './launch-catalog';
import type { LaunchOwned } from './launch-catalog.types';
import { PLANS_ITEM } from './launch-plan';

/** Имена шагов процессов, на которых заполняются листы ядра; часть — `launch-steps.ts` */
const STEP = {
  scaffold: 'Каркас',
  product: 'Продукт',
  values: 'Ценности',
  personas: 'Персоны',
  founder: 'Персона product',
  stack: 'Стек и команды',
  plans: 'Очереди и планы',
  instructions: 'Файл инструкций',
} as const;

/**
 * Номер «ещё не выдан» в шапке реестра заготовки. Подстановкой, а не цифрой в
 * тексте: учёт долга пакета (ARC-12) читает ID серии долга в исходниках.
 */
const NONE = 0;

/** Раздел дополнения, в котором названы листы проекта */
const KNOWLEDGE = 'Знания проекта';

/** Раздел оглавления документов, в котором названы гайды проекта */
const GUIDES = 'Гайды';

/** Листы ядра в порядке каталога: по пунктам `launch --write` */
const SHEETS: readonly LaunchSheet[] = [
  {
    name: 'entry',
    item: 'docs',
    path: 'llms.txt',
    step: STEP.product,
    required: true,
    risk: 'агент не узнаёт с входа документации, что за проект',
    content: `# {{name}}

> **Заполнить:** одна-две строки — что за продукт и для кого — шаг «Продукт» описания продукта

Пути — от корня репо; запись решения или долга по ID — \`bunx dmg-core docs show <ID>\`. Платформа — \`node_modules/dmg-core/llms.txt\`.

- [Состояние приложения](${LaunchCatalog.state}index.md): что есть сейчас — модули, операции, события; к коду — строка «Код:»
`,
  },
  {
    name: 'docs-index',
    item: 'docs',
    path: 'docs/index.md',
    step: STEP.scaffold,
    required: true,
    risk: 'планы, решения и гайды проекта агент от входа не находит',
    links: [
      {
        in: 'entry',
        line: '- [Документация]({{sheet:docs-index}}): разбираешься, как задумано и устроено приложение, что в планах и как принято в проекте',
      },
    ],
    content: `# Документация {{name}}

**Назначение:** оглавление документов проекта. Как устроена платформа — \`node_modules/dmg-core/llms.txt\`.

---

## ${GUIDES}
`,
  },
  {
    name: 'contour',
    item: 'contour',
    path: 'docs/product/index.md',
    step: STEP.scaffold,
    required: true,
    risk: 'дополнения проекта к процессу агент не прочтёт',
    links: [
      {
        in: 'entry',
        line: '- [Процесс]({{sheet:contour}}): ведёшь работу или надеваешь шляпу — дополнения проекта к основе пакета',
      },
      {
        in: 'docs-index',
        line: '- [Процесс]({{sheet:contour}}) — ведёшь работу или надеваешь шляпу: дополнения проекта к основе пакета',
      },
    ],
    content: `# Процесс {{name}}

**Основа:** [процесс {{base}}](../../node_modules/{{base}}/docs/product/index.md)

**Назначение:** дополнения проекта к основе процесса. Читаешь основу, затем дополнение; листа здесь нет — он в основе.

---
`,
  },
  {
    name: 'people-index',
    item: 'contour',
    path: 'docs/product/people/index.md',
    step: STEP.scaffold,
    required: true,
    risk: 'дополнения специалистов не найдутся: специалист работает только по листу основы',
    links: [
      {
        in: 'contour',
        line: '- [Специалисты]({{sheet:people-index}}) — надеваешь шляпу: общий блок и дополнения проекта',
      },
    ],
    content: `# Специалисты {{name}}

**Основа:** [специалисты {{base}}](../../../node_modules/{{base}}/docs/product/people/index.md)

**Назначение:** дополнения проекта к листам специалистов. Специалист без строки здесь — лист основы.

---
`,
  },
  {
    name: 'common',
    item: 'contour',
    path: 'docs/product/people/common.md',
    step: STEP.scaffold,
    required: true,
    risk: 'специалисты не узнают о продукте: его описание, ценности и стек им не названы',
    links: [
      {
        in: 'people-index',
        line: '- [Общий блок]({{sheet:common}}) — входишь в комнату: основа и дополнение проекта, один раз до первой шляпы',
      },
    ],
    content: `# Общий блок специалистов — дополнение {{name}}

**Основа:** [общий блок](../../../node_modules/{{base}}/docs/product/people/common.md)

## Знания проекта
`,
  },
  {
    name: 'product-specialist',
    item: 'contour',
    path: 'docs/product/people/product.md',
    step: STEP.scaffold,
    required: true,
    risk: 'product не знает своих листов: продукт, ценности и персоны ему не названы',
    links: [
      {
        in: 'people-index',
        line: '- [product]({{sheet:product-specialist}}) — решаешь, чью боль снимаем: продукт, ценности, персоны, твоя персона',
      },
    ],
    content: `# product — дополнение {{name}}

**Основа:** [product](../../../node_modules/{{base}}/docs/product/people/product.md)

## Знания проекта

## Дополнительно к [«Что правишь сам»](../../../node_modules/{{base}}/docs/product/people/product.md#что-правишь-сам)

- Лист продукта, персона product, файлы персон, планы; лист ценностей — только словом владельца продукта.
`,
  },
  {
    name: 'user-specialist',
    item: 'contour',
    path: 'docs/product/people/user.md',
    step: STEP.scaffold,
    required: true,
    risk: 'user не знает персон проекта: говорить от лица человека не из чего',
    links: [
      {
        in: 'people-index',
        line: '- [user]({{sheet:user-specialist}}) — говоришь от лица персоны проекта',
      },
    ],
    content: `# user — дополнение {{name}}

**Основа:** [user](../../../node_modules/{{base}}/docs/product/people/user.md)

## Знания проекта

## Дополнительно к [«Что правишь сам»](../../../node_modules/{{base}}/docs/product/people/user.md#что-правишь-сам)

- Файлы персон — рядом с оглавлением персон.
`,
  },
  {
    name: 'manager',
    item: 'contour',
    path: 'docs/product/manager.md',
    step: STEP.scaffold,
    required: true,
    risk: 'менеджер не знает, где в проекте нумерация и команды',
    links: [
      {
        in: 'contour',
        line: '- [Менеджер]({{sheet:manager}}) — ведёшь работу: где в проекте нумерация и команды',
      },
    ],
    content: `# Менеджер — дополнение {{name}}

**Основа:** [менеджер](../../node_modules/{{base}}/docs/product/manager.md)

## Знания проекта
`,
  },
  {
    name: 'product',
    item: 'product',
    path: 'docs/product/about/product.md',
    step: STEP.product,
    required: true,
    risk: 'агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса',
    links: [
      {
        in: 'common',
        under: KNOWLEDGE,
        line: '- [Продукт]({{sheet:product}}) — нужно знать, что за продукт, для кого он и чего не делает',
      },
      {
        in: 'product-specialist',
        under: KNOWLEDGE,
        line: '- [Продукт]({{sheet:product}}) — всегда: для кого продукт и какую ценность несёт',
      },
    ],
    content: `# Продукт {{name}}

**Назначение:** что за продукт, какую ценность несёт людям и для кого он. Форма — \`node_modules/dmg-core/docs/product/product-description.md\`.

> **Заполнить:** вводный абзац — что это, какую боль решает и что меняется в жизни людей («хочу, чтобы…») — шаг «Продукт» описания продукта

## Для кого

> **Заполнить:** люди продукта одной строкой и ссылка на лист персон — шаг «Продукт» описания продукта

## Чего не делает

> **Заполнить:** граница — чего продукт не делает и делать не должен — шаг «Продукт» описания продукта
`,
  },
  {
    name: 'values',
    item: 'values',
    path: 'docs/product/about/values.md',
    step: STEP.values,
    required: false,
    risk: 'решения принимаются без опоры: нечем сверить, чем продукт не поступится',
    links: [
      {
        in: 'common',
        under: KNOWLEDGE,
        line: '- [Ценности]({{sheet:values}}) — всегда, до первой шляпы: на чём стоит каждое решение продукта',
      },
      {
        in: 'product-specialist',
        under: KNOWLEDGE,
        line: '- [Ценности]({{sheet:values}}) — всегда: с ними сверяешь рамку, заключительный круг и готовое',
      },
    ],
    content: `# Ценности {{name}}

**Назначение:** на чём стоит каждое решение продукта и кто с этим сверяет: product — рамку и готовое, остальные специалисты читают до первой шляпы. Текст меняется только словом владельца продукта. Форма — \`node_modules/dmg-core/docs/product/product-description.md\`.

> **Заполнить:** ценности — что важно в продукте, на что смотрим в разработке и в отношениях с людьми; у каждой — что из неё следует на деле — шаг «Ценности» описания продукта
`,
  },
  {
    name: 'personas',
    item: 'personas',
    path: 'docs/product/about/personas/index.md',
    step: STEP.personas,
    required: true,
    risk: 'работу не на ком примерить: нет людей, от лица которых агент проверяет, нужна ли она',
    links: [
      {
        in: 'product-specialist',
        under: KNOWLEDGE,
        line: '- [Персоны]({{sheet:personas}}) — выбираешь персон и их склад по акторам рамки',
      },
      {
        in: 'user-specialist',
        under: KNOWLEDGE,
        line: '- [Персоны]({{sheet:personas}}) — надеваешь шляпу персоны: её файл',
      },
    ],
    content: `# Персоны {{name}}

**Назначение:** люди, для которых делается продукт. Персона — о человеке и его жизни, а не о задаче; правила выбора и форма файла — \`node_modules/dmg-core/docs/product/personas.md\`.

> **Заполнить:** откуда персоны взяты и когда; таблица «персона — кто это — цель в продукте» со ссылками на файлы; в файле персоны — строка **Цель в продукте:** — шаг «Персоны» описания продукта

Склад — [что движет человеком]({{sheet:traits}}).
`,
  },
  {
    name: 'traits',
    item: 'personas',
    path: 'docs/product/about/personas/traits.md',
    step: STEP.personas,
    required: false,
    risk: 'на спорное решение не позвать двоих с разным складом',
    links: [
      {
        in: 'user-specialist',
        under: KNOWLEDGE,
        line: '- [Склад]({{sheet:traits}}) — product назвал склад: как он меняет твой взгляд',
      },
    ],
    content: `# Склад персоны

**Назначение:** что движет людьми продукта — что тянет вниз и что вверх; примеряется к любой роли. Форма — \`node_modules/dmg-core/docs/product/personas.md\`.

> **Заполнить:** таблица «что движет — тянет вниз — тянет вверх» — шаг «Персоны» описания продукта
`,
  },
  {
    name: 'founder',
    item: 'founder',
    path: 'docs/product/about/founder.md',
    step: STEP.founder,
    required: false,
    risk: 'product спорит общими словами: некому отстоять продукт, когда владельца нет в комнате',
    links: [
      {
        in: 'product-specialist',
        under: KNOWLEDGE,
        line: '- [Персона product]({{sheet:founder}}) — всегда: твоя персона, говоришь от её лица',
      },
    ],
    content: `# Персона специалиста: product

**Назначение:** от чьего лица product отстаивает продукт, когда владельца нет в комнате. Форма — \`node_modules/dmg-core/docs/product/personas.md\`.

> **Заполнить:** кто; во что верит; как спорит в комнате; чего не скажет никогда; что его злит; чего хочет от продукта — шаг «Персона product» описания продукта
`,
  },
  {
    name: 'tech-stack',
    item: 'stack',
    path: 'docs/product/about/tech-stack.md',
    step: STEP.stack,
    required: true,
    risk: 'агент предложит чужой стек или возьмёт то, от чего продукт отказался',
    links: [
      {
        in: 'common',
        under: KNOWLEDGE,
        line: '- [Стек]({{sheet:tech-stack}}) — выбираешь, на чём строить: что уже выбрано и чего не берём',
      },
    ],
    content: `# Стек {{name}}

**Назначение:** на чём строим сверх платформы и почему; чего не берём. Версии и команды — [команды и гейт]({{sheet:commands}}).

> **Заполнить:** хранилище, каналы, внешние сервисы — что выбрано и почему; чего не берём — шаг «Стек и команды» запуска проекта
`,
  },
  {
    name: 'commands',
    item: 'stack',
    path: 'docs/guides/commands.md',
    step: STEP.stack,
    required: true,
    risk: 'агент проверит работу не той командой: команды проекта не названы или не сверены со скриптами',
    links: [
      {
        in: 'manager',
        under: KNOWLEDGE,
        line: '- [Команды и гейт]({{sheet:commands}}) — запускаешь проверку или готовишь свежую копию',
      },
      {
        in: 'common',
        under: KNOWLEDGE,
        line: '- [Команды и гейт]({{sheet:commands}}) — ищешь, какой командой проверить',
      },
      {
        in: 'docs-index',
        under: GUIDES,
        line: '- [Команды и гейт]({{sheet:commands}}) — ищешь команду проверки или готовишь свежую копию',
      },
    ],
    content: `# Команды и гейт

**Назначение:** какой командой что проверяется в проекте и как подготовить свежую копию репозитория.

| Команда | Что делает |
|---|---|
| \`bun run check\` | гейт любой правки: линтер, типы, архитектура, тесты, документы, снимок состояния |
| \`bun run docs:check\` | проверка документов |
| \`bun run docs:gen\` | пересборка состояния из графа — после правки манифестов |
| \`bunx dmg-core launch --check\` | готов ли продукт к работе |

Свежая копия: \`bun install\`, затем \`bun run check\`.

> **Заполнить:** сверь таблицу команд со скриптами проекта; проверки сверх гейта каркаса, если они есть, — шаг «Стек и команды» запуска проекта
`,
  },
  {
    name: 'roadmap',
    item: PLANS_ITEM,
    path: 'docs/roadmap/index.md',
    step: STEP.plans,
    required: true,
    risk: 'на вопрос «что в планах» агент не ответит: долг, обсуждение и отложенное ему не названы',
    links: [
      {
        in: 'docs-index',
        line: '- [Планы]({{sheet:roadmap}}) — ищешь, что отложено, в долге или обсуждается',
      },
      {
        in: 'product-specialist',
        under: KNOWLEDGE,
        line: '- [Планы]({{sheet:roadmap}}) — рядом запланировано похожее: вместе или не мешаем',
      },
    ],
    content: `# Планы {{name}}

**Назначение:** всё, что не делается сейчас: долг, обсуждение, отложенное. Что берём следующим — раздел «Очередь» \`work/index.md\`.

---
`,
  },
  {
    name: 'debt',
    item: PLANS_ITEM,
    path: 'docs/roadmap/debt.md',
    step: STEP.plans,
    required: true,
    risk: 'известный долг не записывается и теряется',
    links: [
      {
        in: 'roadmap',
        line: '- [Долг]({{sheet:debt}}) — заводишь, разбираешь или гасишь запись долга',
      },
    ],
    content: `# Долг {{name}}

**Назначение:** известно, каким должно быть, но этого нет или оно неполное. Три реестра по виду долга; форматы записей — \`node_modules/dmg-core/docs/product/queues.md\`.

---

## Долг кода

**Серия:** \`C-DEBT-<n>\`

**Последний выданный ID:** C-DEBT-${NONE}

## Долг тестов

**Серия:** \`T-DEBT-<n>\`

**Последний выданный ID:** T-DEBT-${NONE}

## Пробелы продукта

**Серия:** \`D-DEBT-<n>\`

**Последний выданный ID:** D-DEBT-${NONE}
`,
  },
  {
    name: 'discussion',
    item: PLANS_ITEM,
    path: 'docs/roadmap/discussion.md',
    step: STEP.plans,
    required: true,
    risk: 'идея или сомнение не записывается до решения и теряется',
    links: [
      {
        in: 'roadmap',
        line: '- [Обсуждение]({{sheet:discussion}}) — сомневаешься в принятом решении или есть идея без выбранного пути',
      },
    ],
    content: `# Обсуждение {{name}}

**Назначение:** идеи и сомнения: неясно, делать ли вообще или каким путём. Формат записи — \`node_modules/dmg-core/docs/product/queues.md\`.

**Серия:** \`DISC-{{code}}-<n>\`

**Последний выданный ID:** DISC-{{code}}-${NONE}
`,
  },
  {
    name: 'deferred',
    item: PLANS_ITEM,
    path: 'docs/roadmap/deferred.md',
    step: STEP.plans,
    required: true,
    risk: 'отложенное желание теряется или делается молча',
    links: [
      {
        in: 'roadmap',
        line: '- [Отложенное]({{sheet:deferred}}) — ищешь отложенное желание или решаешь, не отложено ли похожее',
      },
    ],
    content: `# Отложенное {{name}}

**Назначение:** желания за рамкой работ: понятно, что хочется; когда — решает человек. Пункт — что отложено, почему и откуда.

Пусто.
`,
  },
  {
    name: 'decisions',
    item: PLANS_ITEM,
    path: 'docs/decisions.md',
    step: STEP.plans,
    required: true,
    risk: 'причины решений не записываются: вопрос «почему так» останется без ответа',
    links: [
      {
        in: 'docs-index',
        line: '- [Решения]({{sheet:decisions}}) — нужно знать, почему в проекте сделано так',
      },
    ],
    content: `# Решения {{name}}

**Назначение:** реестр решений проекта: что решили и почему. Решения пакета — \`bunx dmg-core docs show D-<n>\`.

**Серия:** \`D-{{code}}-<n>\`
`,
  },
  {
    name: 'numbering',
    item: PLANS_ITEM,
    path: 'docs/guides/numbering.md',
    step: STEP.plans,
    required: true,
    risk: 'записи реестров получат не те номера: серии проекта не названы или не подтверждены человеком',
    links: [
      {
        in: 'manager',
        under: KNOWLEDGE,
        line: '- [Нумерация]({{sheet:numbering}}) — заводишь запись реестра или карту треков: серии и следующий номер',
      },
      {
        in: 'product-specialist',
        under: KNOWLEDGE,
        line: '- [Нумерация]({{sheet:numbering}}) — заводишь запись очереди',
      },
      {
        in: 'docs-index',
        under: GUIDES,
        line: '- [Нумерация]({{sheet:numbering}}) — заводишь запись реестра: серия и следующий номер',
      },
    ],
    content: `# Нумерация

**Назначение:** серии ID проекта и где взять следующий номер. Правила реестров — \`node_modules/dmg-core/docs/product/queues.md\`.

| Серия | Что | Реестр |
|---|---|---|
| \`D-{{code}}-<n>\` | решения | [решения]({{sheet:decisions}}) |
| \`C-DEBT-<n>\` | долг кода | [долг]({{sheet:debt}}) |
| \`T-DEBT-<n>\` | долг тестов | [долг]({{sheet:debt}}) |
| \`D-DEBT-<n>\` | пробелы продукта | [долг]({{sheet:debt}}) |
| \`DISC-{{code}}-<n>\` | обсуждение | [обсуждение]({{sheet:discussion}}) |

Следующий номер — после строки «Последний выданный ID» в шапке реестра; у решений — максимум + 1. Серии без кода проекта (\`D-<n>\`, \`DEBT-<n>\`, \`DISC-<n>\`) — записи пакета \`dmg-core\`. Серии долга у всех проектов одни: запись другого проекта называй с именем его репо.

> **Заполнить:** код серий \`{{code}}\` предложен по имени проекта — подтверди у человека или поправь здесь и в шапках реестров — шаг «Очереди и планы» запуска проекта
`,
  },
  {
    name: 'instructions',
    item: 'instructions',
    path: ProjectEntry.file,
    step: STEP.instructions,
    required: true,
    risk: 'сессия не знает языка, данных и запретов проекта',
    content: `# {{name}}

**Первое действие любой сессии — с задачей или с вопросом — прочитать целиком \`node_modules/dmg-core/docs/product/entry.md\`.** До этого не отвечай, не ищи по дереву и ничего не меняй: лист говорит, кто ты, что читать, в какой процесс идти и где лежит ответ на вопрос.

Проект на \`dmg-core\`. Файл — то, что агент знает в любой сессии: язык, данные, запреты, гейт; правь его как обычный текст проекта.

## Язык

> **Заполнить:** на каком языке ответы, документы и комментарии — шаг «Файл инструкций» запуска проекта

## Данные

> **Заполнить:** какие данные нельзя потерять и где они лежат; «живых данных пока нет» — тоже ответ — шаг «Файл инструкций» запуска проекта

## Запреты

> **Заполнить:** чего агенту нельзя делать без человека — шаг «Файл инструкций» запуска проекта

## Гейт

\`bun run check\` — гейт любой правки.
`,
  },
];

/**
 * Заготовки листов ядра для каркаса контура — первый владелец каталога:
 * тексты с заголовками формы и пометками
 * `> **Заполнить:** <что> — шаг «<имя>» <процесса>` — «запуска проекта» или
 * «описания продукта» по части шага. Вопросов и примеров в них нет — они в
 * листах процессов и листах формы. Строк о других листах в
 * тексте тоже нет: лист называют его `links`, и только когда его файл есть.
 * @see src/cli/launch/launch-catalog.test.ts
 */
export const LAUNCH_TEMPLATES: LaunchOwned = {
  owner: LaunchCatalog.core,
  sheets: SHEETS,
};
