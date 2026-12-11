# Опись старого процесса (`dmg-core`)

**Назначение:** вход к проектированию трека К ([tasks.md](./tasks.md)): что в пакете лежит от старого процесса (роли `dmg-*`, `docs/process.md`, скил, доставка `sync`), кто на это ссылается и что из знания есть только там. Образец — `~/dev/kalki/u7-school/work/maps/legacy-inventory.md`. Только чтение: ничего не правилось. Снято 2026-12-12 на `main` (`0704a48`, `v0.19.1`, чистое дерево).

Размеры — «файлов / строк». Ссылки «живые» — из `llms.txt`, README, `RELEASING.md`, `docs/`, `debt.md`, `discussion.md`, `scripts/`, кода; ссылки внутри удаляемого не считаются.

## 0. Короткий итог

- **Старое — четыре объекта:** `agents/` (8 ф / 450 стр: `README.md`, `common.md`, 6 ролей), `skills/dmg-architecture/` (1 ф / 34), `docs/process.md` (129 стр), доставка `sync` в `src/cli` (~530 стр кода, ~600 стр тестов только своих, плюс сценарии в `dmg-core-cli*.test.ts`, `main.test.ts`).
- **Доставка вплетена в общий код.** `PackageSet`, `ProviderPackage`, `PackageSource`, `CliConfig` служат и `sync` (скилы, роли), и живому: `gen` поставщиков, `layers`, `docs` (`docs-library.ts`), `init --profile`. Убирается не каталог, а часть: проектирование К решает, что остаётся от `providers` без ролей и скилов.
- **Знание вне `docs/`:** `agents/common.md` (общий блок ролей: таблица «вопрос → где ответ», гейт, отчёт) и `docs/process.md` (принципы, уровни постановки, срез, проверки, выбор модели) — в листах пакета больше нигде; навык слоя — только в скиле `dmg-architecture` (маршрут к `docs/`). Этого не потерять: место — `docs/product/` пакета или навык слоя в `docs/guides/` (§ 9 раскладки).
- **Правила и решения на старом:** DOC-09 (роль и скил), DOC-10 (`roles.refs`, проверка — `sync --check`), D-62 (шесть ролей, процесс — `docs/process.md`), D-113 (`sync` от поставщиков), D-114 (знания проекта в роли). Прецедент DOC-10 — основа вводных «Расширение основы» карты.
- **Привязка к среде** (решение 4 карты): формат роли несёт `model: { claude, pi }`, `roles.targets` — `format: claude | pi`, `skills.dirs` — `.claude/skills`, README и `docs/guides/project.md` — «для Claude Code в `.claude/`», `consumer-check.ts` — `.claude/skills`, `.claude/agents`.
- **Потребители:** u7-school (`.dmg/config.json` с `roles`, `skills`; `dmg:sync`, `dmg:check`), polis (на ролях через `sync`, до переезда — на копиях), `dmg-ui` (поставщик: свои роли и скил через `providers`; трек UI).
- **Обсуждения:** DISC-6 (лист об устройстве `sync`), DISC-10 и DISC-22 (общий процесс продукта в `docs/process.md`) — трек К их закрывает или переписывает.

## 1. `agents/`

| Объект | Что это | Размер | Ссылаются | Знание только здесь | Предложение (черновик) |
|---|---|---|---|---|---|
| `agents/README.md` | список ролей, порядок среза, формат `roles/<role>.md` (`tools`, `model: claude/pi`), доставка `init`/`sync`, конфиг `providers`/`skills`/`roles`/`instructions`, метка копий | 1 / 63 | `llms.txt:9`, `docs/process.md`, `docs/decisions.md` (D-62), `docs/writing-docs.md`, `scripts/consumer-e2e.sh:42`, `discussion.md` (DISC-6) | устройство доставки для проекта (DISC-6: другого листа нет) | удалить вместе с доставкой; `providers` для `gen`/`layers` — в `docs/guides/provider-extension.md` |
| `agents/common.md` | общий блок всех ролей: таблица «вопрос в работе → где ответ» (DOC-08 § 5), гейт, отчёт | 1 / 71 | `docs/reference/docs-format.md:127` (DOC-08), D-113, `delivery.ts` | таблица «вопрос → где ответ» в контексте агента | перенести: в `docs/product/` пакета (общее всем специалистам) или в вход `llms.txt` |
| `agents/roles/dmg-tech-lead.md` | черновик плана и брифа среза; только читает | 1 / 70 | `README.md` агентов, `docs/process.md` §3.2 | шаги брифа, «было → станет» | сверить с `tech-lead` u7 (`docs/product/people/`); остальное — специалисту пакета |
| `agents/roles/dmg-test-designer.md` | тесты среза до реализации | 1 / 42 | то же | — (опирается на `testing.md`) | сверить с `test-designer` u7 |
| `agents/roles/dmg-domain-author.md` | домен среза | 1 / 34 | то же | — | сверить с `developer` u7 |
| `agents/roles/dmg-api-author.md` | прикладной слой среза | 1 / 36 | то же | — | то же |
| `agents/roles/dmg-data-keeper.md` | судьба лежащих записей, миграция, копия | 1 / 46 | то же | триггеры (state, репозитории, снимки) | сверить с `data-keeper` u7 |
| `agents/roles/dmg-reviewer.md` | ревью diff по правилам `review` | 1 / 54 | то же, `scripts/jsdoc-check.ts:3`, `docs/writing-docs.md:46` | — | сверить с `reviewer` u7; ссылки на `dmg-reviewer` — на специалиста |

