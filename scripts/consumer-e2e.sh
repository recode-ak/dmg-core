#!/usr/bin/env bash
# Сквозная проверка пакета глазами потребителя — будущий CI репозитория
# dmg-core. Запуск из корня пакета с установленными зависимостями:
#
#   bun run e2e
#
# 1. npm publish --dry-run без исправлений package.json; состав tarball.
# 1а. Поставка деревом выпуска: release-tree, установка по git, состав.
# 2. Установка tarball в пустой проект → импорт, ArchChecker и Monorepo.
# 2а. dmg-core feed из установленного пакета: партия, чтение, /health,
#    SIGTERM.
# 3. dmg-core init (и sync — подсказка, код 2); документация и ссылки на
#    месте, в корне только .dmg (consumer-check.ts); biome потребителя
#    загружает плагины пакета.
# 4. gen создаёт модуль, тесты заготовок зелёные на установленном пакете.
# 5. Профили single и monorepo: init --profile → gen module/aggregate/uc,
#    реакция второго модуля с gen er --calls
#    (модуль подключает сам gen) → без ручных правок раннер вызывает UC
#    создания (`call --user`) → bun run check проекта зелёный, в нём шаги
#    docs:check и docs:gen:check (состояние — `bun run docs:gen` после
#    установки и после среза gen); TODO
#    заготовок: arch:check — предупреждения (0), --strict — MAN-01 (1);
#    AGENTS.md каркаса — consumer-check --scaffold; путь к tarball в
#    зависимости (и overrides monorepo) — от корня проекта.
# 6. Проект со слоем: фикстура поставщика tarball'ом с ядром-peer →
#    init --provider, docs --check, launch, launch --check project,
#    чтобы поломка входа поставщика была видна до выпуска.
set -euo pipefail

PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "e2e: npm publish --dry-run"
PUBLISH="$(cd "$PKG" && npm publish --dry-run 2>&1)"
if grep -q 'errors corrected' <<<"$PUBLISH"; then
  grep 'warn publish' <<<"$PUBLISH" >&2
  echo "e2e: npm исправил бы package.json при публикации" >&2
  exit 1
fi
for field in license author; do
  if [ "$(jq -r ".$field // empty" "$PKG/package.json")" = "" ]; then
    echo "e2e: в package.json нет $field" >&2
    exit 1
  fi
done

echo "e2e: bun pm pack и состав tarball"
(cd "$PKG" && bun pm pack --destination "$WORK" >/dev/null)
TARBALL="$(ls "$WORK"/dmg-core-*.tgz)"
FILES="$(tar -tzf "$TARBALL")"
for need in LICENSE llms.txt README.md CHANGELOG.md docs/index.md docs/reference/rules.md \
  docs/product/manager.md docs/guides/index.md docs/roadmap/debt.md \
  biome-plugins/dom-14-no-clock.grit src/index.ts src/cli/main.ts \
  src/testing/example/screen/screen.graph.ts src/testing/example/index.ts; do
  if ! grep -qx "package/$need" <<<"$FILES"; then
    echo "e2e: в tarball нет $need" >&2
    exit 1
  fi
done
# Тесты в поставке — только учебного модуля (образец для гайдов).
EXTRA="$(grep -E '^package/(scripts|lint-fixtures|node_modules)|\.test\.ts$' <<<"$FILES" |
  grep -v '^package/src/testing/example/' || true)"
if [ -n "$EXTRA" ]; then
  echo "e2e: лишнее в tarball:" >&2
  echo "$EXTRA" >&2
  exit 1
fi

