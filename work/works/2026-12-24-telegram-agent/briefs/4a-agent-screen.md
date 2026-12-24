# Фаза 4а. Вход `dmg-ui/agent`

**Порядок:** [2б](./2b-operation-tools.md) закоммичена → 4а → [4б](./4b-bot-example.md) (бот-пример и сквозной тест). Репо — `dmg-ui`, ветка работы; строки — на `8cc1ef0`.

## 1. Цель и режим

Продукт объявляет экран разговора одним вызовом `AgentUi.define` и получает UI-модуль, сторис, вход `/agent`, код экрана и представление беседы. Режим: новое, тест раньше кода.

**Вне фазы:** бот-пример (4б); тексты пределов и перерыва (ф5) — экран принимает эти исходы и показывает текст неудачи; страничный канал; промпт и модель (ф7).

## 2. Ядро из рабочей копии

`dmg-core/agent` есть только в ветке ядра. До правок **координатор** ставит в `node_modules` копию коммита (`package.json` и `bun.lock` не меняются):

```sh
cd /home/nur/dev/worktrees/dmg-ui/telegram-agent
CORE=/home/nur/dev/worktrees/dmg-core/telegram-agent; SHA=<коммит 2б>
rm -rf node_modules/dmg-core && mkdir node_modules/dmg-core
git -C $CORE archive $SHA package.json src docs llms.txt CHANGELOG.md biome-plugins | tar -x -C node_modules/dmg-core
echo $SHA > node_modules/dmg-core/.branch-commit
```

- **Проверить:** `cat node_modules/dmg-core/.branch-commit`. Версия не признак: и там и там `0.30.3`.
- **Вернуть:** `rm -rf node_modules/dmg-core && bun install --frozen-lockfile`. Проба: 0,15 с, содержимое совпало с выпуском.
- **Не ссылкой, как в плане:** со ссылкой `tsc` чист, но у ядра свой `node_modules` и второй valibot, а незакоммиченное чужой комнаты меняет тесты на ходу. У копии всё одно: одни типы, один `instanceof`.
- **Каталог сначала удалить:** файлы установки — жёсткие ссылки, запись поверх изменит и другие копии.
- `bun install` подмену снимает. Нет `dmg-core/agent` — сначала проверь `.branch-commit`.
- До выпуска ядра ветка на выпущенном ядре красная, `consumer-smoke.sh` не показателен — строкой в сдаче.

## 3. Отметка пакета у UI-модуля

Аналог `suppliedBy` ядра (`src/domain/contracts/module-def.ts`): файлов модуля в проекте нет.

| Где (`packages/core/src/`) | Что |
|---|---|
| `manifest/ui-module-def.types.ts:15,29` | `readonly suppliedBy?: string` в спеке и в нормализованной форме |
| `manifest/ui-module-def.ts:19` | поле `suppliedBy: string \| undefined`; в `normalize()` без отметки ключа нет |
| `graph/ui-props.ts:90`, `ui-props.types.ts:113` | `suppliedBy: v.optional(v.pipe(v.string(), v.nonEmpty()))` |
| `graph/ui-nodes.ts:96` | свойство узла; без отметки ключа нет |
| `graph/ui-code.ts:23,40` | второй аргумент — `ReadonlySet<string>` id модулей с отметкой; их узлам и потомкам `of` даёт `undefined` («не ищем»), а не `[]` («не нашли») |
| `graph/ui-coded-docs.ts:14`, `ui-docs.ts:22`, `ui-graph-provider.ts:40` | тип `… \| undefined`; множество собирает поставщик из `spec.set.modules` через `UiIds.module` |

Проба `docs gen`: без отметки три ложных промаха (модуль, экран, сторис), с ней — ни одного. `arch:check` файлов UI-модуля не требует и сейчас: правило не нужно. Слова «поставляет пакет» в шапке страницы ядро пишет только для вида `module`; у UI-модуля отметка видна в «Свойствах» — достаточно.

## 4. Контракт `dmg-ui/agent`

Каталог `packages/agent/src/`: `agent-ui.ts`, `agent-ui.types.ts`, `agent-ui.const.ts` (тексты), `agent.scode.ts`, `agent.view.ts` (`AgentView` — имя требует NM-01), `index.ts`.

```ts
type AgentPlaceSpec = { label: string; story: () => AnyStoryDef; address: () => Address };
type AgentPlacesOf<P> = [keyof P] extends [never]
  ? Readonly<Record<string, never>> : { readonly [K in keyof P]: AgentPlaceSpec };
type AgentTexts = { invitation: string; failed: string; changed: string };
type AgentUiSpec<M extends AnyAgentManifest> = {
  agent: M; places: AgentPlacesOf<M['places']>; texts?: Partial<AgentTexts> };

AgentUi.define(spec): AgentUi   // screen, story, module, entry, places, texts
agentCodes(ui): CodeLoaders     // CodeLoaders.of(ui.module, …), код экрана — динамическим import
agentChatViews(ui): ChatViews   // ChatViews.of(ui.module, …)
```

