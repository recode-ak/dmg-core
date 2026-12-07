import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { useTempDir } from '#core/testing/index';
import { AppLoadError, AppLoader } from './app-loader';

const temp = useTempDir('dmg-core-app-loader-');

// Загрузку файла и тексты `graph:` закрепляет `main-graph.test.ts`, отказ
// «нет файла» с префиксом `docs gen:` — `main-docs-gen.test.ts`; здесь —
// префикс в отказе по форме файла.
describe('AppLoader: префикс команды в отказах', () => {
  test('docs gen: файл не вида GraphApp — AppLoadError с префиксом docs gen', async () => {
    const loader = new AppLoader(temp().path, 'docs gen');
    writeFileSync(
      temp().file('wrong.ts'),
      'export default { providers: [] };\n',
    );
    const wrong = await loader.load('wrong.ts').catch((e: AppLoadError) => e);
    expect(wrong).toBeInstanceOf(AppLoadError);
    expect((wrong as AppLoadError).message).toBe(
      'docs gen: wrong.ts — нужен export default { def: AppDef, providers?: GraphProvider[] }',
    );
  });
});