# Поставка по git (D-132): Bun ставит из git всё дерево тега, `files` не
# применяется — тег стоит на коммите выпуска с деревом `bun pm pack`.
# Источник — закоммиченный HEAD; ветки и теги репо пакета не трогаются.
echo "e2e: поставка деревом выпуска (установка по git)"
RELEASE="$(cd "$PKG" && bun src/cli/main.ts release-tree)"
(cd "$PKG" && bun src/cli/main.ts release-tree --verify "$RELEASE" >/dev/null)
git init -q --bare "$WORK/release.git"
git -C "$PKG" push -q "$WORK/release.git" "$RELEASE:refs/tags/v0.0.0-e2e"
mkdir "$WORK/from-git"
(
  cd "$WORK/from-git"
  echo '{ "name": "from-git", "private": true, "type": "module" }' >package.json
  bun add valibot @valibot/to-json-schema \
    "git+file://$WORK/release.git#v0.0.0-e2e" >/dev/null
  # Состав — ровно список tarball `bun pm pack` выше (его проверки — там):
  # tarball собран из рабочего дерева, коммит выпуска — из HEAD, поэтому
  # новый незакоммиченный файл виден здесь как расхождение. `.bun-tag` —
  # служебный файл Bun при установке из git, в дереве выпуска его нет.
  INSTALLED="$(cd node_modules/dmg-core && find . -type f ! -path ./.bun-tag | sed 's|^\./||' | sort)"
  PACKED="$(sed -n 's|^package/||p' <<<"$FILES" | grep -v '/$' | sort)"
  if [ "$INSTALLED" != "$PACKED" ]; then
    echo "e2e: состав node_modules/dmg-core из git ≠ bun pm pack (< git, > pack; незакоммиченное — закоммить):" >&2
    diff <(echo "$INSTALLED") <(echo "$PACKED") >&2 || true
    exit 1
  fi
  bunx dmg-core init >/dev/null
)

echo "e2e: установка tarball в пустой проект"
mkdir "$WORK/consumer"
cd "$WORK/consumer"
cat >package.json <<JSON
{ "name": "consumer", "private": true, "type": "module" }
JSON
bun add "$TARBALL" valibot @valibot/to-json-schema >/dev/null
cat >smoke.ts <<'TS'
import { AgentModuleDef } from 'dmg-core/agent';
import {
  createAgentModule,
  GraphTools,
  StateTools,
} from 'dmg-core/agent/app';
import { Trace } from 'dmg-core';
import { UnitOfWork } from 'dmg-core/app';
import { SqliteFeed, SqliteStore } from 'dmg-core/app/sqlite';
import { ArchChecker } from 'dmg-core/arch';
import { ExampleArch, Monorepo } from 'dmg-core/testing';
import { ExampleApp, TaskAr, TodoModuleDef } from 'dmg-core/testing/example';
import {
  AgentExampleApp,
  AgentExampleAppDef,
  ClaudeModel,
} from 'dmg-core/testing/example-agent';
import { AgentExampleArch } from 'dmg-core/testing/example/agent/agent-example.arch';
import { TaskSqliteRepo } from 'dmg-core/testing/example/backend/todo/infra/task.sqlite-repo';
import { ScreenArch } from 'dmg-core/testing/example/screen.arch';

