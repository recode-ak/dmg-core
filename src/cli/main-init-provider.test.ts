import { describe, expect, test } from 'bun:test';
import { mkdir, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { installProvider } from './cli.test-kit';

// Сквозной путь нового проекта со слоем: `init --profile … --provider` →
// состояние → `docs --check` → `launch` → `launch --check`, без ручных правок.
// Профиль один: пути листов и «Основа» от раскладки кода не зависят
// (`LaunchCatalog` профиля не знает), `providers` обоих профилей — в
// `scaffold/project-init.test.ts`.

const MAIN = join(import.meta.dir, 'main.ts');
const NEXT =
  'Дальше: bun install, bun run docs:gen, bun run check; затем:\n  разработчик — скажи агенту «настрой проект» (запуск проекта);\n  после него владелец — скажи агенту «опиши продукт» (описание продукта)\n';

const temp = useTempDir('dmg-core-init-provider-');

function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, ...args], { cwd: temp().path });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

const read = (path: string) => readFile(join(temp().path, path), 'utf8');

async function own(): Promise<string[]> {
  const found: string[] = [];
  const glob = new Bun.Glob('**/*');
  for await (const path of glob.scan({ cwd: temp().path, dot: true })) {
    if (!path.startsWith('node_modules/')) found.push(path);
  }
  return found.sort();
}

const SHEETS = `[
  {
    name: 'ui-specialist', item: 'ui', path: 'docs/product/people/ui.md',
    step: 'Слой UI', part: 'project', required: true, risk: 'ui не знает листов продукта',
    content: '# ui — дополнение {{name}}\\n\\n**Назначение:** что ui знает о продукте.\\n\\n**Основа:** [ui](../../../node_modules/acme-ui/docs/product/people/ui.md)\\n\\n## Знания проекта\\n',
    links: [{ in: 'people-index', line: '- [ui]({{sheet:ui-specialist}}) — рисуешь экран: дополнение проекта' }],
    mentions: [{ sheet: 'values', under: 'Знания проекта', line: '- [Ценности]({{sheet:values}}) — сверяешь текст экрана' }],
  },
  {
    name: 'voice', item: 'ui', path: 'docs/product/about/voice.md',
    step: 'Голос', part: 'product', required: false, risk: 'тексты продукта звучат вразнобой',
    content: '# Голос {{name}}\\n\\n**Назначение:** как продукт говорит с людьми.\\n\\n> **Заполнить:** тон и запреты — шаг «Голос» листа запуска слоя\\n',
    links: [{ in: 'ui-specialist', under: 'Знания проекта', line: '- [Голос]({{sheet:voice}}) — пишешь текст экрана' }],
  },
]`;

/** Ядро (этот репозиторий) и слой `acme-ui` в `node_modules` — как после `bun add` до `init` */
async function installed() {
  await mkdir(join(temp().path, 'node_modules'), { recursive: true });
  await symlink(
    join(import.meta.dir, '../..'),
    join(temp().path, 'node_modules/dmg-core'),
  );
  await installProvider(temp().path, 'acme-ui', {
    'dmg-core.ts': `export const launch = { sheets: ${SHEETS} };\n`,
    'docs/product/people/common.md':
      '# Общий блок — слой UI\n\n**Назначение:** общее слоя UI.\n\n**Основа:** `node_modules/dmg-core/docs/product/people/common.md`\n',
    'docs/product/people/ui.md': '# ui\n\n**Назначение:** экран.\n',
  });
}