`story` и `address` — функции: меню продукта может вести к агенту, иначе цикл импорта. Адрес отдельно от сторис: старту нужны параметры (`TaskListScreenDef.at({ page: 0 })`).

**Модуль** `agent`, «Агент», `suppliedBy: 'dmg-ui'`. **Сторис** `askAgent`, «Спросить агента», `callers: ['user']`, `goal: 'чтобы узнать о своём деле своими словами'`, исход `finished` с `after: 'home'`, `leads` — сторис мест без повторов. **`entry`:** подпись «Спросить агента», `address: screen.at({ fresh: true })`, `text: true`.

**Экран** `agent`: `reads: [GetAnswerUcDef]`, `talk: { end: 'finish' }`, `primary: 'ask'`, `catches: [CoreErrors.VERSION_CONFLICT]`.

- `params` — `v.strictObject({ fresh?: boolean, outcome?: 'dayLimit'|'monthLimit'|'failed'|'paused'|'changed', until?: F.timestamp })`. Пустые — «последний ответ, а нет его — приглашение». `state` нет.
- `data` — `v.variant('say', …)`: `invitation`, `answer { answer }` (схема — из выхода `GetAnswerUcDef`, с метками), `dayLimit`, `monthLimit { until? }`, `failed`, `paused { until? }`, `changed`. Решает код экрана: представление `params` не видит (`ScreenViewOf`).
- `examples` — по одному на каждый `say`.

| Действие | Объявление | Код |
|---|---|---|
| `ask` «Спросить» | `uc: AskUcDef`, поле `text` «Вопрос» | `command`: `{ text, fresh: params.fresh === true }`; `done`: `answered` → `at({})`, иначе `at({ ...out })`; `caught`: `at({ outcome: 'changed' })`, `fresh: true` сохранить |
| `finish` «Выйти» | `uc: EndTalkUcDef`, `back: true` (своя кнопка вместо «Назад», UI-48) | `exits.finished` (`note: false`) → начало бота |
| `to<Ключ>`, подпись места | `to: () => [address().screen]` | `done`: `address()`; доступно, только если `data.say === 'answer'` и `place === ключ`, иначе `Availability.hidden()` |

**`load`** всегда читает `getAnswer`, и при `fresh`: отказ прав виден до вопроса. Дальше: `outcome` → он; `fresh` или нет ответа → `invitation`; иначе `answer`.

**Представление** — `ScreenPresenter.of`: текст по `say`, варианты — `kit.options` без действия `ask` (вопрос пишут текстом). `history: () => 'agent'` — постоянный ключ: без него нажатие «Выйти» или места стирает ответ из чата (проба); с ним ответ остаётся, а в снимок идёт хеш слова, не текст.

**Вопрос и ответ** живут только во входе `ask` и в `data`. В `params`, `state`, выход и ключ `history` их не класть: `params` и `state` пишутся в снимок беседы.

## 5. Тексты

Приглашение и неудача утверждены Нурболатом — дословно, кавычки „“:

- `invitation`: «Спроси своими словами — следующее сообщение прочитает агент. Например: „сколько шагов я прошёл за ноябрь“. Я вижу то же, что и ты в боте, и пока только отвечаю. Вопрос и данные для ответа уходят ИИ-сервису.»
- `failed`: «Сейчас ответить не получилось. Попробуй ещё раз чуть позже: этот вопрос в счёт не пошёл. Остальное в боте работает как обычно.»
- `changed` (новый): «Разговор изменился, пока готовился ответ. Спроси ещё раз.»

`dayLimit`, `monthLimit`, `paused` до ф5 — текст `failed`.

## 6. Неверное объявление → отказ

| Объявление | Отказ |
|---|---|
| места нет в `places`; лишнее место; место у манифеста без мест | ошибка типа (`@ts-expect-error` в тесте) |
| адрес места — не старт его сторис | `arch:check`: UI-03 и UI-24 |
| `AgentModuleDef` не в `AppDef` | UI-22, три строки: `getAnswer`, `ask`, `endTalk` |
| `ui.story` не в приложении | UI-05 на входе `agent` |
| `ui.module` не в наборе | бросок «UiIds: сторис askAgent вне набора» |
| нет `agentCodes` или `agentChatViews` в сборке | бросок UI-06 «нет реестра модуля agent» |
| `suppliedBy: ''` | граф не собран: «Свойства не по схеме… → at suppliedBy» |

