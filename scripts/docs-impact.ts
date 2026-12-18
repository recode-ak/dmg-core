/**
 * `bun run docs:impact <пути>` — документы, чьи `covers:` совпали с путями
 * (D-59): какой документ обновить в срезе. Пути — от корня пакета или с
 * префиксом `…/dmg-core/`.
 *
 * `bun run docs:impact --check <файл сдачи> --base <ref>` — сдача фазы с кодом
 * называет каждый такой документ по путям фазы (`git diff --name-only <ref>` и
 * новые файлы вне git) строкой с путём и «обновлён» или «не затронут»;
 * пропуск — список и код 1, неверный вызов — код 2 (В2, D-152).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'bun';
import {
  handoverSections,
  impactOf,
  readCovers,
  unnamedImpact,
} from './covers-check';

const ROOT = join(import.meta.dir, '..');
const USAGE =
  'использование: bun run docs:impact --check <файл сдачи> --base <ref>';

/** Отказ вызова: сообщение и код 2 */
function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

/** Пути фазы: изменённые против `base` (рабочее дерево с ними) и новые вне git */
function phasePaths(base: string): string[] {
  const git = (...args: string[]) => spawnSync(['git', ...args], { cwd: ROOT });
  const known = git('rev-parse', '--verify', '--quiet', `${base}^{commit}`);
  if (!known.success) refuse(`нет коммита ${base}: --base — коммит до фазы`);
  const diff = git('diff', '--name-only', base);
  if (!diff.success)
    refuse(`git diff ${base}: ${diff.stderr.toString().trim()}`);
  const fresh = git('ls-files', '--others', '--exclude-standard');
  return [
    ...diff.stdout.toString().split('\n'),
    ...fresh.stdout.toString().split('\n'),
  ]
    .map((path) => path.trim())
    .filter((path) => path !== '');
}

function check(args: readonly string[]): void {
  const at = args.indexOf('--base');
  const base = at === -1 ? undefined : args[at + 1];
  const file = args.find(
    (arg, i) => arg !== '--check' && arg !== '--base' && i !== at + 1,
  );
  if (!file || !base || base.startsWith('--')) refuse(USAGE);
  if (!existsSync(file)) refuse(`нет файла ${file}`);
  const text = readFileSync(file, 'utf8');
  if (handoverSections(text) === undefined) {
    refuse(
      `в ${file} нет раздела «Сдача»: перечень docs:impact — в сдаче фазы`,
    );
  }
  const { docs } = readCovers(ROOT);
  const impacted = impactOf(docs, phasePaths(base));
  const missing = unnamedImpact(impacted, text);
  for (const path of missing) {
    console.error(
      `error: ${path} — не назван в сдаче: строка с путём и «обновлён» или «не затронут, потому что…»`,
    );
  }
  if (missing.length > 0) process.exit(1);
  console.log(`docs:impact: названы все — ${impacted.length}`);
}

const args = process.argv.slice(2);
if (args.includes('--check')) check(args);
else {
  const { docs } = readCovers(ROOT);
  for (const path of impactOf(docs, args)) console.log(path);
}
