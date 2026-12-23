# Проба подъёма: 0.30.0 -> ядро `58e1fea` (станет 0.30.1)

Дата — 2026-12-24. Пакет — `bun pm pack` из `git archive 58e1fea` (версия в нём ещё 0.30.0). Копии — `git archive HEAD` без `.env*` и `data/`: polis `b275d23`, open-school `2cf0e280c`, open-users `6871956`, `dmg-ui` `b7fa898`, u7-dev `f3fbc68`. Копии, логи и скрипты — `/tmp/claude-1000/s/622626371667/scratchpad/upgrade/`.

D-170 появилось в ветке после `58e1fea` (`4ba01c7`, код тот же) — сверено с ним, а не только с «Для D-170» сдач.

## Продукты

Линия — `tsc`, тесты, `arch:check`, lint, `docs gen --check`, `launch --check`, `docs --check`. После подъёма `docs gen --check` красный -> `docs gen` -> зелёный у всех четырёх.

| Продукт | Линия на 0.30.0 | На новом ядре | Новое красное | Шаг подъёма |
|---|---|---|---|---|
| polis | всё зелёное, тесты 740/0 | 740/0; после `docs gen` полный `bun run check` зелёный | снимок — 36 страниц (как в D-170) | `docs gen` |
| open-school | тесты 7905/4 (`DataDirAudit`: в копии нет `data/`), остальное зелёное | 7904/5 | снимок — 126 страниц (как в D-170); **тест `scripts/lint-rules.test.ts` «dom-12-no-iso-dates.grit: есть фикстура, на которой плагин срабатывает»** | `docs gen`; **фикстура с `v.isoDate` — в D-170 шага нет** |
| open-users | всё зелёное, 357/0 | 357/0 | снимок — 1 страница (как в D-170) | `docs gen` |
| u7-dev (сверх плана) | всё зелёное, 130/0 | 130/0 | снимок — 3 страницы (в D-170 продукт не назван) | `docs gen` |
| `dmg-ui` | 9772/3 (копия: нет `.env.example`, перечень `.md`) | 9765/10 | ровно 7 тестов прежнего текста: `SchemaCheck` — 4, `ScreenDef` — 1, `ScreenExit` — 2 | свой следующий выпуск |

- Diff состояния у всех: только «Незнакомые поля — отказ.», пустые строки перед ней и отметки «(поля — в Def, отпечаток …)», в том числе впервые у `array` и `object[]` (проверено скриптом `/tmp/claude-1000/s/622626371667/scratchpad/upgrade/scripts/classify.py`: прочих строк 0).
- `dmg-ui`: `tslint` зелёный, lint — 0 ошибок (2 предупреждения о коде слоя), `docs:check` — 2 DOC-04 из-за отсутствующих в копии `.env.example`.
- open-school дополнительно: `gen:e2e` 5/0; `docs:links` — 4 строки про `.dmg/graph.json` (файла нет в копии, от ядра не зависит).
- Lint сначала краснел на `package.json` копий: это перевод строки, потерянный моим скриптом подмены зависимости; после исправления чисто.
- **open-school, причина красного:** у плагина DOM-12 стало два сообщения (для `v.isoDate` — своё), а тест школы требует фикстуру на каждое. Проба: добавил фикстуру с `v.isoDate` — 61/0, потом убрал. D-170 называет «тесты на прежние тексты … сообщение DOM-12»; здесь тест ничего прежнего не сверяет — нужна новая фикстура.

## polis: `--user` заглавными

Свой раннер polis, люди из `users.json`, компания заведена строчными.

**Новое ядро, раннер не правлен** — отказа нет:

```
$ whoami --user 5E3D1C2B-7A6F-4E8D-B9C0-A1F2E3D4C5B6
{"kind":"user"}
$ call polis.registerPolis --user 5E3D… --input {"name":"вторая"}
{"ok":true,"value":{"polisId":"<uuid>"}}
$ call polis.renamePolis --user 5E3D… (компания заведена строчными)
{"ok":true,"value":{}}
```

`acceptMember` с `personId` заглавными и `getPolisHistory` с `polisId` и `personId` заглавными — тоже `ok`. **После правки трёх мест** — те же ответы. `--on-behalf` у polis в обоих случаях `DELEGATION_DENIED` `disabled` (делегирования нет).

**Для сравнения, 0.30.0:** `whoami` — `{"kind":"guest"}`; `registerPolis`, `renamePolis`, `acceptMember` — `UNAUTHORIZED` («Вид вызывающего не входит в `callers` операции или операция недоступна заместителю (`personal`, `readOnly`).»); `getPolisHistory` — `POLIS_NOT_FOUND`.

Причина расхождения с планом и D-170: резолвер polis (и u7-dev) — `Visitors.byId` из `open-users/connect`, uuid субъекта берётся из найденной записи человека, а поиск идёт через схему с `F.uuid`. u7-dev: `--user` заглавными без правки — `whoami` `user`, `renameUser` доходит до проверки имени.

