import { expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { useTempDir } from '#core/testing/index';
import { SiteDir } from './site-dir';

const temp = useTempDir('dmg-core-site-dir-');

test('запись сорвалась — ни каталога, ни временного не остаётся', async () => {
  const files = new Map([
    ['a', 'файл'],
    ['a/index.html', 'а здесь нужен каталог'],
  ]);

  await expect(new SiteDir(temp().path, 'site').write(files)).rejects.toThrow();
  expect(readdirSync(temp().path)).toEqual([]);
});
