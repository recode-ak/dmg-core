# Задачи: «Поставка деревом выпуска»

- [x] 1. Тест и команда `release-tree` (`src/cli/release-tree-command.ts`), подключение в `main.ts`; вариант A — «да» Нурболата
- [x] 2. e2e: установка из git по коммиту выпуска, состав
- [x] 3. Проверка вручную: установка по git из коммита выпуска — в `node_modules/dmg-core/` только `biome-plugins docs LICENSE llms.txt package.json README.md src`, тестов вне `src/testing/example` нет, `init` работает; `dmg-ui` (peer `dmg-core >=0.21.0 <0.22.0`) ставится и импортируется
- [x] 4. `RELEASING.md`, решение D-132, документы по `docs:impact`
- [x] 5. Гейт, ревью, коммит релиза `0.21.1`, доклад координатору


Ревью — субагент (без major; minor учтены: корень репо, `core.filemode`/`autocrlf`, `--ignore-scripts`, защита `--branch`, `origin/release`, дубль родителей). Не взято: `--verify` не отличает merge main от выпуска (сообщение подсказывает); состав в e2e — по regexp, а не по списку pack.