describe('dmg-core init --profile --provider', () => {
  test('новый проект со слоем: документы зелёные без правок, launch — «Есть» без «Будет создан» и «Впиши», --check — только «Заполнить»', async () => {
    await installed();
    const init = run(
      'init',
      '--profile',
      'single',
      '--name',
      'bakery',
      '--provider',
      'acme-ui',
    );
    expect(init).toMatchObject({ code: 0, stderr: '' });
    expect(init.stdout).toContain('Создан: docs/product/people/ui.md\n');
    expect(init.stdout).toContain('Создан: docs/product/about/voice.md\n');
    expect(init.stdout).not.toContain('Впиши');
    expect(init.stdout).toEndWith(NEXT);
    expect(JSON.parse(await read('.dmg/config.json')).providers).toEqual([
      'acme-ui',
    ]);
    expect(await read('docs/product/people/common.md')).toContain(
      '**Основа:** [общий блок](../../../node_modules/acme-ui/docs/product/people/common.md)',
    );

    expect(run('docs', 'gen')).toMatchObject({ code: 0, stderr: '' });
    const docs = run('docs', '--check');
    expect(docs.stdout + docs.stderr).not.toContain('DOC-');
    expect(docs.code).toBe(0);

    const plan = run('launch');
    expect(plan).toMatchObject({ code: 0, stderr: '' });
    const rows = plan.stdout.trimEnd().split('\n');
    expect(rows.slice(0, 2)).toEqual([
      'Каркас контура: bakery, код серий BA',
      'Есть — не тронут:',
    ]);
    expect(rows).toContain('  ui-specialist — docs/product/people/ui.md');
    expect(rows).toContain('  voice — docs/product/about/voice.md');
    expect(plan.stdout).not.toMatch(/Будет создан|Впиши|По-своему/);

    const check = run('launch', '--check', 'product');
    expect(check).toMatchObject({ code: 1, stderr: '' });
    const missing = check.stdout.trimEnd().split('\n').slice(2, -2);
    expect(missing).toContain(
      '  шаг «Голос» — docs/product/about/voice.md — заполни по пометкам «Заполнить» (строки: 5); тексты продукта звучат вразнобой',
    );
    const project = run('launch', '--check', 'project');
    expect(project).toMatchObject({ code: 1, stderr: '' });
    for (const row of [
      ...missing,
      ...project.stdout.trimEnd().split('\n').slice(2, -2),
    ]) {
      expect(row).toContain('заполни по пометкам «Заполнить»');
    }
  }, 60_000);

  test('--dry-run — листы слоя в плане, ничего не записано', async () => {
    await installed();
    const result = run(
      'init',
      '--profile',
      'single',
      '--name',
      'bakery',
      '--provider',
      'acme-ui',
      '--dry-run',
    );
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain(
      'Будет создан: docs/product/people/ui.md\n',
    );
    expect(await own()).toEqual([]);
  });

  test.each([
    [[], 'без --dry-run'],
    [['--dry-run'], 'с --dry-run'],
  ])(
    'поставщик не установлен (%j) — код 1, слова о порядке, ничего не записано',
    async (flags) => {
      const result = run(
        'init',
        '--profile',
        'single',
        '--provider',
        'ghost-ui',
        ...flags,
      );
      expect(result).toEqual({
        code: 1,
        stdout: '',
        stderr:
          'Ошибка: Поставщик «ghost-ui» не установлен: поставь его до init — bun add ghost-ui\n',
      });
      expect(await own()).toEqual([]);
    },
  );

  test('вход поставщика не той формы — код 1, отказ поставки без стека, ничего не записано', async () => {
    await installProvider(temp().path, 'acme-ui', {
      'dmg-core.ts': 'export const launch = { sheets: [{ name: "Voice" }] };\n',
    });
    const result = run('init', '--profile', 'single', '--provider', 'acme-ui');
    expect(result).toEqual({
      code: 1,
      stdout: '',
      stderr:
        'Ошибка поставки acme-ui: вход acme-ui/dmg-core — launch.sheets[0].name — имя листа в kebab-case (a-z, 0-9, дефисы)\n',
    });
    expect(await own()).toEqual([]);
  });

  test('лист поставщика с именем листа ядра — код 1, отказ каталога без стека, ничего не записано', async () => {
    await installProvider(temp().path, 'acme-ui', {
      'dmg-core.ts': `export const launch = { sheets: [{ ...${SHEETS}[1], name: 'values' }] };\n`,
    });
    const result = run('init', '--profile', 'single', '--provider', 'acme-ui');
    expect(result).toEqual({
      code: 1,
      stdout: '',
      stderr: 'лист «values» объявлен дважды: dmg-core и acme-ui\n',
    });
    expect(await own()).toEqual([]);
  });

  test('лист поставщика со своим шагом без part — код 1, отказ поставки без стека, ничего не записано', async () => {
    await installProvider(temp().path, 'acme-ui', {
      'dmg-core.ts': `export const launch = { sheets: [{ ...${SHEETS}[1], part: undefined }] };\n`,
    });
    const result = run('init', '--profile', 'single', '--provider', 'acme-ui');
    expect(result).toEqual({
      code: 1,
      stdout: '',
      stderr:
        'Ошибка поставки acme-ui: вход acme-ui/dmg-core — launch.sheets[0].part — лист «voice», шаг «Голос» не из ядра: нужна часть project или product\n',
    });
    expect(await own()).toEqual([]);
  });

  test('пакет установлен, но не поставщик — код 1, свой отказ, ничего не записано', async () => {
    await installed();
    const result = run('init', '--profile', 'single', '--provider', 'dmg-core');
    expect(result).toEqual({
      code: 1,
      stdout: '',
      stderr:
        'Ошибка: У пакета «dmg-core» нет входа dmg-core/dmg-core — это не поставщик\n',
    });
    expect(await own()).toEqual([]);
  });

  test('--provider без --profile — ошибка ввода, ничего не записано', async () => {
    const result = run('init', '--provider', 'acme-ui');
    expect(result).toEqual({
      code: 1,
      stdout: '',
      stderr:
        'Ошибка: --name, --provider и --dry-run — только вместе с --profile\n',
    });
    expect(await own()).toEqual([]);
  });
});