**open-users (раннер из `init`, резолвер-заглушка берёт uuid как введён)** — без правки отказ, но не «отказ доступа»:

```
$ call user.renameUser --user 5E3D1C2B-7A6F-4E8D-B9C0-A1F2E3D4C5B6
{"ok":false,"error":{"code":"USER_NOT_FOUND","kind":"not_found","label":"Пользователь не найден","description":"Человека с таким uuid сервис не знает.","payload":{"uuid":"5E3D1C2B-7A6F-4E8D-B9C0-A1F2E3D4C5B6"}}}
```
`whoami` при этом отвечает `user`. С тремя правками — `ok`.

## polis: `F.day` вместо `DayFields`

Копия `/tmp/claude-1000/s/622626371667/scratchpad/upgrade/polis-exp`. Заменил три вызова, удалил `day-fields.ts`, его тест и экспорт.

- Собирается: `tsc`, `arch:check`, lint — чисто.
- **Тесты 720/4:** `AddStageUc`, `MoveStageDueUc`, `CreateProjectUc`, `ChangeProjectUc` сверяют «Нужен день в виде ГГГГ-ММ-ДД»; теперь пустая строка — «Поле не заполнено», 30 февраля — «Такого дня нет в календаре».
- Снимок: 8 страниц `projects/*` — `string` -> `string (date)` у `due` и `firstDue`, новые отпечатки у `stages`, `dropped`, `records`, `nextDue`. Подсказка «Сменился отпечаток — изменились вложенные поля…» напечатана.

## «Подал -> прочёл»: настоящий `call` на копии polis

Uuid в таблице заменены на `<uuid>`. Тексты с «Не заполнено: …», «Нужен текст: пустое не подходит», «Такого поля нет: какие есть…», «Нужен объект с полями действия», «Нужен день…» — авторские тексты polis, остальные — ядра.

| Кто | Операция | Подал | Прочёл |
|---|---|---|---|
| гость | `polis.registerPolis` | `{"name":"x"}` | UNAUTHORIZED, `callerKind: guest` — описание (1) ниже |
| гость | `user.getUsersByIds` | `{"userIds":["<uuid>"]}` | принято (`ok: true`) |
| вошедший | `user.getUsersByIds` | `{"userIds":["<uuid>"]}` | принято (`ok: true`) |
| вошедший | `polis.registerPolis` | `{"name":""}` | INPUT_VALIDATION — `name`: Нужен текст: пустое не подходит |
| вошедший | `polis.registerPolis` | `{}` | INPUT_VALIDATION — `name`: Не заполнено: Имя компании |
| вошедший | `polis.registerPolis` | `{"name":"y","lishnee":1}` | INPUT_VALIDATION — `lishnee`: Такого поля нет: какие есть, сказано в описании операции; день и автора записи ставит система |
| вошедший | `polis.registerPolis` | `{"name":5}` | INPUT_VALIDATION — `name`: Нужен текст: пустое не подходит |
| вошедший | `polis.registerPolis` | `"строка"` | INPUT_VALIDATION — ``: Нужен объект с полями действия |
| вошедший | `polis.grantVoice` | `{"polisId":"123","personId":"<uuid>","basis":"b"}` | INPUT_VALIDATION — `polisId`: Нужен идентификатор записи (uuid) |
| вошедший | `polis.grantVoice` | `{"polisId":"<uuid>","personId":"5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6-0","basis":"b"}` | INPUT_VALIDATION — `personId`: Нужен идентификатор записи (uuid) |
| гость | `polis.getPolisHistory` | `{"polisId":5}` | INPUT_VALIDATION — `polisId`: Нужен текст |
| не руководитель | `polis.renamePolis` | `{"polisId":"<uuid>","name":"z"}` | ACCESS_DENIED — Это может только руководитель этой компании. |
| вошедший | `projects.createProject` | `{"polisId":"<uuid>","name":"p","result":"r","managerId":"<uuid>","due":"2027-02-30"}` | INPUT_VALIDATION — `due`: Нужен день в виде ГГГГ-ММ-ДД |
| вошедший | `projects.createProject` | `{"polisId":"<uuid>","name":"p","result":"r","managerId":"<uuid>","due":""}` | INPUT_VALIDATION — `due`: Нужен день в виде ГГГГ-ММ-ДД |
| вошедший | `projects.addStage` | `{"projectId":"zzz","stage":"1"}` | INPUT_VALIDATION — `projectId`: Нужен идентификатор записи (uuid); `name`: Не заполнено: Имя стадии; `result`: Не заполнено: Что будет готово; `check`: Не заполнено: Как проверить, что готово; `stage`: Такого поля нет: какие есть, сказано в описании операции; день и автора записи ставит система |
| вошедший | `projects.startStage` | `{"projectId":"<uuid>","stage":1.5}` | INPUT_VALIDATION — `stage`: Нужно целое число |
| гость | `user.registerByTelegram` | `{"telegramId":5}` | UNAUTHORIZED, `callerKind: guest` — описание (1) ниже |
| вошедший | `user.registerByTelegram` | `{"telegramId":5}` | UNAUTHORIZED, `callerKind: user` — описание (1) ниже |
| гость | `user.syncNick` | `{}` | UNAUTHORIZED, `callerKind: guest` — описание (1) ниже |
| гость | `user.getUsersByIds` | `{}` | INPUT_VALIDATION — `userIds`: Поле не заполнено |
| гость | `user.getUsersByIds` | `{"userIds":["<uuid>"],"x":1}` | принято (`ok: true`) |
| гость | `user.getUsersByIds` | `{"userIds":"q"}` | INPUT_VALIDATION — `userIds`: Нужен список, а не текст |
| гость | `user.getUsersByIds` | `{"userIds":[5]}` | INPUT_VALIDATION — `userIds.0`: Нужен текст |
| гость | `user.getUsersByIds` | `{"userIds":["q"]}` | INPUT_VALIDATION — `userIds.0`: Нужен идентификатор записи (uuid) |
| гость | `user.getUsersByIds` | `null` | INPUT_VALIDATION — ``: Нужен объект с полями |
| вошедший | `projects.createProject` | `{"polisId":"<uuid>","name":"p","result":"r","managerId":"<uuid>","due":"01.06.2027"}` | INPUT_VALIDATION — `due`: Нужен день в виде ГГГГ-ММ-ДД |

