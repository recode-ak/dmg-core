import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ModuleDef } from '../domain/contracts/module-def';
import { DefIndex } from '../graph/def-index';
import { AlphaModuleDef, BetaModuleDef } from './arch.fixture';
import { FileChecker, type ModuleLayout } from './file-checker';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'arch-files-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const layout = (m: string): ModuleLayout => ({
  domain: join(root, 'domain', m),
  backend: join(root, 'app', m),
});

function write(path: string, text = 'export {};\n'): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Раскладка, при которой проверки по файлам проходят. */
function cleanTree(): void {
  for (const side of ['domain', 'app']) {
    write(`${side}/alpha/alpha.module.ts`);
    write(`${side}/alpha/note/er/add-note.er.ts`);
    write(`${side}/alpha/note/job/purge-notes.job.ts`);
    write(`${side}/beta/beta.module.ts`);
    write(`${side}/beta/item/uc/create-item.uc.ts`);
    write(`${side}/beta/item/uc/get-item.uc.ts`);
  }
}

const report = (): string[] =>
  new FileChecker(DefIndex.from([AlphaModuleDef]), layout)
    .check()
    .map((v) => v.format());

describe('FileChecker.todos — тексты Policy (вне графа Def)', () => {
  const todos = (): string[] =>
    new FileChecker(DefIndex.from([AlphaModuleDef]), layout)
      .todos()
      .map((v) => v.format());

  it('label/description Policy и label/denyMessage правил с TODO', () => {
    write(
      'domain/alpha/note/note.policy.ts',
      [
        'export const NotePolicy = PolicyDef.define({',
        "  name: 'note',",
        "  label: 'TODO: права на агрегат',",
        "  description: 'todo кто может',",
        '  rules: {',
        '    canView: Rule.of({',
        "      name: 'canView',",
        "      label: 'Кто смотрит',",
        "      denyMessage: 'Todo: почему отказано',",
        '    }),',
        '  },',
        '});',
      ].join('\n'),
    );
    expect(todos()).toEqual([
      'MAN-01: политика alpha/note/note.policy.ts:3: label не заполнен — «TODO: права на агрегат»',
      'MAN-01: политика alpha/note/note.policy.ts:4: description не заполнен — «todo кто может»',
      'MAN-01: политика alpha/note/note.policy.ts:9: denyMessage не заполнен — «Todo: почему отказано»',
    ]);
  });

  it('заполненная Policy, TODO не словом и тесты — без предупреждений', () => {
    write(
      'domain/alpha/note/note.policy.ts',
      "  label: 'Права (TODO позже)',\n  description: 'Todoist',\n",
    );
    write('domain/alpha/note/note.policy.test.ts', "  label: 'TODO',\n");
    expect(todos()).toEqual([]);
  });
});