const violations = [
  ...ArchChecker.of(ExampleArch).check(),
  ...ArchChecker.of(ScreenArch).check(),
  ...ArchChecker.of(AgentExampleArch).check(),
];
if (violations.length > 0) {
  console.error(violations);
  process.exit(1);
}
// Неиспользуемый импорт транспилятор выбросит — проверяем значение явно.
if (typeof ExampleApp !== 'function') {
  console.error('consumer: dmg-core/testing/example не отдаёт ExampleApp');
  process.exit(1);
}
if (typeof Monorepo !== 'function') {
  console.error('consumer: dmg-core/testing не отдаёт Monorepo');
  process.exit(1);
}
if (typeof createAgentModule !== 'function') {
  console.error('consumer: dmg-core/agent/app не отдаёт createAgentModule');
  process.exit(1);
}
if (typeof GraphTools !== 'function' || typeof StateTools !== 'function') {
  console.error('consumer: dmg-core/agent/app не отдаёт GraphTools и StateTools');
  process.exit(1);
}
if (typeof AgentExampleApp !== 'function') {
  console.error('consumer: dmg-core/testing/example-agent не отдаёт AgentExampleApp');
  process.exit(1);
}
if (typeof ClaudeModel !== 'function') {
  console.error('consumer: dmg-core/testing/example-agent не отдаёт ClaudeModel');
  process.exit(1);
}
if (!AgentExampleAppDef.modules.includes(AgentModuleDef)) {
  console.error('consumer: в примере агента не тот модуль agent, что в dmg-core/agent');
  process.exit(1);
}
const bus = new SqliteFeed({
  path: 'feed.db',
  clock: Date.now,
  logger: { debug() {}, info() {}, warn() {}, error() {} },
});
await bus.send('shop', {
  run: 'run-1',
  events: [
    {
      from: 'shop',
      to: 'all',
      envelope: {
        name: 'consumer.smoke.sent',
        payload: {},
        eventId: 'e-1',
        occurredAt: Date.now(),
        aggregateId: 'a-1',
        cause: { kind: 'request', requestId: 'r-1' },
        correlationId: 'c-1',
      },
    },
  ],
});
const page = await bus.from('shop').read('consumer', null);
if (page.kind !== 'page' || page.events.length !== 1) {
  console.error('consumer: шина dmg-core/app/sqlite не вернула записанное');
  process.exit(1);
}
const store = new SqliteStore({
  path: 'todo.db',
  modules: [TodoModuleDef],
  clock: Date.now,
});
const tasks = new TaskSqliteRepo(store);
const uuid = crypto.randomUUID();
const created = TaskAr.create(
  { uuid, ownerId: crypto.randomUUID(), title: 'Хлеб' },
  Date.now(),
);
if (!created.ok) process.exit(1);
const uow = new UnitOfWork({
  module: TodoModuleDef,
  outbox: { async put() {} },
  clock: Date.now,
  trace: Trace.fromEvent({ eventId: 'e-0', correlationId: 'c-0' }),
});
uow.register(created.value, tasks);
const committed = await uow.commit();
const found = await tasks.findById(uuid);
if (!committed.ok || !found || (await store.eventsOf(uuid)).length !== 1) {
  console.error('consumer: база dmg-core/app/sqlite не вернула задачу с событием');
  process.exit(1);
}
console.log('consumer: dmg-core импортируется, ArchChecker чист');
TS
bun run smoke.ts

echo "e2e: шина из установленного пакета (dmg-core feed)"
cat >bus.ts <<'TS'
import { HttpFeed } from 'dmg-core/app';

const fail = (why: string): never => {
  throw new Error(`consumer: шина — ${why}`);
};
const bus = Bun.spawn(
  ['node_modules/.bin/dmg-core', 'feed', '--data', 'bus', '--port', '0'],
  { stdout: 'pipe', stderr: 'inherit', timeout: 30_000, killSignal: 'SIGKILL' },
);
try {
  let log = '';
  let url: string | undefined;
  for await (const chunk of bus.stdout.values({ preventCancel: true })) {
    log += new TextDecoder().decode(chunk);
    url = /Шина слушает (http:\/\/127\.0\.0\.1:\d+) /.exec(log)?.[1];
    if (url) break;
  }
  if (!url) fail(`нет адреса в логе: ${log}`);
  const feed = new HttpFeed({ url: url as string });
  await feed.send('shop', {
    run: 'run-1',
    events: [
      {
        from: 'shop',
        to: 'all',
        envelope: {
          name: 'consumer.smoke.sent',
          payload: {},
          eventId: 'e-1',
          occurredAt: Date.now(),
          aggregateId: 'a-1',
          cause: { kind: 'request', requestId: 'r-1' },
          correlationId: 'c-1',
        },
      },
    ],
  });
  const page = await feed.from('shop').read('consumer', null);
  if (page.kind !== 'page' || page.events.length !== 1) {
    fail('не вернула записанное');
  }
  const health = await (await fetch(`${url}/health`)).json();
  if (health.ok !== true || health.publishers[0]?.name !== 'shop') {
    fail(`/health — ${JSON.stringify(health)}`);
  }
  bus.kill('SIGTERM');
  const code = await bus.exited;
  if (code !== 0) fail(`SIGTERM — код ${code}, ждали 0`);
} finally {
  bus.kill('SIGKILL');
}
TS
mkdir bus
bun run bus.ts

