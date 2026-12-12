import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { put } from './cli.test-kit';
import { PackageSource } from './package-source';

// Версии зависимостей пакета — из его package.json: по ним каркас проекта
// (`init --profile`) пишет зависимости потребителя.

const PACKAGE_ROOT = join(import.meta.dir, '../..');

const PACKAGE_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'dmg-core', version: '1.0.0' }),
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'package-source-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('PackageSource: версии зависимостей', () => {
  it('peer и dev — как в package.json пакета', async () => {
    const manifest = JSON.parse(
      await readFile(join(PACKAGE_ROOT, 'package.json'), 'utf8'),
    );

    const pkg = await PackageSource.load(PACKAGE_ROOT);

    expect(pkg.version).toBe(manifest.version);
    expect(pkg.peerDependencies).toEqual(manifest.peerDependencies);
    expect(pkg.devDependencies).toEqual(manifest.devDependencies);
    expect(pkg.peerDependencies.valibot).toBeString();
    expect(pkg.devDependencies['@biomejs/biome']).toBeString();
  });

  it('moduleDependencies — диапазоны пакета модуля: dmg-core и peer valibot', async () => {
    const pkg = await PackageSource.load(PACKAGE_ROOT);

    expect(pkg.moduleDependencies()).toEqual({
      'dmg-core': `^${pkg.version}`,
      valibot: expect.stringMatching(/^\^/),
    });
    expect(pkg.moduleDependencies().valibot).toBe(
      pkg.peerDependencies.valibot ?? 'нет',
    );
  });

  it('moduleDependencies — спецификатор, объявленный проектом, главнее версии пакета', async () => {
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'dmg-core',
        version: '1.0.0',
        peerDependencies: { valibot: '^1.5.0' },
      }),
    );
    const pkg = await PackageSource.load(dir);
    const tag = 'github:acme/dmg-core#v1.0.0';

    expect(
      pkg.moduleDependencies({ dependencies: { 'dmg-core': tag } }),
    ).toEqual({ 'dmg-core': tag, valibot: '^1.5.0' });
    expect(
      pkg.moduleDependencies({
        dependencies: { valibot: '1.6.0' },
        devDependencies: { 'dmg-core': tag, valibot: '^9' },
      }),
    ).toEqual({ 'dmg-core': tag, valibot: '1.6.0' });
    expect(pkg.moduleDependencies({ dependencies: { other: '1' } })).toEqual({
      'dmg-core': '^1.0.0',
      valibot: '^1.5.0',
    });
  });

  it('нет секций зависимостей — пустые словари', async () => {
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'dmg-core', version: '1.0.0' }),
    );

    const pkg = await PackageSource.load(dir);

    expect(pkg.peerDependencies).toEqual({});
    expect(pkg.devDependencies).toEqual({});
  });
});

describe('PackageSource: пакет dmg-core', () => {
  it('читает версию пакета', async () => {
    await put(dir, PACKAGE_FILES);
    const pkg = await PackageSource.load(dir);
    expect(pkg.version).toBe('1.0.0');
  });

  it('имя — dmg-core, даже если в манифесте другое', async () => {
    await put(dir, {
      'package.json': JSON.stringify({ name: 'other', version: '3.0.0' }),
    });
    const pkg = await PackageSource.load(dir);
    expect(pkg.name).toBe('dmg-core');
  });
});