describe('FileChecker', () => {
  // Импорты между модулями — не дело `FileChecker`: их проверяет `LayerChecker`.
  it('чистая раскладка — без нарушений', () => {
    cleanTree();
    write('domain/alpha/note/er/add-note.er.test.ts');
    expect(report()).toEqual([]);
  });

  describe('CODE-01 — имена файлов', () => {
    const misplaced = 'export const CloseUcDef = UseCaseDef.define({});\n';

    it('обе стороны модуля; вход фикстур `testing.ts` — нет', () => {
      cleanTree();
      write('domain/alpha/testing.ts', misplaced);
      write('domain/alpha/close.ts', misplaced);
      write('app/beta/close.ts', misplaced);
      expect(report()).toEqual([
        `CODE-01: ${join(root, 'domain/alpha/close.ts')}:1: CloseUcDef — это UseCaseDef, ожидается суффикс «.uc.ts»`,
        `CODE-01: ${join(root, 'app/beta/close.ts')}:1: CloseUcDef — это UseCaseDef, ожидается суффикс «.uc.ts»`,
      ]);
    });

    it('внешний модуль, описанный в contract.ts, не проверяется', () => {
      write('domain/gamma/contract.ts', misplaced);
      const Gamma = ModuleDef.define({
        name: 'gamma',
        label: 'Внешний',
        description: 'Описан одним файлом.',
        external: true,
        dependsOn: [],
        aggregates: [],
        useCases: [],
        reactions: [],
        jobs: [],
      });
      const found = new FileChecker(DefIndex.from([Gamma]), layout).check();
      expect(found).toEqual([]);
    });
  });

  describe('MAN-10 — пары путей', () => {
    it('реализация без контракта и контракт без реализации', () => {
      cleanTree();
      rmSync(join(root, 'app/beta/item/uc/create-item.uc.ts'));
      write('app/alpha/note/uc/extra.uc.ts');
      expect(report()).toEqual([
        'MAN-10: alpha/note/uc/extra.uc.ts есть в прикладном слое, нет в домене',
        'MAN-10: beta/item/uc/create-item.uc.ts есть в домене, нет в прикладном слое',
      ]);
    });

    it('ER не в папке основного агрегата', () => {
      cleanTree();
      for (const side of ['domain', 'app']) {
        rmSync(join(root, `${side}/alpha/note/er/add-note.er.ts`));
        write(`${side}/alpha/other/er/add-note.er.ts`);
      }
      expect(report()).toEqual([
        'MAN-10: ER alpha.addNote: ожидается файл note/er/add-note.er.ts',
        'MAN-06: alpha/other/er/add-note.er.ts — нет такой операции в модуле (Def вне модуля)',
      ]);
    });
  });

  describe('ARC-06 — пакеты реализаций', () => {
    it('у модуля нет пакета реализации', () => {
      cleanTree();
      rmSync(join(root, 'app/beta'), { recursive: true });
      expect(report()).toEqual([
        `ARC-06: модуль beta: нет ${join(root, 'app/beta/beta.module.ts')}`,
        'MAN-10: beta/item/uc/create-item.uc.ts есть в домене, нет в прикладном слое',
        'MAN-10: beta/item/uc/get-item.uc.ts есть в домене, нет в прикладном слое',
      ]);
    });

    it('внешний модуль: только контракт в домене, пакета реализации нет (D-37, D-42)', () => {
      cleanTree();
      rmSync(join(root, 'app/beta'), { recursive: true });
      const beta = ModuleDef.define({ ...BetaModuleDef, external: true });
      const alpha = ModuleDef.define({ ...AlphaModuleDef, dependsOn: [beta] });
      expect(
        new FileChecker(DefIndex.from([alpha]), layout)
          .check()
          .map((v) => v.format()),
      ).toEqual([]);
    });
  });

  describe('внешний модуль с договором из пакета', () => {
    const external = (): string[] => {
      const beta = ModuleDef.define({ ...BetaModuleDef, external: true });
      const alpha = ModuleDef.define({ ...AlphaModuleDef, dependsOn: [beta] });
      return new FileChecker(DefIndex.from([alpha]), layout)
        .check()
        .map((v) => v.format());
    };
    const without = (): void => {
      cleanTree();
      for (const side of ['domain', 'app']) {
        rmSync(join(root, side, 'beta'), { recursive: true });
      }
    };

    it('каталога модуля нет', () => {
      without();
      expect(external()).toEqual([]);
    });

    it('в каталоге один contract.ts', () => {
      without();
      write('domain/beta/contract.ts');
      expect(external()).toEqual([]);
    });

    it('свой модуль без каталога — не «из пакета»: ARC-06', () => {
      without();
      expect(
        new FileChecker(DefIndex.from([AlphaModuleDef]), layout)
          .check()
          .map((v) => v.format())
          .filter((line) => line.startsWith('ARC-06')),
      ).toEqual([
        `ARC-06: модуль beta: нет ${join(root, 'domain/beta/beta.module.ts')}`,
        `ARC-06: модуль beta: нет ${join(root, 'app/beta/beta.module.ts')}`,
      ]);
    });

    it('паспорт без файлов операций — не «из пакета»: MAN-10', () => {
      without();
      write('domain/beta/beta.module.ts');
      expect(external().map((line) => line.split(':')[0])).toEqual([
        'MAN-10',
        'MAN-10',
      ]);
    });

    it('операции без паспорта — ARC-06', () => {
      without();
      write('domain/beta/item/uc/create-item.uc.ts');
      write('domain/beta/item/uc/get-item.uc.ts');
      expect(external()).toEqual([
        `ARC-06: модуль beta: нет ${join(root, 'domain/beta/beta.module.ts')}`,
      ]);
    });
  });

  describe('модуль из пакета (suppliedBy)', () => {
    const supplied = (): string[] => {
      const beta = ModuleDef.define({
        ...BetaModuleDef,
        suppliedBy: 'dmg-core',
      });
      const alpha = ModuleDef.define({ ...AlphaModuleDef, dependsOn: [beta] });
      return new FileChecker(DefIndex.from([alpha]), layout)
        .check()
        .map((v) => v.format());
    };
    const without = (): void => {
      cleanTree();
      for (const side of ['domain', 'app']) {
        rmSync(join(root, side, 'beta'), { recursive: true });
      }
    };
    const refusal = (path: string): string =>
      `ARC-06: модуль beta: поставляет пакет dmg-core, а в проекте есть ${join(root, path)}`;

    it('файлов модуля в проекте нет — чисто', () => {
      without();
      expect(supplied()).toEqual([]);
    });

    it('паспорт в домене — ARC-06 на файл', () => {
      without();
      write('domain/beta/beta.module.ts');
      expect(supplied()).toEqual([refusal('domain/beta/beta.module.ts')]);
    });

    it('имена его файлов не проверяются: они лишние целиком', () => {
      without();
      write(
        'domain/beta/beta.module.ts',
        'export const OtherModuleDef = ModuleDef.define({});\n',
      );
      expect(supplied()).toEqual([refusal('domain/beta/beta.module.ts')]);
    });

    it('операция только в реализации — ARC-06 на файл', () => {
      without();
      write('app/beta/item/uc/get-item.uc.ts');
      expect(supplied()).toEqual([refusal('app/beta/item/uc/get-item.uc.ts')]);
    });

    it('паспорт и операции обеих сторон — по отказу на файл', () => {
      cleanTree();
      expect(supplied()).toEqual(
        ['domain', 'app'].flatMap((side) =>
          [
            'beta.module.ts',
            'item/uc/create-item.uc.ts',
            'item/uc/get-item.uc.ts',
          ].map((file) => refusal(`${side}/beta/${file}`)),
        ),
      );
    });

    it('домен и реализация в одном каталоге — файл назван один раз', () => {
      write('beta/beta.module.ts');
      const beta = ModuleDef.define({
        ...BetaModuleDef,
        suppliedBy: 'dmg-core',
      });
      const one = (m: string): ModuleLayout => ({
        domain: join(root, m),
        backend: join(root, m),
      });
      expect(
        new FileChecker(DefIndex.from([beta]), one)
          .check()
          .map((v) => v.format()),
      ).toEqual([refusal('beta/beta.module.ts')]);
    });

    it('вместе с external файлы — как у внешнего: отказ даёт DefChecker', () => {
      cleanTree();
      rmSync(join(root, 'app/beta'), { recursive: true });
      const beta = ModuleDef.define({
        ...BetaModuleDef,
        external: true,
        suppliedBy: 'dmg-core',
      });
      const alpha = ModuleDef.define({ ...AlphaModuleDef, dependsOn: [beta] });
      expect(new FileChecker(DefIndex.from([alpha]), layout).check()).toEqual(
        [],
      );
    });

    it('contract.ts и infra/ продукта — чисто', () => {
      without();
      write('domain/beta/contract.ts');
      write('app/beta/infra/item.json-repo.ts');
      expect(supplied()).toEqual([]);
    });
  });
});