С `F.day` (копия `polis-exp`):

| Кто | Операция | Подал | Прочёл |
|---|---|---|---|
| вошедший | `projects.createProject` | `{"polisId":"<uuid>","name":"p","result":"r","managerId":"<uuid>","due":"2027-02-30"}` | INPUT_VALIDATION — `due`: Такого дня нет в календаре |
| вошедший | `projects.createProject` | `{"polisId":"<uuid>","name":"p","result":"r","managerId":"<uuid>","due":""}` | INPUT_VALIDATION — `due`: Поле не заполнено |
| вошедший | `projects.createProject` | `{"polisId":"<uuid>","name":"p","result":"r","managerId":"<uuid>","due":"01.06.2027"}` | INPUT_VALIDATION — `due`: Нужен день в виде ГГГГ-ММ-ДД |

Ответы целиком, по одному на код:

```
{"ok":false,"error":{"code":"UNAUTHORIZED","kind":"unauthorized","label":"Вызов не разрешён","description":"Операция закрыта для того, кто её вызвал. Гостю нужно назвать себя: операции для вошедших откроются, служебные — нет. Заместителю закрыты личные операции, а с доступом только на чтение — и все изменения. В остальных случаях операция не для вас: обычно она служебная.","payload":{"callerKind":"guest"}}}
{"ok":false,"error":{"code":"INPUT_VALIDATION","kind":"validation","label":"Некорректные данные","description":"Данные не приняты. Что исправить в каждом поле — в `issues`.","payload":{"issues":[{"path":"name","message":"Нужен текст: пустое не подходит"}]}}}
{"ok":false,"error":{"code":"ACCESS_DENIED","kind":"access","label":"Доступ запрещён","description":"Тому, кто вызвал операцию, это действие не разрешено. Причина — в `denyMessage`.","payload":{"rule":"canLead","denyMessage":"Это может только руководитель этой компании."}}}
```

(1) — `description` первого ответа выше; оно же у гостя и у вошедшего на служебной операции.

## Форма `dmg-ui` на новом ядре

Учебное поле `remindOn` («Когда») в копии переведено на `F.day`, потом возвращено.

**Диалог (Telegram, `MemoryBotApi`)** — вопрос: «Шаг 2/2: Когда / Подсказка: День напоминания / Формат: ДД.ММ.ГГГГ / Пример: 2026-12-31».

| Ввёл | Показано над вопросом |
|---|---|
| `30.02.2027` | «Нужен день в виде ГГГГ-ММ-ДД», «Сейчас: 30.02.2027» |
| `2027-02-30` | «Такого дня нет в календаре» |
| пробел | «Нужен день в виде ГГГГ-ММ-ДД» |
| `завтра` | «Нужен день в виде ГГГГ-ММ-ДД» |

**Страница (web, `PageClient.submit`)**

| Ввёл | Показано |
|---|---|
| пусто | `! remindOn: Поле не заполнено` |
| `30.02.2027` | `! remindOn: Нужен день в виде ГГГГ-ММ-ДД` |
| `2027-02-30` | `! remindOn: Такого дня нет в календаре` |

