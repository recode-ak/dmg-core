import { describe, expect, test } from 'bun:test';
import { useTempDir } from '#core/testing/index';
import { GenLayout } from '../../gen/layout';
import { CodePaths } from '../../graph/docs/code-paths';
import { defaultLayout, TODO_CODE } from '../../graph/docs/docs.test-kit';
import type { GraphDocsCodeQuery } from '../../graph/docs/graph-docs.types';
import { CodeScan } from './code-scan';

const UC_DOMAIN: GraphDocsCodeQuery = {
  place: 'domain',
  module: 'todo',
  name: 'createTask',
  suffix: 'uc',
};

const STORE = { store: { dir: 'src/shop/{m}' } } as const;

describe('CodeScan: чтение дерева по раскладке', () => {
  const temp = useTempDir('dmg-core-code-scan-');

  const write = async (...paths: string[]) => {
    for (const path of paths) {
      await Bun.write(`${temp().path}/${path}`, 'export {};\n');
    }
  };

  test('собирает файлы domain, backend и слоёв по каталогам раскладки', async () => {
    const shop = 'src/shop/food/bread.item.ts';
    await write(TODO_CODE.ucDomain, TODO_CODE.ucBackend, shop);
    const paths = await new CodeScan(temp().path).read(defaultLayout(STORE));
    const lookup = paths.lookup();
    expect(lookup.find(UC_DOMAIN)).toEqual([TODO_CODE.ucDomain]);
    expect(lookup.find({ ...UC_DOMAIN, place: 'backend' })).toEqual([
      TODO_CODE.ucBackend,
    ]);
    expect(
      lookup.find({
        place: { layer: 'store' },
        module: 'food',
        name: 'bread',
        suffix: 'item',
      }),
    ).toEqual([shop]);
    expect(lookup.misses()).toEqual([]);
  });

  test('`{m}` посреди пути раскрывается в `*`: все модули читаются, чужие каталоги — нет', async () => {
    const domain = 'packages/todo/domain/task/uc/create-task.uc.ts';
    const backend = 'packages/todo/src/task/uc/create-task.uc.ts';
    await write(
      domain,
      backend,
      'packages/users/domain/user/uc/get-user.uc.ts',
      'src/elsewhere/create-task.uc.ts',
    );
    const layout = new GenLayout(
      { domain: 'packages/{m}/domain', backend: 'packages/{m}/src' },
      '.',
    );
    const lookup = (await new CodeScan(temp().path).read(layout)).lookup();
    expect(lookup.find(UC_DOMAIN)).toEqual([domain]);
    expect(lookup.find({ ...UC_DOMAIN, place: 'backend' })).toEqual([backend]);
    expect(
      lookup.find({ ...UC_DOMAIN, module: 'elsewhere', name: 'createTask' }),
    ).toEqual([]);
  });

  test('каталоги node_modules пропускаются', async () => {
    const real = 'src/backend/todo/task/uc/create-task.uc.ts';
    await write(real, 'src/backend/todo/node_modules/dep/uc/create-task.uc.ts');
    const lookup = (
      await new CodeScan(temp().path).read(defaultLayout())
    ).lookup();
    expect(lookup.find({ ...UC_DOMAIN, place: 'backend' })).toEqual([real]);
  });

  test('каталога раскладки нет — пусто, а не ошибка; причина — «нет файла»', async () => {
    const lookup = (
      await new CodeScan(temp().path).read(defaultLayout(STORE))
    ).lookup();
    expect(lookup.find(UC_DOMAIN)).toEqual([]);
    expect(lookup.misses()).toHaveLength(1);
    expect(lookup.misses()[0]).toContain('нет `*.uc.ts`');
  });

  test('файл, лежащий под двумя каталогами раскладки, — один путь, а не «несколько»', async () => {
    await write(TODO_CODE.ucBackend);
    const layout = defaultLayout({ mirror: { dir: 'src/backend/{m}' } });
    const lookup = (await new CodeScan(temp().path).read(layout)).lookup();
    expect(lookup.find({ ...UC_DOMAIN, place: 'backend' })).toEqual([
      TODO_CODE.ucBackend,
    ]);
    expect(lookup.misses()).toEqual([]);
  });

  test('результат совпадает с `of` по тому же списку файлов', async () => {
    const files = [TODO_CODE.ucDomain, TODO_CODE.ucBackend, TODO_CODE.arDomain];
    await write(...files);
    const layout = defaultLayout();
    const scanned = (await new CodeScan(temp().path).read(layout)).lookup();
    const listed = CodePaths.of(layout, files).lookup();
    for (const query of [
      UC_DOMAIN,
      { ...UC_DOMAIN, place: 'backend' },
    ] as const) {
      expect(scanned.find(query)).toEqual(listed.find(query));
    }
  });

  test('файл processes/ в индексе; `packages/x/y.ts` вне домена — нет', async () => {
    const root = 'src/platform/domain/processes/task-path.process.ts';
    await write(root, 'src/platform/domain/other.process.ts');
    const lookup = (
      await new CodeScan(temp().path).read(defaultLayout())
    ).lookup();
    const query = {
      place: 'domainRoot',
      within: 'processes',
      suffix: 'process',
    } as const;
    expect(lookup.find({ ...query, name: 'taskPath' })).toEqual([root]);
    expect(lookup.find({ ...query, name: 'other' })).toEqual([]);

    await write(
      'packages/processes/task-path.process.ts',
      'packages/x/y.process.ts',
    );
    const layout = new GenLayout(
      { domain: 'packages/{m}/domain', backend: 'packages/{m}/src' },
      '.',
    );
    const inPackages = (await new CodeScan(temp().path).read(layout)).lookup();
    expect(inPackages.find({ ...query, name: 'taskPath' })).toEqual([
      'packages/processes/task-path.process.ts',
    ]);
    expect(inPackages.find({ ...query, name: 'y' })).toEqual([]);
  });
});
