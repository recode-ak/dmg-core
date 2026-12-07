import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { useTempDir } from '#core/testing/index';
import { AppLoadError, AppLoader } from './app-loader';

const temp = useTempDir('dmg-core-app-loader-');

// Загрузку файла и тексты `graph:` закрепляет `main-graph.test.ts`; здесь —
// только префикс команды `docs gen` в тех же отказах.
describe('AppLoader: префикс команды в отказах', () => {
  test('docs gen: нет файла и файл не вида GraphApp — AppLoadError с префиксом docs gen', async () => {
    const loader = new AppLoader(temp().path, 'docs gen');
    const missing = await loader
      .load('нет-такого.ts')
      .catch((e: AppLoadError) => e);
    expect(missing).toBeInstanceOf(AppLoadError);
    expect((missing as AppLoadError).message).toBe(
      'docs gen: нет файла нет-такого.ts',
    );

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