`30.02.2027` — известный предел D-170, подтверждён. Пример в форме «2026-12-31» рядом с «Формат: ДД.ММ.ГГГГ» — пример из поля, так было и до подъёма.

## Долг

**Лист `UD-DEBT` от `launch` 0.30.0** (сгенерирован 0.30.0, положен в копию u7-dev с одной записью).

- Без `DebtChecker` на новом ядре всё молчит: `arch:check`, `docs --check`, `launch --check` зелёные.
- С `DebtChecker` по образцу гайда — ARC-12 на заголовок и на «Последний выданный ID»: «… неверный префикс, нужен C-DEBT-<n>, T-DEBT-<n>, D-DEBT-<n>: каждой серии — свой раздел, образец — …/queues.md, «Долг»».
- Шаги 5 и 6 D-170 выполнены: `docs --check` зелёный, об учёте разделов и серий `DebtChecker` молчит. Остатки в пробе — от моей пробной настройки и от `const DEBT = 'C-DEBT-1'` в коде u7-dev («вне biome-ignore»): проверка у u7-dev не подключена, к смене серий это не относится, но при подключении всплывёт.

**Разорванная шапка** (настоящий `debt.md` u7-dev, пустая строка между «Серией» и «Последним выданным ID»): убрал запись `C-DEBT-1` — `docs --check` DOC-07, 2 нарушения; с шапкой подряд — 0. Предупреждение в шаге 5 верно. Но шаг начинается с «Подключён `DebtChecker` или … `<КОД>-DEBT`» — у u7-dev ни того, ни другого, и он его пропустит. На 0.30.0 поведение `docs --check` с разорванной шапкой не проверял.

## Данные с заглавными uuid до подъёма

Команда из D-170 (на синтетике находит):

```bash
grep -rhoiE '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' <каталог> | grep '[A-F]' | sort -u
```
Без `-h` (`grep -rEo …`) видно и файл — удобнее, когда что-то нашлось. Где искать:

| Продукт | Каталог и файлы |
|---|---|
| polis | `APP_DATA_DIR`: `polis.polis.json`, `projects.project.json`, `users.json` или `users-copy.json`, `oplog/` |
| open-school | `DB_DIR`: `users/`, `members/`, `courses/`, `wish/`, `questionnaires/`, `peer-review/`, `streams/`, `task/`, `jobs/`, `bot/`, `oplog/` (раскладка — `runners/assembly/src/data-layout.ts`); `ADMIN_TELEGRAM_IDS` — номера Telegram, не uuid |
| open-users | `APP_DATA_DIR`: `user.user.json`, `member.member.json`, `oplog/` |
| u7-dev | `APP_DATA_DIR`: `users-<раннер>.json`, `users-copy-<раннер>.json`, `oplog/` |

Боевые данные не открывал; сжатые копии `grep` не прочтёт.

## Чего не хватает в D-170

1. **Фикстура линта на `v.isoDate`** — продуктам, чей тест требует фикстуру на каждое сообщение плагина (open-school). Без шага гейт школы красный.
2. **Шаг 4 «Без этого `--user` заглавными получает отказ доступа»** — верно не для всех: с резолвером `Visitors` (polis, u7-dev) работает без правки; с резолвером-заглушкой `init` (open-users) — `USER_NOT_FOUND`, а не отказ доступа. Правка трёх мест безвредна и там, и там; поправить стоит условие и исход. То же расхождение — в плане («Расхождения», 2) и в форме, § 2.
3. **«По желанию `F.day`»** — назван только хвост описания. Ещё: меняются тексты на пустой строке и несуществующем дне (4 теста polis), в снимке `string` -> `string (date)` и отпечатки (8 страниц), `day-fields.test.ts` удаляется вместе с полем.
4. Мелочь: оговорка про шапку раздела долга спрятана в шаге с условием, под которое u7-dev не подпадает.

## Не проверено

- Живые Telegram и браузер: форма — через `MemoryBotApi` и `PageClient`, не глазами.
- Боевые данные и окружение продуктов.
- `bun run check` целиком — только у polis; у остальных шаги по отдельности, `lock:check` не гонял, `mutate` и `e2e` нигде.
- `strictObject` -> `object` на копии polis (приёмка Ф3) — не входило.
- Подъём по git-тегу: ставил архивом; в `package.json` копий — `file:` на `/tmp/claude-1000/s/622626371667/scratchpad/upgrade/pack/dmg-core-58e1fea.tgz` в зависимости и `overrides`.
- К15 (свежая сессия ищет образец) — не входило.

## Копия для следующей пробы

`/tmp/claude-1000/s/622626371667/scratchpad/upgrade/polis` — новое ядро, состояние пересобрано, `bun run check` зелёный; правки против базового коммита копии — `package.json`, `bun.lock`, `docs/state/`. Раннер и `DayFields` не тронуты.