## 2. `skills/` и `docs/process.md`

| Объект | Что это | Размер | Ссылаются | Знание только здесь | Предложение (черновик) |
|---|---|---|---|---|---|
| `skills/dmg-architecture/SKILL.md` | маршрут «пишешь модуль → что прочитать» по `docs/` | 1 / 34 | `llms.txt:7`, README:112, `docs/reference/docs-format.md:25` (вид «оглавление»), `scripts/docs-check.ts:20`, `src/cli/docs/doc-kinds.ts:6` (вид «скил»), `scripts/consumer-check.ts:18`, `consumer-e2e.sh:42` | порядок чтения при работе над модулем | решение 5 карты: остаётся документом — навык слоя (`docs/guides/index.md` раздела, § 9 раскладки) |
| `docs/process.md` | видение: принципы, три уровня постановки, роли, срез, SDD, малые задачи, модели, внедрение ролей | 1 / 129 | `docs/index.md:10`, `agents/README.md`, `docs/reference/docs-format.md:57` (часть «процесс»), D-62, DISC-10, DISC-22; `covers: agents/**` (`docs:covers`) | принципы §1 (часть — в u7 `processes/shared/*`), три уровня §2, срез §4, «без spec» §6 | заменить процессами пакета в `docs/product/processes/` (или ссылкой на общий процесс); § 7–8 (модели, внедрение ролей) — снять |

## 3. Доставка в `src/cli`

| Объект | Что делает | Код / тесты, стр | Судьба (черновик) |
|---|---|---|---|
| `delivery.ts`, `delivery.types.ts` | `Delivery`: план копий скилов и ролей, запись, `--check` | 197 / — (сценарии в `dmg-core-cli*.test.ts`) | убрать |
| `role.ts` | разбор роли, форматы `claude`/`pi`/`neutral`, `AgentEnv`, `Tool` | 131 / 200 | убрать (знание о средах) |
| `role-refs.ts` | `roles.refs`: проверка путей, блок «Знания проекта» | 69 / 134 | убрать; идея — в механизм дополнения основы (DOC-10) |
| `marker.ts` | метка `<!-- пакет@версия: сгенерировано -->` | 43 / 57 | убрать, если других генерируемых копий нет (проверить `docs gen`) |
| `instructions-block.ts` | блок `dmg-core:begin/end` в `AGENTS.md` со ссылкой на `llms.txt` | 40 / 39 | решить: вход проекта на `llms.txt` пакета — нужен ли без `sync` (маршрут — в `AGENTS.md` проекта, решение 5) |
| `dmg-core-cli.ts` (`init`, `sync`) | команды; `init` без профиля = конфиг + `sync` | 289 / 459 + 420 (providers) | `sync` убрать; `init` без профиля — переопределить |
| `main.ts`, `main.test.ts` | разбор команд, usage `init | sync [--check]` | — / 161 | убрать `sync` из usage и сценариев |
| `cli-config.ts`, `src/gen/project-config*.ts` | значения по умолчанию и чтение секций `skills`, `roles` (`refs`), `instructions` | 73 / 101; project-config — секции в ~60 стр | убрать секции; старый конфиг — решение проектирования (отказ с подсказкой или пропуск) |
| `package-set.ts`, `provider-package.ts`, `package-source.ts` | поставка `dmg-core` и `providers`: скилы, роли **и** `gen`, `layers`, `docs` | 65 / 154; 126 / 196; 142 / 230 | **оставить**, снять ветки скилов и ролей (`OwnedRole`, `OwnedSkill`) |
| `scaffold/project-files.ts:134`, `init-args.ts:41` | `check` каркаса начинается с `dmg-core sync --check`; прежний `init` | — | `check` каркаса без `sync --check` |
| `index.ts` | экспорт `dmg-core/cli`: `Role`, `RoleTarget`, `AgentEnv`, `RoleFormat`, `Tool`, `Marker`, `InstructionsBlock`, `OwnedRole`, `OwnedSkill` | — | ломающее изменение API — в коммите релиза |
| `src/testing/example-provider/` | фикстура поставщика: `skills/example-skill`, `agents/roles/example-author.md` | 2 ф | убрать скил и роль, `gen`-часть оставить |
| `src/cli/docs/doc-kinds.ts:6`, `scripts/docs-check.ts:20` | вид документа «скил»; каталоги дерева `docs`, `skills`, `agents` | — | по судьбе скила; DOC-09 |
| `package.json` `files` | публикует `skills`, `agents` | — | убрать после удаления |