Все пробованы; тест — на типы, UI-03, UI-22 и пустую отметку, остальное держат тесты своих правил.

## 7. Случаи

1. `load`: `fresh` → приглашение, хотя ответ есть; пустые параметры с ответом и без; каждый `outcome`.
2. `ask`: `fresh` уходит во вход; `answered` → пустые параметры; `monthLimit` с `until` → параметры те же.
3. Место: ключ совпал — видно; другой ключ, нет ключа, `failed` — скрыто.
4. `getAnswer` отказал → отказ из `load`, а не приглашение.
5. `VERSION_CONFLICT` → `changed`; `fresh` сохранён.
6. Представление: текст каждого `say`, кнопки без «Спросить»; `texts` продукта заменяют свои, остальные прежние.
7. Манифест без мест: модуль собирается, действия — `ask` и `finish`.
8. Отметка: `normalize`, узел, `UiCode` (модуль, экран, сторис → `undefined`, поиска нет), модуль без отметки — как прежде.

Уровень — единица, рядом с кодом. Код экрана — по образцу `packages/example/src/frontend/todo/logic/shared/task-list.scode.test.ts`, набор — из `dmg-ui/example` и `AgentExampleManifest`. **Мутации нужны:** `agent.scode.ts`, `ui-code.ts` — видимость кнопок и отказ прав.

## 8. Поставка и проверки репо

- `package.json`: `"./agent": "./packages/agent/src/index.ts"`; `files` уже берёт `packages`.
- `checks/package-directions.ts:10,20`: `agent: ['core', 'chat-ui']`, в тестах — `['example']`; `example` получает `agent`.
- `checks/core-import-scanner.ts:56`: пакет в `CHANNEL_PACKAGES` и зона `packages/agent/src/` — `valibot`, `dmg-core`, `dmg-core/agent`, `dmg-ui`, `dmg-ui/chat-ui`.
- `checks/repo-file-names.test.ts:33`, `checks/package-manifest.test.ts` (ключи), `scripts/consumer-smoke.sh:4,92,109` (вход и «шестнадцати»).

## 9. Документы

README «Входы» и «Разработка пакета»; `docs/reference/rules.md` — строка `CoreImportScanner`; `docs/guides/story-screen-notification.md` полон (150 строк) — `suppliedBy` описать в гайде 4б. Решение `D-UI-226`: вход, отметка, место параметров. `CHANGELOG` — при закрытии работы.

## 10. Критерии приёмки

- `bun run check` — код 0 на подменённом ядре; SHA ядра — в сдаче.
- Снимки прежних приложений не изменились.
- Таблица § 6 и случаи § 7 покрыты.

## 11. Риски, решения, вопросы

- **Решено без человека** (нет в плане): копия ядра вместо ссылки; `story` и `address` функциями; `entry` готовым; исход `changed`; `history`.
- **Вопрос:** текст `changed` в образце не утверждён — показать Нурболату до выпуска; фазу не держит.
- **Комната** одна: код и тесты связаны.

## Сдача

**Статус:** готово, не закоммичено. `dmg-ui`, `work/2026-12-24-telegram-agent` поверх `909c83f`; ядро — копия `c5d95f5` в `node_modules` (`.branch-commit`: `c5d95f5`).

**Сделано.**
- Код модуля и описание: `packages/agent/src/` — `agent-ui.ts` (Def экрана, сторис, модуля, вход, `AgentUi`, `agentCodes`), `agent-ui.types.ts`, `agent-ui.const.ts`, `agent.scode.ts`, `agent.view.ts` (`AgentView`, `agentChatViews`), `index.ts`; набор тестов — `packages/agent/testing/agent-ui.fixture.ts`.
- Отметка пакета: `manifest/ui-module-def*.ts`, `graph/ui-props*.ts`, `ui-nodes.ts`, `ui-code.ts`, `ui-coded-docs.ts`, `ui-docs.ts`, `ui-graph-provider.ts`.
- Поставка и проверки: `package.json` (`./agent`), `checks/package-directions.ts`, `core-import-scanner.ts`, `repo-file-names.test.ts`, `package-manifest.test.ts`, `scripts/consumer-smoke.sh` («шестнадцати»).
- Документы: README («Входы», «Разработка пакета»), `docs/reference/rules.md` (`PackageDirections`, `CoreImportScanner`), `D-UI-226`.
- Случаи 1–8 закреплены; из таблицы § 6 тестами — типы, UI-03, UI-22, пустая отметка (остальное держат тесты своих правил, как в брифе). UI-24 отдельной строкой не проверен.

**Для 4б (контракт).** `AgentUi.define({ agent, places, texts? })` → `screen`, `story`, `module`, `entry`, `places`, `texts`; `agentCodes(ui)`, `agentChatViews(ui)` — из `dmg-ui/agent`. Действия экрана: `ask`, `to<Ключ>`, `finish`.