echo "e2e: init и документация в проекте-потребителе"
bunx dmg-core init
# sync снят (D-129): подсказка и код 2.
SYNC_CODE=0
bunx dmg-core sync >/dev/null 2>&1 || SYNC_CODE=$?
if [ "$SYNC_CODE" -ne 2 ]; then
  echo "e2e: dmg-core sync — код $SYNC_CODE, ждали 2" >&2
  exit 1
fi
bun "$PKG/scripts/consumer-check.ts" "$WORK/consumer"

echo "e2e: biome потребителя загружает плагины пакета"
bun add -d "@biomejs/biome@$(jq -r '.devDependencies["@biomejs/biome"]' "$PKG/package.json")" >/dev/null
mkdir -p lint
echo 'export const at = Date.now();' >lint/clock.ts
cat >biome.json <<'JSON'
{
  "files": { "includes": ["lint/**"] },
  "overrides": [
    {
      "includes": ["lint/**"],
      "plugins": ["./node_modules/dmg-core/biome-plugins/dom-14-no-clock.grit"]
    }
  ]
}
JSON
# biome с найденным нарушением выходит с кодом 1 — это ожидаемо.
LINT="$(bunx biome lint --reporter=json lint 2>/dev/null || true)"
if ! grep -q 'DOM-14:' <<<"$LINT"; then
  echo "e2e: плагин DOM-14 из node_modules/dmg-core не сработал" >&2
  exit 1
fi
rm -r lint biome.json

echo "e2e: gen на установленном пакете"
bunx dmg-core gen module todo --write >/dev/null
bunx dmg-core gen aggregate todo.task --write >/dev/null
bunx dmg-core gen uc todo.task create-task --write >/dev/null
bunx dmg-core gen uc todo.task complete-task --write >/dev/null
bun test src

# Проект по профилю с нуля: пакет из tarball, каркас, срез gen (подключает
# модуль к приложению), вызов UC раннером, полный check.
# Красный шаг: хвост лога и выход.
run_logged() {
  local log="$1" what="$2"
  shift 2
  if ! "$@" >"$log" 2>&1; then
    tail -40 "$log" >&2
    echo "e2e: $what" >&2
    exit 1
  fi
}

