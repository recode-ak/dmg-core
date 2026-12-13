/**
 * Проверка проекта-потребителя после установки tarball и `dmg-core init`
 * (`scripts/consumer-e2e.sh`): обязательные файлы и GritQL-плагины на месте,
 * в корне нет лишних скрытых каталогов, документы поставки проходят её же
 * `docs --check`. С `--scaffold` (после `init --profile`) ещё `AGENTS.md`
 * каркаса: ссылка на вход пакета и живые пути в нём.
 * Запуск: `bun scripts/consumer-check.ts <корень потребителя> [--scaffold]`.
 * @see scripts/consumer-check.test.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DocFile } from './docs-check';

const PKG = 'node_modules/dmg-core';

/** Файлы, без которых потребитель не начнёт работу */
export const REQUIRED = [
  '.dmg/config.json',
  `${PKG}/llms.txt`,
  `${PKG}/README.md`,
  `${PKG}/docs/index.md`,
  `${PKG}/docs/reference/rules.md`,
  `${PKG}/docs/product/manager.md`,
  `${PKG}/docs/product/index.md`,
  `${PKG}/docs/guides/index.md`,
  `${PKG}/docs/roadmap/debt.md`,
];

/** Скрытые каталоги корня потребителя, которым там быть: конфиг пакета */
const HIDDEN_ALLOWED = ['.dmg'];

/** GritQL-плагины пакета (lint-правила) — в установленном пакете */
export const PLUGINS = readdirSync(join(import.meta.dir, '../biome-plugins'))
  .filter((name) => name.endsWith('.grit'))
  .sort()
  .map((name) => `${PKG}/biome-plugins/${name}`);

/** Упоминание пути пакета: до пробела, кавычки, скобки или обратной кавычки */
const PACKAGE_PATH = /node_modules\/dmg-core\/[^\s`'")\]]*/g;

/** Пути `node_modules/dmg-core/…` в файлах ведут в существующие файлы */
export function checkPackagePaths(
  files: readonly DocFile[],
  exists: (path: string) => boolean,
): string[] {
  const violations: string[] = [];
  for (const file of files) {
    for (const [match] of file.text.matchAll(PACKAGE_PATH)) {
      if (/[<*]/.test(match)) continue;
      const path = match.replace(/[.,:;]+$/, '').replace(/\/$/, '');
      if (!exists(path)) violations.push(`${file.path}: нет ${path}`);
    }
  }
  return violations;
}

/** Нарушение CLI: `<ПРАВИЛО>: <путь от корня пакета>…` */
const RULE_LINE = /^([A-Z]+-\d+): /;

/**
 * Дерево документации установленного пакета — его же командой `docs --check`
 * в корне пакета (`cli` — по умолчанию CLI поставки): ловит файлы, не
 * попавшие в `files`. Строки нарушений — с путём от корня потребителя; отказ
 * без строк нарушений — строкой с кодом или сигналом. Нет каталога пакета —
 * пусто: его отсутствие ловит `REQUIRED`.
 */
export function checkPackageDocs(
  root: string,
  cli = join(root, PKG, 'src/cli/main.ts'),
): string[] {
  const cwd = join(root, PKG);
  if (!existsSync(cwd)) return [];
  // Допущение: `.dmg/` не в поставке — проверка идёт по умолчаниям секции
  // `docs`. Появится секция в репо (`exempt`, `limits`) — здесь всплывут
  // нарушения, которых нет в `check` репо.
  const run = Bun.spawnSync([process.execPath, cli, 'docs', '--check'], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (run.exitCode === 0) return [];
  if (run.exitCode === null) {
    return [`${PKG}: docs --check — сигнал ${run.signalCode}`];
  }
  const lines = run.stderr.toString().split('\n').filter(Boolean);
  const violations = lines
    .filter((line) => RULE_LINE.test(line))
    .map((line) => line.replace(RULE_LINE, `$1: ${PKG}/`));
  return violations.length > 0
    ? violations
    : [`${PKG}: docs --check — код ${run.exitCode}: ${lines.join(' ')}`];
}

/** Скрытые каталоги корня, кроме разрешённых: пакет и `init` не создают чужих */
export function checkHidden(
  root: string,
  allowed: readonly string[] = HIDDEN_ALLOWED,
): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name.startsWith('.') &&
        !allowed.includes(entry.name),
    )
    .map((entry) => `лишний скрытый каталог в корне: ${entry.name}`)
    .sort();
}

/** Каркас `init --profile`: `AGENTS.md` на месте, ведёт на лист входа пакета, пути живые */
export function checkScaffold(root: string): string[] {
  const file = join(root, 'AGENTS.md');
  if (!existsSync(file)) return ['нет AGENTS.md'];
  const text = readFileSync(file, 'utf8');
  const violations: string[] = [];
  if (!text.includes(`${PKG}/docs/product/entry.md`)) {
    violations.push(`AGENTS.md: нет ссылки на ${PKG}/docs/product/entry.md`);
  }
  violations.push(
    ...checkPackagePaths([{ path: 'AGENTS.md', text }], (path) =>
      existsSync(join(root, path)),
    ),
  );
  return violations;
}

if (import.meta.main) {
  const [root, ...flags] = process.argv.slice(2);
  if (!root) {
    console.error(
      'Использование: bun scripts/consumer-check.ts <корень> [--scaffold]',
    );
    process.exit(2);
  }
  const violations = [...REQUIRED, ...PLUGINS]
    .filter((path) => !existsSync(join(root, path)))
    .map((path) => `нет ${path}`);
  violations.push(...checkHidden(root));
  if (flags.includes('--scaffold')) violations.push(...checkScaffold(root));
  violations.push(...checkPackageDocs(root));
  for (const line of violations) console.error(line);
  console.log(
    violations.length === 0
      ? 'consumer-check: документация и ссылки на месте'
      : `consumer-check: нарушений — ${violations.length}`,
  );
  process.exit(violations.length === 0 ? 0 : 1);
}
