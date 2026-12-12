/**
 * `gen module <m>` с `gen.package` — пакет workspaces реализации
 * модуля над каталогом `src` (D-52): `package.json` с входом
 * `src/index.ts` и зависимостями, `tsconfig.json` поверх корневого. Без
 * `gen.package` пакета нет: заготовку пакета пишет проект.
 */
import { isAbsolute, join, posix } from 'node:path';
import { type GenArgs, PackageDefectError } from '../cli';
import { PackageManifest } from '../package-manifest';
import type { GenPlan } from '../plan';

/** Внешние зависимости пакета модуля: фреймворк и схемы JSON-репозиториев. */
const EXTERNAL = ['dmg-core', 'valibot'];

export function planModulePackage(args: GenArgs): GenPlan {
  const pkg = args.layout.package(args.module);
  if (pkg === undefined) return { files: [], edits: [] };
  const dependencies: Record<string, string> = {};
  for (const name of EXTERNAL) {
    const version = args.dependencies?.[name];
    if (version === undefined) {
      throw new PackageDefectError(
        `gen.package: нет версии ${name} для пакета модуля`,
      );
    }
    dependencies[name] = fromPackage(version, pkg.root);
  }
  const manifest = {
    name: pkg.name,
    private: true,
    type: 'module',
    exports: { '.': './src/index.ts' },
    scripts: args.layout.packageScripts(args.module),
    dependencies: PackageManifest.sorted({
      ...dependencies,
      [pkg.domain]: 'workspace:*',
    }),
  };
  // Форма biome: короткий массив — в одну строку.
  const tsconfig = `{
  "extends": "${pkg.root}/tsconfig.json",
  "include": ["src"]
}
`;
  return {
    files: [
      {
        path: join(pkg.dir, 'package.json'),
        content: `${JSON.stringify(manifest, null, 2)}\n`,
      },
      { path: join(pkg.dir, 'tsconfig.json'), content: tsconfig },
    ],
    edits: [],
  };
}

/** Tarball по имени файла: путь, хотя без `./` */
const TARBALL = /\.(tgz|tar\.gz)$/;

/**
 * Спецификатор из `package.json` корня — для пакета в каталоге на `root`
 * (путь пакета до корня, `../..`) ниже. Относительный путь (`./…`, `../…`,
 * `x.tgz`, `file:<относительный>`) bun разрешает от пакета — он пересчитан;
 * абсолютный путь, git, URL, диапазон реестра — как есть.
 */
function fromPackage(spec: string, root: string): string {
  const file = spec.startsWith('file:');
  const target = file ? spec.slice('file:'.length) : spec;
  const relative =
    !isAbsolute(target) &&
    (file ||
      target.startsWith('./') ||
      target.startsWith('../') ||
      (TARBALL.test(target) && !target.includes(':')));
  if (!relative) return spec;
  const moved = posix.join(root, target);
  return `${file ? 'file:' : ''}${moved.startsWith('.') ? moved : `./${moved}`}`;
}