# Имя проекта со scope (`@acme/school`) проверяет вывод scope пакетов
# monorepo из имени — как в README.
profile_e2e() {
  local profile="$1" main="$2" name="$3" appdef="$4"
  local dir="$WORK/$profile"
  echo "e2e: профиль $profile ($name)"
  mkdir "$dir"
  cd "$dir"
  echo "{ \"name\": \"$name\" }" >package.json
  bun add "$TARBALL" >/dev/null
  bunx dmg-core init --profile "$profile" >/dev/null
  bun "$PKG/scripts/consumer-check.ts" "$dir" --scaffold
  # Путь к tarball — от корня проекта; в monorepo — и в overrides.
  local rel="../$(basename "$TARBALL")" fields='.dependencies["dmg-core"]'
  [ "$profile" = monorepo ] && fields="$fields .overrides[\"dmg-core\"]"
  for field in $fields; do
    if [ "$(jq -r "$field" package.json)" != "$rel" ]; then
      echo "e2e: $profile — $field не $rel: $(jq -c "$field" package.json)" >&2
      exit 1
    fi
  done
  # Линкер — явно: установка не зависит от умолчания Bun. В monorepo единица
  # видит только объявленные пакеты — на этом держатся ARC-14…16 (D-108).
  bun install --linker isolated >/dev/null
  if [ "$profile" = monorepo ] && [ ! -L runners/cli/node_modules/@acme/assembly ]; then
    echo "e2e: monorepo — установка не изолированная" >&2
    exit 1
  fi
  # Снимок состояния входит в гейт (DOC-11): собирается из графа после
  # установки — без него ссылка входа на состояние битая.
  run_logged "$WORK/$profile-init-docs-gen.log" \
    "$profile — bun run docs:gen красный сразу после init" bun run docs:gen
  run_logged "$WORK/$profile-init-check.log" \
    "$profile — bun run check красный сразу после init" bun run check
  gate_steps "$profile" "$WORK/$profile-init-check.log"
  bunx dmg-core gen module todo --write >/dev/null
  bunx dmg-core gen aggregate todo.task --write >/dev/null
  bunx dmg-core gen uc todo.task create-task --write >/dev/null
  bunx dmg-core gen uc todo.task complete-task --write >/dev/null
  # Реакция, зовущая UC чужого модуля (gen er --calls): в monorepo импорт
  # контракта в домене — относительный и при domainImport (линт домена).
  local domain
  domain="$(dirname "$appdef")"
  bunx dmg-core gen module notes --write >/dev/null
  bunx dmg-core gen aggregate notes.note --write >/dev/null
  bunx dmg-core gen uc notes.note create-note --write >/dev/null
  bunx dmg-core gen er notes.note note-task --calls todo.create-task \
    --write >/dev/null
  # Шаги автора вызываемого модуля по подсказке gen: Def — в контракт (D-45),
  # 'system' — в callers (D-43).
  perl -pi -e "s/callers: \['user'\],/callers: ['user', 'system'],/" \
    "$domain/todo/task/uc/create-task.uc.ts"
  echo "export { CreateTaskUcDef } from './task/uc/create-task.uc';" \
    >>"$domain/todo/contract.ts"
  bunx biome check --write "$domain/todo/contract.ts" >/dev/null
  # Как велит gen module (project.md): в monorepo пакет модуля появляется в
  # node_modules после установки — без неё arch:check даёт ARC-15 (D-108).
  bun install --linker isolated >/dev/null
  # Подключение модуля генератором — сразу в форме biome, без format.
  run_logged "$WORK/$profile-gen-lint.log" \
    "$profile — biome красный после gen (подключение модуля)" bunx biome check .
  # Модуль вписан в манифест приложения (AppDef), а не в arch-check.ts.
  if ! grep -q 'TodoModuleDef,' "$appdef"; then
    echo "e2e: $profile — в $appdef нет TodoModuleDef, после gen module" >&2
    exit 1
  fi
  if grep -q 'gen:modules' scripts/arch-check.ts; then
    echo "e2e: $profile — в scripts/arch-check.ts остался маркер gen:modules" >&2
    exit 1
  fi
  # Незаполненные TODO заготовок: без флага — предупреждения (код 0),
  # с --strict — нарушения MAN-01 (код 1).
  local arch code
  arch="$(bun run arch:check 2>&1)" || {
    echo "$arch" >&2
    echo "e2e: $profile — arch:check без --strict не 0 после gen" >&2
    exit 1
  }
  if ! grep -q '^MAN-01 (предупреждение): ' <<<"$arch"; then
    echo "$arch" >&2
    echo "e2e: $profile — arch:check не вывел предупреждения MAN-01" >&2
    exit 1
  fi
  code=0
  arch="$(bun run arch:check --strict 2>&1)" || code=$?
  if [ "$code" -ne 1 ] || ! grep -q '^MAN-01: ' <<<"$arch"; then
    echo "$arch" >&2
    echo "e2e: $profile — arch:check --strict: код $code, ждали 1 и MAN-01" >&2
    exit 1
  fi
  # Ручных правок нет: UC вызывается по имени, контракт (D-45) — граница
  # TS-импортов между модулями, транспорту он не нужен.
  local out
  out="$(APP_DATA_DIR=data bun "$main" call todo.createTask \
    --user 5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6)"
  if ! grep -qE '^\{"ok":true,"value":\{"taskId":"[0-9a-f-]{36}"\}\}$' <<<"$out"; then
    echo "e2e: $profile — раннер вернул $out" >&2
    exit 1
  fi
  if ! grep -q '"op":"createTask"' data/oplog/*.jsonl; then
    echo "e2e: $profile — нет записи createTask в oplog" >&2
    exit 1
  fi
  call_e2e "$profile" "$main"
  # Срез gen изменил граф: состояние пересобирается, как велит подсказка gen.
  run_logged "$WORK/$profile-docs-gen.log" \
    "$profile — bun run docs:gen красный после среза gen" bun run docs:gen
  run_logged "$WORK/$profile-check.log" "$profile — bun run check красный" \
    bun run check
  gate_steps "$profile" "$WORK/$profile-check.log"
  graph_e2e "$profile" "$name"
}

# Гейт каркаса включает проверку документов и снимок состояния: оба шага
# дошли до итоговой строки своей команды.
gate_steps() {
  local profile="$1" log="$2"
  if ! grep -q 'docs:check .*docs --check: нарушений нет' "$log" ||
    ! grep -q 'docs:gen:check .*docs gen --check: расхождений нет' "$log"; then
    tail -40 "$log" >&2
    echo "e2e: $profile — в bun run check нет зелёных шагов docs:check и docs:gen:check" >&2
    exit 1
  fi
}

# Команда пакета `dmg-core call` (R-19): фабрика поверх App каркаса —
# тип CallAppFactory из dmg-core/cli проверяет форму компилятором в check;
# вызов на копии — Result, на живом `data` — отказ, код 1.
call_e2e() {
  local profile="$1" main="$2" app code out
  app="${main/cli/assembly}"
  app="${app%main.ts}app"
  cat >scripts/call-app.ts <<TS
import type { CallAppFactory } from 'dmg-core/cli';
import { App } from '../$app';

const factory: CallAppFactory = (dataDir) =>
  new App({ mode: 'development', dataDir });

export default factory;
TS
  jq '.call = { app: "scripts/call-app.ts", live: ["data"] }' .dmg/config.json \
    >.dmg/config.tmp && mv .dmg/config.tmp .dmg/config.json
  bunx biome check --write scripts/call-app.ts .dmg/config.json >/dev/null 2>&1 || true
  out="$(APP_DATA_DIR=data-copy bunx dmg-core call todo.createTask \
    --user 5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6)"
  if ! grep -qE '^\{"ok":true,"value":\{"taskId":"[0-9a-f-]{36}"\}\}$' <<<"$out"; then
    echo "e2e: $profile — dmg-core call вернул $out" >&2
    exit 1
  fi
  code=0
  out="$(APP_DATA_DIR=data bunx dmg-core call todo.createTask 2>&1)" || code=$?
  if [ "$code" -ne 1 ] || ! grep -q '— живой (call.live)' <<<"$out"; then
    echo "e2e: $profile — dmg-core call на живом data: код $code, $out" >&2
    exit 1
  fi
  rm -rf data-copy
}

# Документ графа из каркаса: bun run graph детерминирован, узлы и рёбра
# с поставщиком, шапка dmg-core с видами, у UC — props.exposed (D-96).
graph_e2e() {
  local profile="$1" name="$2" first second
  run_logged "$WORK/$profile-graph.log" "$profile — bun run graph красный" \
    bun run graph
  first="$(sha256sum .dmg/graph.json)"
  run_logged "$WORK/$profile-graph2.log" \
    "$profile — второй bun run graph красный" bun run graph
  second="$(sha256sum .dmg/graph.json)"
  if [ "$first" != "$second" ]; then
    echo "e2e: $profile — .dmg/graph.json различается между прогонами" >&2
    exit 1
  fi
  if [ "$(jq -r '.nodes[0].kind' .dmg/graph.json)" != app ]; then
    echo "e2e: $profile — первый узел .dmg/graph.json не вида app: $(jq -c '.nodes[0]' .dmg/graph.json)" >&2
    exit 1
  fi
  if [ "$(jq '[.nodes[], .edges[]] | map(select(.provider == null)) | length' .dmg/graph.json)" != 0 ]; then
    echo "e2e: $profile — в .dmg/graph.json есть узлы или рёбра без provider" >&2
    exit 1
  fi
  if ! jq -e '[.providers[]? | select(.name == "dmg-core") | has("nodeKinds") and has("edgeKinds")] | any' .dmg/graph.json >/dev/null; then
    echo "e2e: $profile — в шапке .dmg/graph.json у поставщика dmg-core нет nodeKinds и edgeKinds" >&2
    exit 1
  fi
  if ! jq -e '[.nodes[] | select(.kind == "useCase")] | length > 0 and all(.props.exposed != null)' .dmg/graph.json >/dev/null; then
    echo "e2e: $profile — у узлов useCase нет props.exposed" >&2
    exit 1
  fi
  # Страница графа собирается из поставки, и линтер проекта не берёт ни её, ни документ.
  run_logged "$WORK/$profile-web.log" "$profile — dmg-core web красный" \
    bunx dmg-core web
  if ! grep -q 'id="graph"' .dmg/graph.html; then
    echo "e2e: $profile — в .dmg/graph.html нет данных графа" >&2
    exit 1
  fi
  run_logged "$WORK/$profile-web-lint.log" \
    "$profile — линтер берёт файлы графа из .dmg" bun run lint
}

# Проект со слоем из собранных пакетов: фикстура поставщика —
# пакетом-tarball, ядро — его peer; init --provider пишет листы слоя,
# документы зелёные, launch видит листы, --check просит только «Заполнить».
provider_e2e() {
  local src="$WORK/provider-src" dir="$WORK/provider" out code
  echo "e2e: проект со слоем (init --provider из собранных пакетов)"
  mkdir "$src" "$dir"
  sed "s|'../../gen/index'|'dmg-core/gen'|" \
    "$PKG/src/testing/example-provider/dmg-core.ts" >"$src/dmg-core.ts"
  if ! grep -q "from 'dmg-core/gen'" "$src/dmg-core.ts"; then
    echo "e2e: provider — импорт ядра в фикстуре поставщика не подменён" >&2
    exit 1
  fi
  jq --arg v "$(jq -r .version "$PKG/package.json")" \
    'del(.private) | .peerDependencies = { "dmg-core": $v }' \
    "$PKG/src/testing/example-provider/package.json" >"$src/package.json"
  (cd "$src" && bun pm pack --destination "$WORK" >/dev/null)
  cd "$dir"
  echo '{ "name": "bakery" }' >package.json
  bun add "$TARBALL" "$(ls "$WORK"/example-provider-*.tgz)" >/dev/null
  run_logged "$WORK/provider-init.log" "provider — init --provider красный" \
    bunx dmg-core init --profile single --provider example-provider
  for sheet in example-units example-unit-rules; do
    if ! grep -qx "Создан: docs/product/about/$sheet.md" "$WORK/provider-init.log"; then
      tail -20 "$WORK/provider-init.log" >&2
      echo "e2e: provider — init не создал лист поставщика $sheet" >&2
      exit 1
    fi
  done
  if [ "$(jq -c .providers .dmg/config.json)" != '["example-provider"]' ]; then
    echo "e2e: provider — providers в .dmg/config.json: $(jq -c .providers .dmg/config.json)" >&2
    exit 1
  fi
  bun install --linker isolated >/dev/null
  run_logged "$WORK/provider-docs-gen.log" "provider — docs gen красный" \
    bunx dmg-core docs gen
  run_logged "$WORK/provider-docs.log" "provider — docs --check красный" \
    bunx dmg-core docs --check
  run_logged "$WORK/provider-launch.log" "provider — launch красный" \
    bunx dmg-core launch
  if ! grep -q '  example-units — docs/product/about/example-units.md' "$WORK/provider-launch.log"; then
    tail -20 "$WORK/provider-launch.log" >&2
    echo "e2e: provider — launch не видит листа поставщика" >&2
    exit 1
  fi
  # Каркас без ответов — код 1; строки поставщика (часть project) просят
  # только «Заполнить» и стоят в проверке запуска проекта.
  code=0
  out="$(bunx dmg-core launch --check project 2>&1)" || code=$?
  for sheet in example-units example-unit-rules; do
    if [ "$code" -ne 1 ] ||
      ! grep -q "docs/product/about/$sheet.md — заполни по пометкам «Заполнить»" <<<"$out"; then
      echo "$out" | tail -20 >&2
      echo "e2e: provider — launch --check project: код $code, нет строки листа поставщика $sheet" >&2
      exit 1
    fi
  done
}

profile_e2e single src/runners/cli/main.ts acme src/platform/domain/acme.app.ts
profile_e2e monorepo runners/cli/src/main.ts @acme/school platform/domain/src/school.app.ts
provider_e2e
echo "e2e: ok"
