import type { LaunchOwned, LaunchSheet } from './launch-catalog.types';

/** Имена шагов листа запуска (`docs/product/processes/launch.md`), на которых листы заполняются */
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

/**
 * Строки, которыми листы названы в оглавлениях и дополнениях: одна строка —
 * и в тексте заготовки файла, и в `link` листа (её печатает «Впиши»).
 */
const LINE = {
  'docs-index':
    '- [Документация]({{sheet:docs-index}}): разбираешься, как задумано и устроено приложение, что в планах и как принято в проекте',
  'guides-index':
    '- [Гайды]({{sheet:guides-index}}) — ищешь команду проверки или номер для новой записи',
  contour:
    '- [Процесс]({{sheet:contour}}): ведёшь работу или надеваешь шляпу — дополнения проекта к основе пакета',
  'people-index':
    '- [Специалисты]({{sheet:people-index}}) — надеваешь шляпу: общий блок и дополнения проекта',
  common:
    '- [Общий блок]({{sheet:common}}) — входишь в комнату: основа и дополнение проекта, один раз до первой шляпы',
  'product-specialist':
    '- [product]({{sheet:product-specialist}}) — решаешь, чью боль снимаем: продукт, ценности, персоны, твоя персона',
  'user-specialist':
    '- [user]({{sheet:user-specialist}}) — говоришь от лица персоны проекта',
  manager:
    '- [Менеджер]({{sheet:manager}}) — ведёшь работу: где в проекте нумерация и команды',
  product:
    '- [Продукт]({{sheet:product}}) — нужно знать, что за продукт, для кого он и чего не делает',
  values:
    '- [Ценности]({{sheet:values}}) — всегда, до первой шляпы: на чём стоит каждое решение продукта',
  personas:
    '- [Персоны]({{sheet:personas}}) — выбираешь персон и их склад по акторам рамки',
  traits:
    '- [Склад]({{sheet:traits}}) — product назвал склад: как он меняет твой взгляд',
  founder:
    '- [Персона product]({{sheet:founder}}) — всегда: твоя персона, говоришь от её лица',
  'tech-stack':
    '- [Стек]({{sheet:tech-stack}}) — выбираешь, на чём строить: что уже выбрано и чего не берём',
  commands:
    '- [Команды и гейт]({{sheet:commands}}) — запускаешь проверку или готовишь свежую копию',
  roadmap:
    '- [Планы]({{sheet:roadmap}}) — ищешь, что отложено, в долге или обсуждается',
  debt: '- [Долг]({{sheet:debt}}) — заводишь, разбираешь или гасишь запись долга',
  discussion:
    '- [Обсуждение]({{sheet:discussion}}) — сомневаешься в принятом решении или есть идея без выбранного пути',
  deferred:
    '- [Отложенное]({{sheet:deferred}}) — ищешь отложенное желание или решаешь, не отложено ли похожее',
  decisions:
    '- [Решения]({{sheet:decisions}}) — нужно знать, почему в проекте сделано так',
  numbering:
    '- [Нумерация]({{sheet:numbering}}) — заводишь запись реестра или карту треков: серии и следующий номер',
} as const;

