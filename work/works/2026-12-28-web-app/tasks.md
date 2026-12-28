# Задачи

Этапы — `~/dev/agora/knowledge/goals/web-app.md`.

## Сделано

- [x] Разбор стека и площадок — [stack.md](./stack.md), [platforms.md](./platforms.md)
- [x] Макет обеих концепций, страница Айдара в users, «Покинуть учёбу»; слова сверены `sclweb`
- [x] Решения Нурболата получены 2026-12-29

## 0. Рамка

- [x] Решения — в `spec.md`, `stack.md`, `platforms.md`, `concepts.md`
- [x] Ветки `web-app` подтянуты к `main` в трёх репозиториях
- [x] Базовый гейт `bun run check` 2026-12-29: `dmg-ui` `8c50a4ef` — зелёный, 10439 тестов; `dmg-core` `bc4b7bcf` — тесты (7046), типы и документы зелёные, линтер падал на нашем эскизе, перенесён в `probes/`. `e2e` не гоняли

## 1. Штурмы — [storms/plan.md](./storms/plan.md)

- [x] Т1. Каркас и модули — `storms/t1-modules.md`
- [x] Т2. Состояние и обмен — `storms/t2-state.md`
- [x] Т3. Плагины площадок — `storms/t3-plugins.md`
- [x] П1. Путь человека — `storms/p1-journey.md`
- [x] П2. Вид — `storms/p2-look.md`
- [x] Сведение — `storms/summary.md`
- [x] Критик — `storms/critic.md`, правки внесены в сведение
- [x] Черновик Т3 отправлен `pls` — за polis и `users` (живой сессии `users` нет); ответ получен и внесён
- [x] Страница для Нурболата — у Asema, пять вопросов; эскиз открыт на `http://192.168.0.97:5181`

## 2. Тонкий срез — [plan.md](./plan.md)

- [x] Рамка среза — [plan.md](./plan.md)
- [x] Проектирование — [фазы](./plan.md#фазы), брифы 1 и 2 подробно, 3–5 наброском
- [ ] Ответ `dmg` на вопросы к плану: `renew`, TypeScript 7.1, UI-01, слом `PageFormModel.of()`
- [ ] Фаза 1. [Страница из частей](./briefs/1-parts.md): шаги 1–3, сверка, шаги 4–5, ревью
- [ ] Фаза 2. [Набранное](./briefs/2-typed.md)
- [ ] Брифы фаз 3–5 подробно
- [ ] Фаза 3. [Гость и права](./briefs/3-guest.md)
- [ ] Фаза 4. [Вид](./briefs/4-look.md)
- [ ] Фаза 5. [Образец](./briefs/5-sample.md)
- [x] Записать в dmg-ui `DISC-UI-101`, `DISC-UI-104`, `DISC-UI-105` и «Последний выданный ID»
- [x] Проба: `PageClient` в рамке — [да, с ценой](./storms/probe-frame.md); в срез мост не берём
