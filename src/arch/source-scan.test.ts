import { describe, expect, test } from 'bun:test';
import { useTempDir } from '#core/testing/index';
import { SourceScan } from './source-scan';

describe('SourceScan.processFiles', () => {
  const tmp = useTempDir('source-scan-');
  const put = (path: string) => Bun.write(tmp().file(path), 'x');
  const files = () => new SourceScan().processFiles(tmp().path);

  test('только *.process.ts, на любой глубине, без node_modules', async () => {
    await put('b.process.ts');
    await put('a/c.process.ts');
    await put('b.process.test.ts');
    await put('example.app.ts');
    await put('process.ts');
    await put('node_modules/x/x.process.ts');
    await put('a/node_modules/y/y.process.ts');
    expect(files()).toEqual(['a/c.process.ts', 'b.process.ts']);
  });

  test('нет каталога — пусто', () => {
    expect(new SourceScan().processFiles(tmp().file('nope'))).toEqual([]);
  });
});
