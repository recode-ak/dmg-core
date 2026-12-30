/**
 * `gen aggregate <m>.<agg>` — прикладной слой (D-52): порт `repo` и
 * JSON-репозиторий; оба — во вход пакета модуля `index.ts` (корень сборки
 * передаёт репозитории в фабрику), JSON-репозиторий — в фабрику модуля в
 * корне сборки (`AppWiring`).
 */
import { join } from 'node:path';
import type { GenArgs } from '../cli';
import { namedImport, sortImports, sortNames } from '../import-order';
import { toCamel, toPascal } from '../naming';
import type { GenPlan, PlannedFile } from '../plan';
import { fit, list } from '../wrap';
import { createInputConst } from './aggregate';
import { AppWiring } from './app-wiring';

/**
 * Шапка класса с `extends` и `implements`, как её форматирует biome: в одну
 * строку до 80 символов, иначе — в столбик с `{` на отдельной строке.
 */
function classHeader(name: string, base: string, port: string): string {
  const line = `export class ${name} extends ${base} implements ${port} {`;
  return line.length <= 80
    ? line
    : `export class ${name}\n  extends ${base}\n  implements ${port}\n{`;
}

/** Путь фейка порта от каталога пакета реализации: рядом с портом. */
export const repoFakeRel = (a: string): string => join(a, `${a}.repo.fake.ts`);

/**
 * Фейк порта \`<A>Repo\` для тестов UC/ER/Job: \`MemoryRepo\` из
 * \`dmg-core/testing\`, снапшот — \`StateOf<typeof <A>ArDef>\` (state
 * агрегата вне \`infra/**\` не импортируется, DOM-01). Создаёт
 * \`gen aggregate\`, а для агрегата от старой версии \`gen\` — \`gen uc\`.
 */
export function planRepoFake(args: GenArgs): PlannedFile {
  const { module: m, aggregate: a = '' } = args;
  const P = toPascal(a);
  const src = args.layout.backendDir(m);
  const base = `MemoryRepo<${P}Ar, StateOf<typeof ${P}ArDef>>`;
  const header = fit(
    `export class ${P}RepoFake extends ${base} implements ${P}Repo {`,
    `export class ${P}RepoFake\n  extends ${base}\n  implements ${P}Repo\n{`,
    `export class ${P}RepoFake\n  extends MemoryRepo<\n    ${P}Ar,\n    StateOf<typeof ${P}ArDef>\n  >\n  implements ${P}Repo\n{`,
  );
  const content = `${sortImports([
    namedImport(
      [`${P}Ar`, `${P}ArDef`],
      args.layout.domainImport(m, join(src, a)),
    ),
    "import type { StateOf } from 'dmg-core';",
    "import { MemoryRepo } from 'dmg-core/testing';",
    `import type { ${P}Repo } from './${a}.repo';`,
  ])}

/**
 * Фейк порта \`${P}Repo\` для тестов UC/ER/Job: запись — память базы,
 * \`findById\` — по uuid из памяти. Выборка порта (\`find*\`) со сценарием
 * в \`queries\` теста json-repo — \`this.where\` по ключам снимка и вопрос Ar,
 * как у настоящего; без сценария на фейке (\`on: 'real'\`) — \`this.unanswered\`.
 */
${header}
  constructor() {
${list('    ', 'super(', [`${P}ArDef`, `${P}Ar.restore`], ');')}
  }

  findById = async (uuid: string) => this.restored(uuid);
}
`;
  return { path: join(src, repoFakeRel(a)), content };
}

