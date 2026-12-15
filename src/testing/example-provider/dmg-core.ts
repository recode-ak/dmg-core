/**
 * Вход поставщика `example-provider`: вид `gen` и листы каркаса контура
 * `launch`. Фикстура — образец пакета, расширяющего `dmg-core`. Свой
 * `package.json` отрезает `imports` пакета, поэтому `dmg-core` отсюда
 * импортируется относительными путями.
 * @see src/cli/dmg-core-cli.providers.test.ts
 * @see src/gen/main.test.ts
 * @see src/cli/provider-package.test.ts
 * @see scripts/consumer-e2e.sh — копия пакетом: импорт `../../gen/index` → `dmg-core/gen`
 */
import { join } from 'node:path';
import {
  GenError,
  type GenPlan,
  type GenProvider,
  type GenProviderKind,
  type LaunchProvider,
} from '../../gen/index';

const NAME = 'example-unit';

/**
 * Единица слоя `example-unit`: `index.ts` и, если у слоя есть пакет, его
 * `package.json` — скрипты из `gen.packageScripts` проекта, своей константы нет.
 */
const plan: GenProviderKind['plan'] = (args, { layout }): GenPlan => {
  const [module, ...extra] = args;
  if (module === undefined || extra.length > 0) {
    throw new GenError(`Для «${NAME}» нужен один аргумент — <модуль>`);
  }
  const files: GenPlan['files'] = [
    {
      path: join(layout.layerDir(NAME, module), 'index.ts'),
      content: `export const unit = '${module}';\n`,
    },
  ];
  const pkg = layout.layerPackage(NAME, module);
  if (pkg === undefined) return { files, edits: [] };
  files.push({
    path: join(pkg.dir, 'package.json'),
    content: `${JSON.stringify(
      {
        name: pkg.name,
        private: true,
        type: 'module',
        exports: { '.': './src/index.ts' },
        scripts: layout.packageScripts(module),
      },
      null,
      2,
    )}\n`,
  });
  return {
    files,
    edits: [],
    dependencies: [
      {
        path: join(layout.root, 'package.json'),
        name: pkg.name,
        version: 'workspace:*',
      },
    ],
    notes: ['Затем bun install — чтобы пакет единицы появился в node_modules.'],
  };
};

export const gen: GenProvider = {
  kinds: [{ name: NAME, usage: '<модуль>', plan }],
};

/** Шаг дополнения листа «Запуск проекта», на котором заполняются листы слоя: шаг не из ядра — часть называется полем `part` */
const STEP = 'Единицы слоя';

/**
 * Листы слоя: первый назван в общем блоке ядра и сам называет лист ценностей
 * ядра там, где тот лежит у продукта; второй назван в файле первого.
 */
export const launch: LaunchProvider = {
  sheets: [
    {
      name: 'example-units',
      item: 'example',
      path: 'docs/product/about/example-units.md',
      step: STEP,
      part: 'project',
      required: true,
      risk: 'агент не знает, какие единицы слоя есть у продукта',
      content: `# Единицы слоя {{name}}

**Назначение:** какие единицы слоя есть у продукта и зачем каждая.

> **Заполнить:** единицы первой работы — шаг «${STEP}» запуска проекта

## Листы слоя
`,
      links: [
        {
          in: 'common',
          under: 'Знания проекта',
          line: '- [Единицы слоя]({{sheet:example-units}}) — выбираешь, в какой единице делать работу',
        },
      ],
      mentions: [
        {
          sheet: 'values',
          under: 'Листы слоя',
          line: '- [Ценности]({{sheet:values}}) — сверяешь с ними состав единиц',
        },
      ],
    },
    {
      name: 'example-unit-rules',
      item: 'example',
      path: 'docs/product/about/example-unit-rules.md',
      step: STEP,
      part: 'project',
      required: false,
      risk: 'единицы слоя называются и делятся каждый раз по-разному',
      content: `# Правила единиц {{name}}

**Назначение:** как у продукта называются и делятся единицы слоя.

> **Заполнить:** правило имени и границы единицы — шаг «${STEP}» запуска проекта
`,
      links: [
        {
          in: 'example-units',
          under: 'Листы слоя',
          line: '- [Правила единиц]({{sheet:example-unit-rules}}) — заводишь новую единицу',
        },
      ],
    },
  ],
};
