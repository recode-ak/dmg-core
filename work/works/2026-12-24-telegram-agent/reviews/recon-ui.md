# Отчёт разведки dmg-ui

Субагент Explore, Sonnet, 2026-12-24, копия `telegram-agent` (`7259034`, v0.57.0). Приглашение — `briefs/recon-ui.md`. Пути от корня `dmg-ui`; `tg/` = `packages/tg-bot/src`, `chat/` = `packages/chat-ui/src`, `core/` = `packages/core/src`, `conv/` = `chat/conversation`. Что сверено координатором — в журнале.

**1. Команда → экран.** `tg/updates/telegram-updates.ts:66` → `conv/conversations.ts:131` → `conv/conversation.ts:362-363`. Текст после команды отделяется (`tg/updates/telegram-signals.ts:207`) и теряется на `:231-233`: параметр едет только у `/start`. `param` — код ссылки на экран, читает только `conv/screen-links.ts:75-89`. Вход приложения параметра не получает: адрес статичен (`core/manifest/ui-app-def.types.ts:13`).

**2. Свободный текст.** Цитата не на текущее сообщение отклоняется (`conversation.ts:434`). Текст идёт живому мастеру, иначе основному действию экрана `primary` (`conv/conversation-input.ts:171-200`; `core/manifest/screen-def.types.ts:189`). Условия: действие доступно и есть поля. Одно поле — отправка сразу (`chat/wizard/wizard.ts:313`).

**3. Долгое действие.** Очередь на человека (`conv/peer-queues.ts:37`), другие не ждут. Но опрос grammy последовательный (`node_modules/grammy/out/bot.js:191-193`), пример ждёт обработку (`packages/example/src/runners/tg-bot/grammy-polling.ts:53`): долгое действие задержит всех. Таймаутов и «печатает…» нет (grep). Пока идёт операция, бот молчит. Второй текст ждёт в очереди и обработается как обычный ввод.

**4. Ответ новым сообщением.** После текста вид приходит новым сообщением, у прежнего снимаются кнопки, текст остаётся (`conversation-output.ts:200`, `:283-295`). Код действия `done` возвращает только переход, не состояние (`core/screen/screen-code.types.ts:159`): выход команды попадает в вид через параметры адреса, заметку или перечитывание `reads`.

**5. Динамические переходы.** Перехода на экран по имени из данных нет: `to` статичен (`screen-def.types.ts:95`); среди объявленных `to` код выбирает по данным. Кнопка `link` — адрес наружу из `data`.

**6. Текст.** Стили: bold, italic, strike, code, codeBlock, quote, ссылки; блока «список» нет. Предел 4096, сверх него обрезка с «…» (`chat/messenger/message-fit.ts:174-184`); `TextSplitter` есть, беседа его не вызывает.

**7. Операции и сервисы.** Порт вызова — `UcDispatch` (`core/server/ucs-dispatch.types.ts:21`). Коду экрана — `read` (query из `reads`), `plugs`, `context`; `Caller` он не получает. Места для не-доменного UI-сервиса нет.

**8. Состояние беседы.** Порт `ConversationStore`; в пакете и примере только память. Снимок: `person, serial, refs, seen, notified, screen, draft, path` (`conversation.ts:303-313`). Поля истории разговора нет.
