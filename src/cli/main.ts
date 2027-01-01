#!/usr/bin/env bun
/**
 * CLI пакета: каркас проекта, генератор модулей, чтение лога операций, документ графа
 * приложения и его страница, проверка дерева документации, записи реестров по ID, дерево
 * состояния из графа, запросы к графу, проверка манифеста сервера, вызов UC по имени, каркас контура
 * продукта и проверка его готовности, мутации изменённых строк, шина событий
 * процессом. Команды — `USAGE` ниже.
 */
import { join } from 'node:path';
import { CallCommand } from './call-command';
import { DmgCoreCli } from './dmg-core-cli';
import { DocsCommand } from './docs-command';
import type { DocsResult } from './docs-command.types';
import { FeedCommand } from './feed-command';
import { GraphCommand } from './graph-command';
import { MapCommand } from './map-command';
import { MutateCommand } from './mutate-command';
import { OplogCommand } from './oplog-command';
import { PackageSource } from './package-source';
import { QueryCommand } from './query-command';
import { ReleaseTreeCommand } from './release-tree-command';
import { WebCommand } from './web-command';

const USAGE = [
  'Использование: dmg-core init | gen <вид> <модуль>[.<агрегат>] [<имя>] [--write] [--dry-run] [--adopt]',
  '               dmg-core init --profile single|monorepo [--name <имя>] [--provider <пакет>]… [--dry-run]',
  '               dmg-core oplog <dir> [--request <id>] [--aggregate <uuid>] [--subject <id>] [--actor <id>] [--module <m>] [--op <o>] [--failed] [--since <d>] [--until <d>] [--json]',
  '               dmg-core graph [<файл>] [--out <путь>]',
  '               dmg-core web [<файл>] [--from <graph.json>] [--out <путь>]',
  '               dmg-core map <манифест> --check [--snapshot <файл>]',
  '               dmg-core map <манифест> --graphs <каталог> --out <каталог> [--snapshot <файл>] [--open] [--no-pages]',
  '               dmg-core show <id> [<файл>] [--json]',
  '               dmg-core who-calls <id> [<файл>] [--json]',
  '               dmg-core impact <id> [<файл>] [--json]',
  '               dmg-core docs --check',
  '               dmg-core docs gen [<файл>] [--check]',
  '               dmg-core docs show [--titles] <ID…>',
  '               dmg-core launch [--check [project|product] | --write [<пункт>…] | --done <часть> | --reopen <часть>]',
  "               APP_DATA_DIR=<каталог> dmg-core call <модуль>.<uc> [--input '<json>'] [--user <uuid>] [--live]",
  '               dmg-core feed --data <каталог> --port <порт> [--apps <адрес>]',
  '               dmg-core mutate [--base <ref>] [--all] [--report <файл>] [--strict] [--tests <тест>]… [<файл>…]',
  '               dmg-core release-tree [<rev>] [--branch <имя>] [--verify <ref>]   (для авторов пакетов: коммит выпуска, D-132)',
].join('\n');

const [command, ...flags] = process.argv.slice(2);

// sync снят (D-129): подсказка до загрузки пакета и чтения конфига.
if (command === 'sync') {
  console.error(
    'dmg-core sync снят (D-129): убери его из check проекта; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md',
  );
  process.exit(2);
}

// oplog — до загрузки пакета: читает только каталог лога.
if (command === 'oplog') {
  const done = await new OplogCommand().run(flags);
  const print = done.ok ? console.log : console.error;
  for (const message of done.messages) print(message);
  if (done.usage) console.error(USAGE);
  process.exit(done.ok ? 0 : 2);
}

// feed — тоже без пакета проекта: отвечает, когда шину остановили или она не
// поднялась; отказ — код 1.
if (command === 'feed') {
  const done = await new FeedCommand(process.cwd()).run(flags);
  for (const message of done.messages) console.error(message);
  process.exit(done.ok ? 0 : 1);
}

// graph, web, map, docs, запросы, call и launch — тоже без пакета проекта: map читает
// только названные манифест, снимок и графы, graph и web —
// файл приложения и `package.json` корня, docs — дерево документации от входов
// и реестры проекта, ядра (корень пакета самого CLI) и поставщиков, docs gen и
// запросы — файл приложения (аргумент или `graph.app`) и `.dmg/config.json`,
// call — фабрику `call.app` и `APP_DATA_DIR` (окружение передаётся данными,
// ARC-09), launch (метод `DmgCoreCli`, как у входа `dmg-core/cli`) — листы
// проекта, `.dmg/config.json` и `package.json` корня, листы поставщиков
// (экспорт `launch` их входов: вход импортируется, как у `gen`), с `--check` —
// ещё дерево документов, как docs. Ошибка ввода — код 2
// и справка, отказ по состоянию проекта или `Err` — код 1; `out` — в stdout
// при любом итоге.
const query = QueryCommand.NAMES.find((name) => name === command);
const project =
  command === 'graph'
    ? new GraphCommand(process.cwd())
    : command === 'web'
      ? new WebCommand(process.cwd())
      : command === 'map'
        ? new MapCommand(process.cwd())
        : command === 'docs'
          ? new DocsCommand(process.cwd(), join(import.meta.dir, '../..'))
          : command === 'call'
            ? new CallCommand(process.cwd(), process.env)
            : command === 'release-tree'
              ? new ReleaseTreeCommand(process.cwd())
              : command === 'mutate'
                ? new MutateCommand(process.cwd(), await packageVersion())
                : command === 'launch'
                  ? { run: launch }
                  : query !== undefined
                    ? new QueryCommand(process.cwd(), query)
                    : undefined;
if (project) {
  const done: DocsResult = await project.run(flags);
  for (const line of done.out ?? []) console.log(line);
  const print = done.ok ? console.log : console.error;
  for (const message of done.messages) print(message);
  if (done.usage) console.error(USAGE);
  const code = done.ok ? 0 : done.usage ? 2 : 1;
  // call: реакции, запущенные UC, дорабатывают — выход, когда цикл событий
  // опустеет (как раннер каркаса); `process.exit` оборвал бы их запись.
  if (command === 'call') process.exitCode = code;
  else process.exit(code);
} else {
  await packageCommands();
}

/** Версия пакета самого CLI — в строку отчёта мутаций */
async function packageVersion(): Promise<string> {
  const pkg = await Bun.file(
    join(import.meta.dir, '../../package.json'),
  ).json();
  return String(pkg.version);
}

/** Команды пакета как API — те же, что у входа `dmg-core/cli` */
async function packageCli(): Promise<DmgCoreCli> {
  return new DmgCoreCli(
    await PackageSource.load(join(import.meta.dir, '../..')),
  );
}

/** launch — метод `DmgCoreCli`; вывод и коды — как у команд проекта выше */
async function launch(argv: readonly string[]): Promise<DocsResult> {
  return (await packageCli()).launch(process.cwd(), argv);
}

/** gen, init и справка — с пакетом и поставщиками */
async function packageCommands(): Promise<never> {
  const cli = await packageCli();
  const root = process.cwd();

  // gen и init: план и список файлов — в stdout, ошибка ввода или коллизия —
  // в stderr, код 1. Пути gen — от корня проекта («.»).
  const planned =
    command === 'gen'
      ? await cli.gen('.', flags)
      : command === 'init'
        ? await cli.init(root, flags)
        : undefined;
  if (planned) {
    const print = planned.ok ? console.log : console.error;
    for (const message of planned.messages) print(message);
    process.exit(planned.ok ? 0 : 1);
  }

  console.error(USAGE);
  process.exit(2);
}