**Отступления:**
- порядок действий — `ask`, места, `finish` (в таблице § 4 `finish` стоит раньше мест): иначе кнопки шли бы «Выйти», «Мои задачи», а 4б § 5 ждёт обратное;
- общий набор тестов — в `packages/agent/testing/`, которого в § 4 нет; из-за него у сканера зона `agent/testing`, в `NM-01` — каталог, в `TEST_TABLE` — `agent: ['example']`;
- `UiGraphProvider.docs()` строит раскладку при первом вызове, а не в конструкторе: `UiIds` в конструкторе бросил бы на повторе `id` раньше, чем `contribute` даст `GraphError`;
- `AgentView` — функция `AgentView(ui)`, а не константа: экран свой у каждого объявления;
- в существующем `ui-code.test.ts` у помощника `codeOf` тип `paths` расширен до `| undefined` (проверки прежние);
- ритм — группами случаев (1; 2 и 5; 3 и 4; 6; 7 и таблица; 8), не по одному тесту; случаи 4 и 7 и таблица § 6 (кроме отметки) позеленели без отдельного красного: поведение уже дал код случаев 1–3.

**Проверки.**
- `bun run check` — код 0: тесты 9977 pass, 0 fail (было 9915), покрытие уведомлений «exampleDialog» 2 из 2; `tsc` чист; `docs --check` — 72 документа, нарушений нет; biome — 2 предупреждения в файлах, которых фаза не касалась (`notification-targets.ts`, `ui-notifier.ts`).
- Снимки прежних приложений не менялись (`git status` — ни одного `.snap`).
- `consumer-smoke.sh` — не запущен: до выпуска ядра не показателен. `bun run browser` — не запущен: страничный канал не тронут. `docs:impact` — в `dmg-ui` такой команды нет.
- Числа узлов и рёбер графа — не сняты: учебный пример фаза не трогает.

**Места правки.** Вызовы `new UiCode`, `new UiDocs` (`git grep`) — кроме тестов только `ui-docs.ts` и поставщик. «пятнадцать входов» остались в записях прежних выпусков `docs/decisions.md` — история.

**Крайние случаи и лишние тесты.** Крайние случаи § 7 есть; не покрыто тестом: `clamp` ответа длиннее 4096 (режет канал — 4б). Лишних не вижу: `agent-ui.test.ts` держит объявление и граф, `agent.scode.test.ts` — поведение экрана, `agent.view.test.ts` — тексты и кнопки, тесты `core` — отметку.

**Мутации** — [отчёт](../mutations-phase-4a.md): 131 мутант, выжило 18; в `agent.scode.ts` и `ui-code.ts` выживших нет.

**Пробелы:** по делу 7 (подписи примеров экрана не держал ни один тест) — закрыты тестом «пример на каждое, что показывает экран». `agent` в направлениях `example` станет нужен и проверяем с 4б.

**Сомнения для ревью.**
- Примеры экрана несут пустые `params` и для исходов: представление берёт `data.say`, но альбом показывает адрес без `outcome`. Альтернатива — `params: { outcome }` у этих пяти; цена — пять строк.
- Описания вариантов `data.say` и `until` ничем не держатся (8 выживших); это тексты.
- Тексты `changed` человеком не утверждён (§ 11) — без изменений.


### После ревью

Поверх `410f9a0`, не закоммичено; только `packages/agent/`. Каждый пункт — тестом, красным до кода.

1. Блокер: у `finish` не было `command`, `endTalk` получал `undefined`, «Выйти» и `/cancel` отказывали. Добавлено `command: () => ({})`; тесты сверяют входы `ask` и `endTalk` схемами UC (`v.parse`) — заглушка входа не проверяет, поэтому прежний тест дефект пропустил.
2. `define`: `undefined` в `texts` не стирает умолчание; пустой текст и из пробелов — `AgentUi: пустой текст <имя>`.
3. `define`: ключи `places` сверяются с `agent.places` — `AgentUi: места не по описанию агента — лишние: …; недостающие: …`.
4. Пример `answer` называет первое место из `places`; без мест — как было.
5. Описание `monthLimit` — «Вопросы на этот месяц кончились».

**Проверки.** `bun test packages/agent` — 61 pass, 0 fail; `tsc` (`bun run tslint`) — код 0; `biome check packages/agent` — чисто; мутации `agent-ui.ts`, `agent.scode.ts` против `410f9a0` — 20 из 20 убито. Полный `check` не гонялся: дерево общее с 4б.

**Документы.** Новые отказы `define` (п. 2, 3) в документах не названы — место им в `docs/guides/agent.md` (4б).
