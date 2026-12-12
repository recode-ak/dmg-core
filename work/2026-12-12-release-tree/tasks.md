# Задачи: «Поставка деревом выпуска»

- [x] 1. (в рабочем дереве, не закоммичено — ждёт A/B) тест и команда `release-tree` (`src/cli/release-tree-command.ts`), подключение в `main.ts`
- [ ] 2. e2e: установка из git по коммиту выпуска, состав
- [x] 3. Проверка вручную: установка по git из коммита выпуска — в `node_modules/dmg-core/` только `biome-plugins docs LICENSE llms.txt package.json README.md src`, тестов вне `src/testing/example` нет, `init` работает; `dmg-ui` (peer `dmg-core >=0.21.0 <0.22.0`) ставится и импортируется
- [ ] 4. `RELEASING.md`, решение D-132, документы по `docs:impact`
- [ ] 5. Гейт, ревью, коммит релиза `0.21.1`, доклад координатору

**Ждёт координатора: средство сборки A/B** (команда `dmg-core release-tree` или `scripts/release-tree.ts`; Нурболат нажал «Жди меня»). Код сборки дерева написан и проверен: `src/cli/release-tree-command.ts`, `src/cli/main-release-tree.test.ts`, подключение в `main.ts` — не закоммичены, лежат в рабочем дереве. При B класс переезжает в `scripts/`.