export function planAppAggregate(args: GenArgs): GenPlan {
  const { module: m, aggregate: a = '' } = args;
  const P = toPascal(a);
  const src = args.layout.backendDir(m);
  const domain = (dir: string) => args.layout.domainImport(m, join(src, dir));
  const modulePath = join(src, `${m}.module.ts`);
  const indexPath = join(src, 'index.ts');

  /** Сигнатура \`findById\` с отступом \`pad\` (у класса — \`async\`). */
  const findById = (head: string, end: string) => {
    const pad = head.replace(/\S.*$/, '');
    const name = head.trimStart();
    return list(
      pad,
      `${name}findById(`,
      ['uuid: string'],
      `): Promise<${P}Ar | undefined>${end}`,
    );
  };

  const repoSrc = `${sortImports([
    `import type { ${P}Ar } from '${domain(a)}';`,
    "import type { Repository } from 'dmg-core/app';",
  ])}

/** Порт репозитория: принимает и возвращает Ar (API-03). */
${fit(
  `export type ${P}Repo = Repository<${P}Ar> & {\n${findById('  ', ';')}\n};`,
  `export type ${P}Repo =\n  Repository<${P}Ar> & {\n${findById('    ', ';')}\n  };`,
)}
`;

  const jsonRepoSrc = `${sortImports([
    namedImport([`${P}Ar`, `${P}ArDef`], domain('infra')),
    namedImport(
      sortNames(['JsonFile', 'type StoredRecord', 'VersionedRepository']),
      'dmg-core/app',
    ),
    "import * as v from 'valibot';",
    `import type { ${P}Repo } from '../${a}/${a}.repo';`,
  ])}

const Rows = v.array(${P}ArDef.state);

/**
 * Агрегаты в JSON-файле (D-36, D-118): массив снапшотов. Только хранение —
 * состояние разбирает схема Def, агрегат восстанавливает \`${P}Ar.restore\`.
 * Запись — под замком: чтение → сверка версии → запись атомарны в процессе;
 * файл — через \`JsonFile\`.
 */
${classHeader(`${P}JsonRepo`, `VersionedRepository<${P}Ar>`, `${P}Repo`)}
  readonly aggregate = ${P}ArDef;
  private readonly file: JsonFile;

  constructor(filePath: string) {
    super();
    this.file = new JsonFile(filePath);
  }

${findById('  async ', ' {')}
    const row = (await this.rows()).find((r) => r.uuid === uuid);
    return row && ${P}Ar.restore(row);
  }

  protected async stored(uuid: string): Promise<StoredRecord | undefined> {
    return (await this.rows()).find((r) => r.uuid === uuid);
  }

  protected async write(ar: ${P}Ar): Promise<void> {
    const next = (await this.rows()).filter((r) => r.uuid !== ar.uuid);
    next.push(ar.snapshot());
    await this.file.write(next);
  }

  private async rows() {
    const raw = await this.file.read();
    return raw === undefined ? [] : v.parse(Rows, raw);
  }
}
`;

  const create = `${P}Ar.create({ ...createInput, uuid }, T0)`;
  /** Поля объекта `RepoContract` с отступом `pad`. */
  const fields = (pad: string) =>
    [
      `name: '${P}JsonRepo',`,
      `real: (path) => new ${P}JsonRepo(path),`,
      `fake: () => new ${P}RepoFake(),`,
      fit(
        `${pad}sample: (uuid) => expectOk(${create}),`,
        `${pad}sample: (uuid) =>\n${pad}  expectOk(${create}),`,
        `${pad}sample: (uuid) =>\n${pad}  expectOk(\n${pad}    ${create},\n${pad}  ),`,
      ).trimStart(),
      `restore: ${P}Ar.restore,`,
    ]
      .map((field) => `${pad}${field}`)
      .join('\n');
  const types = [`${P}Ar`, `StateOf<typeof ${P}ArDef>`, `${P}Repo`];
  const open = `new RepoContract<${types.join(', ')}>(`;
  // Три формы biome: объект прижат к скобке, объект на своей строке (влезает
  // `…>(`, но не `…>({`) и типы в столбик.
  const contract = fit(
    `${open}{\n${fields('  ')}\n}).describe();`,
    `${open}\n  {\n${fields('    ')}\n  },\n).describe();`,
    `${list('', 'new RepoContract<', types, '>({', { comma: false })}\n${fields('  ')}\n}).describe();`,
  );

  const testSrc = `${sortImports([
    namedImport(
      sortNames([`type Create${P}`, `${P}Ar`, `type ${P}ArDef`]),
      domain('infra'),
    ),
    "import type { StateOf } from 'dmg-core';",
    "import { expectOk, RepoContract } from 'dmg-core/testing';",
    `import type { ${P}Repo } from '../${a}/${a}.repo';`,
    `import { ${P}RepoFake } from '../${a}/${a}.repo.fake';`,
    `import { ${P}JsonRepo } from './${a}.json-repo';`,
  ])}

const ID = '0b6f2c1e-8a4d-4f3b-9c2e-1d5a7b9e3f10';
const T0 = Date.UTC(2026, 9, 1);
${createInputConst(P)}

// Выборку порта (\`find*\`) — сценарием в \`queries\`:
// node_modules/dmg-core/docs/reference/repo-contract.md
${contract}
`;

  return {
    files: [
      { path: join(src, a, `${a}.repo.ts`), content: repoSrc },
      planRepoFake(args),
      { path: join(src, 'infra', `${a}.json-repo.ts`), content: jsonRepoSrc },
      {
        path: join(src, 'infra', `${a}.json-repo.test.ts`),
        content: testSrc,
      },
    ],
    edits: [
      {
        path: modulePath,
        marker: '// gen:defs:imports',
        line: `import type { ${P}Repo } from './${a}/${a}.repo';`,
      },
      {
        path: modulePath,
        marker: '// gen:deps',
        line: `  readonly ${toCamel(a)}Repo: ${P}Repo;`,
      },
      {
        path: indexPath,
        marker: '// gen:exports',
        line: `export type { ${P}Repo } from './${a}/${a}.repo';`,
      },
      {
        path: indexPath,
        marker: '// gen:exports',
        line: `export { ${P}JsonRepo } from './infra/${a}.json-repo';`,
      },
      ...new AppWiring(args).aggregateEdits(a),
    ],
  };
}
