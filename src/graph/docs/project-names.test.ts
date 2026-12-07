import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

const SRC = join(import.meta.dir, '../..');

/** Имена прикладных проектов: имена пакета в файлах среза не встречаются (НФР-2). */
const NAMES = new RegExp(['u' + '7', 'open' + '-school'].join('|'), 'i');

/** Файлы среза `docs gen` вне каталога `src/graph/docs`. */
const SLICE_FILES = [
  'cli/app-loader.ts',
  'cli/app-loader.test.ts',
  'cli/docs-gen-command.ts',
  'cli/docs/generated-tree.ts',
  'cli/main-docs-gen.test.ts',
  'testing/example/screen-docs.test.ts',
  'graph/domain/domain-provider.docs.test.ts',
];

function sliceFiles(): string[] {
  const own = [
    ...new Bun.Glob('**/*').scanSync({ cwd: join(SRC, 'graph/docs') }),
  ].map((file) => `graph/docs/${file}`);
  return [...own, ...SLICE_FILES];
}

describe('срез docs gen: нейтральность к проектам', () => {
  test('в файлах среза нет имён прикладных проектов', async () => {
    const offenders: string[] = [];
    for (const file of sliceFiles()) {
      const text = await Bun.file(join(SRC, file)).text();
      text.split('\n').forEach((line, index) => {
        if (NAMES.test(line)) offenders.push(`${file}:${index + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
