/**
 * `bun run docs:impact <пути>` — документы, чьи `covers:` совпали с путями
 * (D-59): какой документ обновить в срезе. Пути — от корня пакета или с
 * префиксом `…/dmg-core/`.
 *
 * `bun run docs:impact --check <файл сдачи> --base <ref>` — сдача фазы с кодом
 * называет каждый такой документ по путям фазы (`git diff --name-only
 * --no-renames <ref>` и новые файлы вне git) строкой с путём от корня пакета
 * и «обновлён» или «не затронут»; путь CLI, каркаса или поставки (`e2eMissing`)
 * — ещё строку `bun run e2e` с итогом (DISC-83, D-160);
 * пропуск — список и код 1, неверный вызов — код 2 (В2, D-152).
 *
 * Команды `git grep …` последней «Сдачи» сверка повторяет без оболочки и
 * требует каждое найденное место `путь:строка`, кроме `work/` и файла сдачи
 * (D-161, разбор и белый список — `handover-grep.ts`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  checkArgs,
  e2eMissing,
  handoverSections,
  impactOf,
  lastHandover,
  phasePaths,
  readCovers,
  unnamedImpact,
} from './covers-check';
import { gitIn, grepHandover } from './handover-grep';

const ROOT = join(import.meta.dir, '..');
const USAGE =
  'использование: bun run docs:impact --check <файл сдачи> --base <ref> (пути — от корня пакета; команды git grep последней «Сдачи» повторяются)';

/** Отказ вызова: сообщение и код 2 */
function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

/** git в корне пакета */
const git = gitIn(ROOT);

function check(args: readonly string[]): void {
  const call = checkArgs(args);
  if (!call) refuse(USAGE);
  const { file, base } = call;
  if (!existsSync(file)) refuse(`нет файла ${file} (путь — от корня пакета)`);
  const text = readFileSync(file, 'utf8');
  if (handoverSections(text) === undefined) {
    refuse(
      `в ${file} нет раздела «Сдача»: перечень docs:impact — в сдаче фазы`,
    );
  }
  const phase = phasePaths(base, git);
  if ('error' in phase) refuse(phase.error);
  const { docs } = readCovers(ROOT);
  const impacted = impactOf(docs, phase.paths);
  const missing = unnamedImpact(impacted, text);
  for (const path of missing) {
    console.error(
      `error: ${path} — не назван в сдаче: строка с путём от корня пакета (как здесь; ссылкой — тоже) и «обновлён» или «не затронут, потому что…»`,
    );
  }
  const e2e = e2eMissing(phase.paths, text);
  if (e2e !== undefined) {
    console.error(
      `error: фаза правит ${e2e} — в сдаче нет строки «bun run e2e» с итогом (зелёный, красный, код <n>, «не запущено: <причина>»); порядок: коммит фазы → bun run e2e → строка в сдаче`,
    );
  }
  const grep = grepHandover({
    section: lastHandover(text) ?? '',
    root: ROOT,
    file: resolve(file),
    git,
  });
  for (const error of grep.errors) console.error(`error: ${error}`);
  if (missing.length > 0 || e2e !== undefined || grep.errors.length > 0) {
    process.exit(1);
  }
  console.log(
    `docs:impact: названы все — ${impacted.length}; команд git grep: ${grep.commands}, мест: ${grep.places}`,
  );
}

const args = process.argv.slice(2);
if (args.includes('--check')) check(args);
else {
  const { docs } = readCovers(ROOT);
  for (const path of impactOf(docs, args)) console.log(path);
}