/** Листы ядра в порядке каталога: по пунктам `launch --write` */
const SHEETS: readonly LaunchSheet[] = [
  {
    name: 'entry',
    item: 'docs',
    path: 'llms.txt',
    step: STEP.product,
    required: true,
    risk: 'у дерева документации нет входа: агент не находит документы проекта',
    content: `# {{name}}

> **Заполнить:** одна-две строки — что за продукт и для кого — шаг «Продукт» листа запуска

Пути — от корня репо; запись решения или долга по ID — \`bunx dmg-core docs show <ID>\`. Платформа — \`node_modules/dmg-core/llms.txt\`.

${LINE['docs-index']}
- [Состояние приложения](docs/state/index.md): что есть сейчас — модули, операции, события; к коду — строка «Код:»
${LINE.contour}
`,
  },
  {
    name: 'docs-index',
    item: 'docs',
    path: 'docs/index.md',
    step: STEP.scaffold,
    required: true,
    risk: 'документы проекта не достижимы от входа: планы, решения и гайды агент не найдёт',
    link: { from: 'llms.txt', line: LINE['docs-index'] },
    content: `# Документация {{name}}

**Назначение:** оглавление документов проекта. Как устроена платформа — \`node_modules/dmg-core/llms.txt\`.

---

- [Процесс]({{sheet:contour}}) — ведёшь работу или надеваешь шляпу: дополнения проекта к основе пакета
${LINE.roadmap}
${LINE.decisions}
${LINE['guides-index']}
`,
  },
  {
    name: 'guides-index',
    item: 'docs',
    path: 'docs/guides/index.md',
    step: STEP.scaffold,
    required: true,
    risk: 'гайды проекта вне дерева документации: команды и нумерацию агент не найдёт',
    link: { from: 'docs/index.md', line: LINE['guides-index'] },
    content: `# Гайды {{name}}

**Назначение:** как принято в проекте — команды и нумерация.

---

- [Команды и гейт]({{sheet:commands}}) — ищешь команду проверки или готовишь свежую копию
- [Нумерация]({{sheet:numbering}}) — заводишь запись реестра: серия и следующий номер
`,
  },
  {
    name: 'contour',
    item: 'contour',
    path: 'docs/product/index.md',
    step: STEP.scaffold,
    required: true,
    risk: 'у контура нет оглавления: дополнения проекта к процессу никто не прочтёт',
    link: { from: 'llms.txt', line: LINE.contour },
    content: `# Процесс {{name}}

**Основа:** [процесс {{base}}](../../node_modules/{{base}}/docs/product/index.md)

**Назначение:** дополнения проекта к основе процесса. Читаешь основу, затем дополнение; листа здесь нет — он в основе.

---

${LINE['people-index']}
${LINE.manager}
`,
  },
  {
    name: 'people-index',
    item: 'contour',
    path: 'docs/product/people/index.md',
    step: STEP.scaffold,
    required: true,
    risk: 'дополнения специалистов не найдутся: специалист работает только по листу основы',
    link: { from: 'docs/product/index.md', line: LINE['people-index'] },
    content: `# Специалисты {{name}}

**Основа:** [специалисты {{base}}](../../../node_modules/{{base}}/docs/product/people/index.md)

**Назначение:** дополнения проекта к листам специалистов. Специалист без строки здесь — лист основы.

---

${LINE.common}
${LINE['product-specialist']}
${LINE['user-specialist']}
`,
  },
  {
    name: 'common',
    item: 'contour',
    path: 'docs/product/people/common.md',
    step: STEP.scaffold,
    required: true,
    risk: 'специалисты не узнают о продукте: его описание, ценности и стек им не названы',
    link: { from: 'docs/product/people/index.md', line: LINE.common },
    content: `# Общий блок специалистов — дополнение {{name}}

**Основа:** [общий блок](../../../node_modules/{{base}}/docs/product/people/common.md)

## Знания проекта

${LINE.values}
${LINE.product}
${LINE['tech-stack']}
- [Команды и гейт]({{sheet:commands}}) — ищешь, какой командой проверить
`,
  },
  {
    name: 'product-specialist',
    item: 'contour',
    path: 'docs/product/people/product.md',
    step: STEP.scaffold,
    required: true,
    risk: 'product не знает своих листов: продукт, ценности и персоны ему не названы',
    link: {
      from: 'docs/product/people/index.md',
      line: LINE['product-specialist'],
    },
    content: `# product — дополнение {{name}}

**Основа:** [product](../../../node_modules/{{base}}/docs/product/people/product.md)

## Знания проекта

${LINE.founder}
- [Продукт]({{sheet:product}}) — всегда: для кого продукт и какую ценность несёт
- [Ценности]({{sheet:values}}) — всегда: с ними сверяешь рамку, заключительный круг и готовое
${LINE.personas}
- [Планы]({{sheet:roadmap}}) — рядом запланировано похожее: вместе или не мешаем
- [Нумерация]({{sheet:numbering}}) — заводишь запись очереди

## Дополнительно к [«Что правишь сам»](../../../node_modules/{{base}}/docs/product/people/product.md#что-правишь-сам)

- \`docs/product/about/product.md\`, \`docs/product/about/founder.md\`, файлы персон, планы \`docs/roadmap/\`; \`docs/product/about/values.md\` — только словом владельца продукта.
`,
  },
  {
    name: 'user-specialist',
    item: 'contour',
    path: 'docs/product/people/user.md',
    step: STEP.scaffold,
    required: true,
    risk: 'user не знает персон проекта: говорить от лица человека не из чего',
    link: {
      from: 'docs/product/people/index.md',
      line: LINE['user-specialist'],
    },
    content: `# user — дополнение {{name}}

**Основа:** [user](../../../node_modules/{{base}}/docs/product/people/user.md)

## Знания проекта

- [Персоны]({{sheet:personas}}) — надеваешь шляпу персоны: её файл
${LINE.traits}

## Дополнительно к [«Что правишь сам»](../../../node_modules/{{base}}/docs/product/people/user.md#что-правишь-сам)

- Файлы персон — \`docs/product/about/personas/<имя>.md\`.
`,
  },
  {
    name: 'manager',
    item: 'contour',
    path: 'docs/product/manager.md',
    step: STEP.scaffold,
    required: true,
    risk: 'менеджер не знает, где в проекте нумерация и команды',
    link: { from: 'docs/product/index.md', line: LINE.manager },
    content: `# Менеджер — дополнение {{name}}

**Основа:** [менеджер](../../node_modules/{{base}}/docs/product/manager.md)

## Знания проекта

${LINE.numbering}
${LINE.commands}
`,
  },
  {
    name: 'product',
    item: 'product',
    path: 'docs/product/about/product.md',
    step: STEP.product,
    required: true,
    risk: 'агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса',
    link: {
      from: 'docs/product/people/common.md',
      under: KNOWLEDGE,
      line: LINE.product,
    },
    content: `# Продукт {{name}}

**Назначение:** что за продукт, какую ценность несёт людям и для кого он. Форма — \`node_modules/dmg-core/docs/product/product-description.md\`.

> **Заполнить:** вводный абзац — что это и что меняется в жизни людей — шаг «Продукт» листа запуска

## Для кого

> **Заполнить:** люди продукта одной строкой и ссылка на [персон]({{sheet:personas}}) — шаг «Продукт» листа запуска

## Чего не делает

> **Заполнить:** граница — чего продукт не делает и делать не должен — шаг «Продукт» листа запуска
`,
  },
  {
    name: 'values',
    item: 'values',
    path: 'docs/product/about/values.md',
    step: STEP.values,
    required: false,
    risk: 'решения принимаются без опоры: нечем сверить, чем продукт не поступится',
    link: {
      from: 'docs/product/people/common.md',
      under: KNOWLEDGE,
      line: LINE.values,
    },
    content: `# Ценности {{name}}

**Назначение:** на чём стоит каждое решение продукта и кто с этим сверяет: product — рамку и готовое, остальные специалисты читают до первой шляпы. Текст меняется только словом владельца продукта. Форма — \`node_modules/dmg-core/docs/product/product-description.md\`.

> **Заполнить:** ценности — раздел на каждую: заголовок-выбор и что из неё следует на деле — шаг «Ценности» листа запуска
`,
  },
  {
    name: 'personas',
    item: 'personas',
    path: 'docs/product/about/personas/index.md',
    step: STEP.personas,
    required: true,
    risk: 'работу не на ком примерить: нет людей, от лица которых агент проверяет, нужна ли она',
    link: {
      from: 'docs/product/people/product.md',
      under: KNOWLEDGE,
      line: LINE.personas,
    },
    content: `# Персоны {{name}}

**Назначение:** люди, для которых делается продукт. Персона — о человеке и его жизни, а не о задаче; правила выбора и форма файла — \`node_modules/dmg-core/docs/product/personas.md\`.

> **Заполнить:** откуда персоны взяты и когда; таблица «персона — кто это» со ссылками на файлы — шаг «Персоны» листа запуска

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
    link: {
      from: 'docs/product/people/user.md',
      under: KNOWLEDGE,
      line: LINE.traits,
    },
    content: `# Склад персоны

**Назначение:** что движет людьми продукта — что тянет вниз и что вверх; примеряется к любой роли. Форма — \`node_modules/dmg-core/docs/product/personas.md\`.

> **Заполнить:** таблица «что движет — тянет вниз — тянет вверх» — шаг «Персоны» листа запуска
`,
  },
  {
    name: 'founder',
    item: 'founder',
    path: 'docs/product/about/founder.md',
    step: STEP.founder,
    required: false,
    risk: 'product спорит общими словами: некому отстоять продукт, когда владельца нет в комнате',
    link: {
      from: 'docs/product/people/product.md',
      under: KNOWLEDGE,
      line: LINE.founder,
    },
    content: `# Персона специалиста: product

**Назначение:** от чьего лица product отстаивает продукт, когда владельца нет в комнате. Форма — \`node_modules/dmg-core/docs/product/personas.md\`.

> **Заполнить:** кто; во что верит; как спорит в комнате; чего не скажет никогда; что его злит; чего хочет от продукта — шаг «Персона product» листа запуска
`,
  },
  {
    name: 'tech-stack',
    item: 'stack',
    path: 'docs/product/about/tech-stack.md',
    step: STEP.stack,
    required: true,
    risk: 'агент предложит чужой стек или возьмёт то, от чего продукт отказался',
    link: {
      from: 'docs/product/people/common.md',
      under: KNOWLEDGE,
      line: LINE['tech-stack'],
    },
    content: `# Стек {{name}}

**Назначение:** на чём строим сверх платформы и почему; чего не берём. Версии и команды — [команды и гейт]({{sheet:commands}}).

> **Заполнить:** хранилище, каналы, внешние сервисы — что выбрано и почему; чего не берём — шаг «Стек и команды» листа запуска
`,
  },
  {
    name: 'commands',
    item: 'stack',
    path: 'docs/guides/commands.md',
    step: STEP.stack,
    required: true,
    risk: 'агент не знает, какой командой проверить работу перед сдачей',
    link: {
      from: 'docs/product/manager.md',
      under: KNOWLEDGE,
      line: LINE.commands,
    },
    content: `# Команды и гейт

**Назначение:** какой командой что проверяется в проекте и как подготовить свежую копию репозитория.

| Команда | Что делает |
|---|---|
| \`bun run check\` | гейт любой правки: линтер, типы, архитектура, тесты, документы, снимок состояния |
| \`bun run docs:check\` | проверка документов |
| \`bun run docs:gen\` | пересборка состояния из графа — после правки манифестов |
| \`bunx dmg-core launch --check\` | готов ли продукт к работе |

Свежая копия: \`bun install\`, затем \`bun run check\`.

> **Заполнить:** проверки сверх гейта каркаса, если они есть, — шаг «Стек и команды» листа запуска
`,
  },
  {
    name: 'roadmap',
    item: 'plans',
    path: 'docs/roadmap/index.md',
    step: STEP.plans,
    required: true,
    risk: 'адрес «что в планах» ведёт в пустоту: долг и отложенное негде искать',
    link: { from: 'docs/index.md', line: LINE.roadmap },
    content: `# Планы {{name}}

**Назначение:** всё, что не делается сейчас: долг, обсуждение, отложенное. Что берём следующим — раздел «Очередь» \`work/index.md\`.

---

${LINE.debt}
${LINE.discussion}
${LINE.deferred}
`,
  },
  {
    name: 'debt',
    item: 'plans',
    path: 'docs/roadmap/debt.md',
    step: STEP.plans,
    required: true,
    risk: 'известный долг негде записать — он теряется',
    link: { from: 'docs/roadmap/index.md', line: LINE.debt },
    content: `# Долг {{name}}

**Назначение:** известно, каким должно быть, но этого нет или оно неполное. Форматы записей — \`node_modules/dmg-core/docs/product/queues.md\`.

**Серия:** \`{{code}}-DEBT-<n>\`

**Последний выданный ID:** {{code}}-DEBT-${NONE}
`,
  },
  {
    name: 'discussion',
    item: 'plans',
    path: 'docs/roadmap/discussion.md',
    step: STEP.plans,
    required: true,
    risk: 'идею или сомнение негде записать до решения',
    link: { from: 'docs/roadmap/index.md', line: LINE.discussion },
    content: `# Обсуждение {{name}}

**Назначение:** идеи и сомнения: неясно, делать ли вообще или каким путём. Формат записи — \`node_modules/dmg-core/docs/product/queues.md\`.

**Серия:** \`DISC-{{code}}-<n>\`

**Последний выданный ID:** DISC-{{code}}-${NONE}
`,
  },
  {
    name: 'deferred',
    item: 'plans',
    path: 'docs/roadmap/deferred.md',
    step: STEP.plans,
    required: true,
    risk: 'отложенное желание теряется или делается молча',
    link: { from: 'docs/roadmap/index.md', line: LINE.deferred },
    content: `# Отложенное {{name}}

**Назначение:** желания за рамкой работ: понятно, что хочется; когда — решает человек. Пункт — что отложено, почему и откуда.

> **Заполнить:** что уже решили не делать сейчас и почему; пусто — так и написать — шаг «Очереди и планы» листа запуска
`,
  },
  {
    name: 'decisions',
    item: 'plans',
    path: 'docs/decisions.md',
    step: STEP.plans,
    required: true,
    risk: 'причины решений негде записать: вопрос «почему так» останется без ответа',
    link: { from: 'docs/index.md', line: LINE.decisions },
    content: `# Решения {{name}}

**Назначение:** реестр решений проекта: что решили и почему. Решения пакета — \`bunx dmg-core docs show D-<n>\`.

**Серия:** \`D-{{code}}-<n>\`
`,
  },
  {
    name: 'numbering',
    item: 'plans',
    path: 'docs/guides/numbering.md',
    step: STEP.plans,
    required: true,
    risk: 'записи реестров получат случайные номера: серии и следующий номер не названы',
    link: {
      from: 'docs/product/manager.md',
      under: KNOWLEDGE,
      line: LINE.numbering,
    },
    content: `# Нумерация

**Назначение:** серии ID проекта и где взять следующий номер. Правила реестров — \`node_modules/dmg-core/docs/product/queues.md\`.

| Серия | Что | Реестр |
|---|---|---|
| \`D-{{code}}-<n>\` | решения | [решения]({{sheet:decisions}}) |
| \`{{code}}-DEBT-<n>\` | долг | [долг]({{sheet:debt}}) |
| \`DISC-{{code}}-<n>\` | обсуждение | [обсуждение]({{sheet:discussion}}) |

Следующий номер — после строки «Последний выданный ID» в шапке реестра; у решений — максимум + 1. Серии без кода проекта (\`D-<n>\`, \`DEBT-<n>\`, \`DISC-<n>\`) — записи пакета \`dmg-core\`.

> **Заполнить:** код серий \`{{code}}\` предложен по имени проекта — подтверди у человека или поправь здесь и в шапках реестров — шаг «Очереди и планы» листа запуска
`,
  },
  {
    name: 'instructions',
    item: 'instructions',
    path: 'AGENTS.md',
    step: STEP.instructions,
    required: true,
    risk: 'сессия не знает языка, данных и запретов проекта и не приходит на лист входа',
    content: `# {{name}}

**Первое действие любой сессии — с задачей или с вопросом — прочитать целиком \`node_modules/dmg-core/docs/product/entry.md\`.** До этого не отвечай, не ищи по дереву и ничего не меняй: лист говорит, кто ты, что читать, в какой процесс идти и где лежит ответ на вопрос.

Проект на \`dmg-core\`. Файл — то, что агент знает в любой сессии: язык, данные, запреты, гейт; правь его как обычный текст проекта.

## Язык

> **Заполнить:** на каком языке ответы, документы и комментарии — шаг «Файл инструкций» листа запуска

## Данные

> **Заполнить:** какие данные нельзя потерять и где они лежат; «живых данных пока нет» — тоже ответ — шаг «Файл инструкций» листа запуска

## Запреты

> **Заполнить:** чего агенту нельзя делать без человека — шаг «Файл инструкций» листа запуска

## Гейт

\`bun run check\` — гейт любой правки.
`,
  },
];

/**
 * Заготовки листов ядра для каркаса контура — первый владелец каталога:
 * тексты с заголовками формы и пометками
 * `> **Заполнить:** <что> — шаг «<имя>» листа запуска`. Вопросов и примеров в
 * них нет — они в листе запуска и листах формы.
 * @see src/cli/launch/launch-catalog.test.ts
 */
export const LAUNCH_TEMPLATES: LaunchOwned = {
  owner: 'dmg-core',
  sheets: SHEETS,
};
