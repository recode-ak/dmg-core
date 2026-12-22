/** Проверка ввода до построения плана; ошибки — на русском. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PROCESSES_DIR } from '../domain/process/processes-dir';
import { type GenArgs, GenError } from './cli';
import { isKebab, kindNames, type NamedKind } from './naming';

/** Имя модуля, занятое общим реализаций `backend/app` (D-106). */
const RESERVED_MODULE = 'app';

function requireKebab(label: string, value: string | undefined) {
  if (value !== undefined && !isKebab(value)) {
    throw new GenError(
      `${label} «${value}» должно быть в kebab-case (a-z, 0-9, дефисы)`,
    );
  }
}

/** Все файлы под `dir` (рекурсивно), относительные пути. */
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: 'utf8' });
}

export function validate(args: GenArgs): void {
  requireKebab('Имя модуля', args.module);
  requireKebab('Имя агрегата', args.aggregate);
  requireKebab('Имя', args.name);
  for (const called of args.calls ?? []) {
    requireKebab('Модуль в --calls', called.module);
    requireKebab('UC в --calls', called.uc);
  }

  const moduleDir = args.layout.domainDir(args.module);
  const moduleExists = existsSync(join(moduleDir, `${args.module}.module.ts`));

  if (args.kind === 'module') {
    // `backend/app` — общее реализаций (D-106): модуль с этим именем лёг бы
    // в тот же каталог. Отказ и при adopt — каталог тот же.
    if (args.module === RESERVED_MODULE) {
      throw new GenError(
        `Имя модуля «${RESERVED_MODULE}» зарезервировано: backend/app — общее реализаций (D-106)`,
      );
    }
    if (args.module === PROCESSES_DIR) {
      throw new GenError(
        `Имя модуля «${PROCESSES_DIR}» зарезервировано: ${PROCESSES_DIR}/ слоя домена — файлы процессов (D-168)`,
      );
    }
    // Коллизия — паспорт, а не каталог: в каталоге могут лежать red-тесты
    // (TDD) или legacy-код (adopt); файлы плана сверяет `applyPlan`.
    if (moduleExists) {
      throw new GenError(
        `Модуль «${args.module}» уже существует: ${moduleDir}`,
      );
    }
    return;
  }

  if (!moduleExists) {
    throw new GenError(
      `Модуль «${args.module}» не найден: ${moduleDir} ` +
        `(сначала: gen module ${args.module})`,
    );
  }

  const { aggregate } = args;
  if (aggregate !== undefined) {
    const aggDir = join(moduleDir, aggregate);
    // Агрегат есть, если есть его state: каталог — ещё не агрегат (как у модуля).
    const aggExists = existsSync(join(aggDir, `${aggregate}.state.ts`));
    if (args.kind === 'aggregate') {
      if (aggExists) {
        throw new GenError(
          `Агрегат «${args.module}.${aggregate}» уже существует: ${aggDir}`,
        );
      }
      return;
    }
    if (!aggExists) {
      throw new GenError(
        `Агрегат «${args.module}.${aggregate}» не найден ` +
          `(сначала: gen aggregate ${args.module}.${aggregate})`,
      );
    }
  }

  for (const called of args.calls ?? []) {
    const contract = join(args.layout.domainDir(called.module), 'contract.ts');
    if (!existsSync(contract)) {
      throw new GenError(
        `Контракт модуля «${called.module}» не найден: ${contract} (вызов — по Def из контракта, D-45)`,
      );
    }
  }

  if (args.name !== undefined) {
    const { fileName } = kindNames(args.kind as NamedKind, args.name);
    const taken = listFiles(moduleDir).find(
      (file) => file === fileName || file.endsWith(`/${fileName}`),
    );
    if (taken) {
      throw new GenError(
        `Имя «${args.name}» уже занято в модуле «${args.module}»: ` +
          join(moduleDir, taken),
      );
    }
  }
}