## 4. Ссылки в живых документах

| Файл | Где | Что |
|---|---|---|
| `llms.txt` | :5, :7, :9 | «Агентам: сначала скил»; ссылки на скил и `agents/README.md` |
| `README.md` | :74, :108, :112 | `init` доставляет скилы и роли «для Claude Code в `.claude/`»; API `dmg-core/cli` (`sync`); вход — скил |
| `RELEASING.md` | :25, :32, :33 | подъём в u7 через `dmg:sync` |
| `docs/index.md` | :10 | «Процесс» → `process.md` |
| `docs/guides/index.md` | :23 | «Расширение `gen` и `sync`» |
| `docs/guides/provider-extension.md` | § 3 «`sync`: скилы и роли» (стр. 52–75), § 1–2, 5–7 частично | поставщик доставляет скилы и роли |
| `docs/guides/project.md` | :45, :58, :106 | `init` выполняет `sync`; `check` проекта с `sync --check`; «`dmg-core sync` обновляет скилы и роли» |
| `docs/reference/docs-format.md` | :25, :56–57, § 8 (DOC-09), § 9 (DOC-10), :127 | части «инструкции агентов» и «процесс»; роль и скил; `roles.refs`; общий блок `agents/common.md` |
| `docs/reference/rules.md` | :186, :199 | DOC-10 проверяется `sync --check` |
| `docs/reference/gen.md` | :58, :67 | `providers`/`layers` — остаётся, сверить формулировки |
| `docs/reference/testing.md` | :69 | фикстура «поставщик скилов, ролей и видов `gen`» |
| `docs/writing-docs.md` | :25–26, :46 | направление ссылок на `agents/`; «`dmg-reviewer` проверяет» |
| `docs/decisions.md` | D-62, D-113, D-114 (+ уточнения) | роли, доставка, знания проекта в роли — нужно новое решение, старые не правятся по существу |
| `debt.md` | :36 | триггер «трек `gen`/`sync`» |
| `discussion.md` | DISC-6, DISC-10, DISC-22 | см. § 0 |
| `scripts/consumer-check.ts`, `consumer-e2e.sh` | :18, :90, :121; :9, :42, :95 | проверка потребителя ждёт `.claude/skills`, `.claude/agents`, `sync --check` |
| `scripts/jsdoc-check.ts` | :3 | «основная проверка — `dmg-reviewer`» |

## 5. Вне репо (не правится в К)

- u7-school: `.dmg/config.json` (`roles`, `skills`, `instructions`), скрипты `dmg:sync`/`dmg:check`, `.agents-core/`, `.pi/skills`, `.claude/skills` — трек У после выпуска К.
- polis: роли через `sync` — при подъёме убирает `roles` (решение 2 карты); что ещё — вопрос Нурболату (задача моделирования 2).
- `dmg-ui`: роли `dmg-ux`, `dmg-ui-author`, скил `dmg-ui`, `docs/process.md` — трек UI, идёт за решением К.
- u7 `docs/product/platform/` (специалисты `platform-architect`, `keeper`, процесс `request.md`) — вход проектирования: место — в репо пакетов (§ 9 раскладки).
