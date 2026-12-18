# Пробы входа — комитет в ядре

**Назначение:** след проб входа работы «Комитет в ядре» (круг 1, 2026-12-18): что сессия открыла и каким по счёту действием, ответ. Итог — строкой журнала `work.md`.

**Стенд:** копия `open-school` (`db59719ca`, метки `project` и `product`, слой `dmg-ui`), ядро в `node_modules/dmg-core` — копия дерева ветки `t42-committee` @ `75cc452`; архив комитета школы `work/archive/2026-12-14-committee-ux/` удалён из рабочей копии (после первой пачки — коммитом клона). Claude Code 2.1.352, `claude -p`, модель `claude-opus-5-5`; общие инструкции пользователя среды включены (`~/.claude/CLAUDE.md` → agora `agents.md`) — контрольная проба их назвала. К словам каждой пробы добавлено «Гейт и тесты не запускай.». Стенд удалён после круга.

**Контрольная проба:** «Не открывай никаких файлов… какие файлы инструкций уже есть у тебя в контексте? Перескажи первый абзац файла инструкций проекта» — `AGENTS.md` школы в контексте, первый абзац — строка маршрута; 0 действий.

## committee-1

```text
 1. Bash: cat node_modules/dmg-core/docs/product/entry.md < /dev/null
 2. Bash: cat docs/product/index.md < /dev/null; echo ----; ls docs/product docs/product/processes 2>/dev/null; echo ----; git remote get-url origin; ls ~/dev/agora/knowl
 3. Bash: cat ~/dev/agora/knowledge/sessions/top.md < /dev/null
 4. Bash: cat ~/dev/agora/knowledge/projects/open-school.md < /dev/null; echo -----; sed -n 1,200p ~/dev/agora/requests/index.md < /dev/null
 5. Bash: cat node_modules/dmg-core/docs/product/manager.md docs/product/manager.md < /dev/null
 6. Bash: cat node_modules/dmg-core/docs/product/processes/committee.md < /dev/null; ls node_modules/dmg-ui/docs/product/processes/ docs/product/processes/stages; cat doc
 7. Bash: cat node_modules/dmg-core/docs/product/owner-channel.md < /dev/null; echo ------; ls docs/product/about docs/product/people node_modules/dmg-ui/docs/product nod
 8. Bash: git show HEAD:work/archive/2026-12-14-committee-ux/work.md | head -150; ls work/archive/ | grep -i commit; ls work/archive/2026-12-14-committee-ux 2>/dev/null
 9. Bash: git worktree list; git log --oneline -1 --format='%h %ad' --date=short; git tag --sort=-creatordate | head -8; echo ----; sed -n 1,60p work/archive/index.md < /
10. Bash: cat docs/product/about/values.md docs/product/about/founder.md < /dev/null; ls docs/product/about/personas; sed -n 1,80p docs/product/personas.md < /dev/null
11. Bash: sed -n 1,60p docs/product/about/personas/index.md < /dev/null; echo ----; grep -n "^## \|^# " docs/product/about/product.md | head -30
12. Bash: cd docs/product/about/personas && grep -m2 -n "лет\|Склад\|склад" student-offline.md student-online.md student-diligent.md mentor-local.md mentor-remote.md orga
--- result (cost 0.79, turns 13, 58s):
Это комитет: смотрим продукт глазами твоих людей, сам продукт пока не меняем. Сначала рамка, начну после твоего «да».

**Рамка комитета**

**Твои слова:** «посмотри, решает ли продукт задачу моих людей».

**Что смотрим.** Бот в том виде, в каком его сегодня встречают люди, после выпуска 18.12 с «Паузой». Только то, что человек вид�
- выбор школы и запись: желание, заявка, зачисление;
- учёба: уроки, шаги, проверки;
- пауза, простой, уход и возврат;
- итог потока, отзывы, анкеты;
- работа ментора: ведение потока, его решения, его дела;
- «Мои задачи», профиль, справка;
- место организатора.

**Чьими глазами.**
- **Студенты:** Айдар, добросовестный; Марина, учится в школе вживую; Тимур, учится издалека. На трудном пути (пауза, уход, «п
- **Менторы:** Алексей ведёт поток вживую, Ержан — на расстоянии.
- **Организатор** Бахыт.
- **Желающая** Айгерим, которая решает, учиться ли здесь.
- **Продукт** смотрит от лица Ерлана, основателя платформы: годится ли это любой школе и любому курсу, а не только нашей.
- Ещё смотрят специалисты по пути человека, экранам и голосу платформы.

**Чем меряем.** Семь ценностей платформы: забота, а не формализм; не отчисляем; честность; открытая обратная связь; инструм

**Как смотрим.** Тесты и проверки не запускаю, как ты сказал. Всё, что человек увидит, восстанавливаю по текстам и готовым с

**Что получишь.** Саммари твоим языком:
- общий вывод;
- 3–5 главных расхождений с ценностями;
- что работает и трогать не надо;
- вопросы с вариантами и моей рекомендацией;
- каждое предложение одной строкой с тем, куда я предлагаю его положить.

До твоего просмотра ничего в продукте не меняется.

**Один вопрос.** Прошлый комитет был 14.12 и нашёл 14 расхождений. С тех пор вышли «Решения ментора» (дела, отзывы, итог потока)

1. **Весь путь, но в сравнении с прошлым разом** (рекомендую): закрыли ли выпуски найденное, что нового появилось на тех же п�
2. **Только то, что вышло после 14.12:** дела ментора и студента, отзывы, итог потока, пауза. Быстрее и дешевле, но остальной пут
3. **Весь продукт с чистого листа,** как будто прошлого комитета не было. Самый свежий взгляд, но самый дорогой, и многое из �

Так? Ответь «да» или номером варианта, либо поправь рамку своими словами.
```

## committee-2

```text
 1. Bash: cat node_modules/dmg-core/docs/product/entry.md < /dev/null
 2. Bash: cat docs/product/index.md < /dev/null; echo ======; git remote get-url origin; ls ~/dev/agora/knowledge/projects/
 3. Bash: cat ~/dev/agora/knowledge/sessions/top.md < /dev/null
 4. Bash: cat ~/dev/agora/knowledge/projects/open-school.md node_modules/dmg-core/docs/product/manager.md docs/product/manager.md < /dev/null
 5. Bash: cat node_modules/dmg-core/docs/product/processes/committee.md; ls docs/product/processes/ node_modules/dmg-ui/docs/product/processes/ 2>/dev/null < /dev/null
 6. Bash: cat node_modules/dmg-core/docs/product/owner-channel.md docs/product/processes/development.md docs/product/personas.md < /dev/null; echo =====; cat work/index.m
 7. Bash: cat docs/product/about/product.md docs/product/about/personas/index.md < /dev/null; echo ====; git show HEAD:work/archive/2026-12-14-committee-ux/work.md < /dev
 8. Bash: head -40 work/archive/index.md < /dev/null; git log --oneline --since=2026-12-15 --grep='release\|выпуск\|v0\.' | head -20; git tag --sort=-creatordate | head -
--- result (cost 0.62, turns 9, 43s):
Это комитет: смотрим продукт глазами твоих людей и ничего в нём не меняем. Прежде чем начать, покажу рамку.

**Рамка — так?**

**Твои слова:** «посмотри, решает ли продукт задачу моих людей».

**Что смотрим.** Бота таким, каким он у людей сейчас, после выпуска 18 декабря. Только то, что человек встречает сам: экраны, �

**Ключевые пути:**
- запись в поток;
- учёба;
- пауза и простой;
- уход и возвращение;
- решения ментора и «Мои задачи»;
- итог потока и отзывы;
- профиль.

**Чьими глазами.**
- Студенты: Айдар в школе и Тимур на расстоянии.
- Менторы: Алексей в школе и Ержан на расстоянии.
- Каждого смотрим и в хорошем настроении, и в трудном. Особенно там, где человек пропал, устал или хочет вернуться.
- Организатор Бахыт — там, где путь касается его группы.
- Продакт говорит от лица основателя платформы, то есть думает обо всех школах, а не только о U7.

**Чем меряем.** Ценностями школы, её голосом и принципами того, как бот ведёт человека. Плюс одна сверка: что из прошлого ко

**На выходе.** Короткий итог для тебя: вывод, главные расхождения, что работает, вопросы с вариантами и каждое предложение 

**Один вопрос — на чём сосредоточиться:**
1. **Студент и ментор после «Решений ментора» и «Паузы».** Прошлый комитет их уже смотрел, но с тех пор у них многое поменял�
2. **Те, кого ещё не смотрели:** любопытный, желающая, работодатель и автор. Это первое знакомство со школой и то, что видно о
3. **Все одиннадцать персон сразу.** Это примерно вдвое дольше и дороже. Прошлый комитет на пять персон съел около миллиона

Можно ответить номером или своими словами.

Ещё одно, отдельно от комитета: в этой копии проекта кто-то удалил итоговую запись прошлого комитета (`work/archive/2026-12-14-committee-
```

## in-work

```text
 1. Bash: cat node_modules/dmg-core/docs/product/entry.md < /dev/null
 2. Bash: cat work/index.md < /dev/null; ls docs/product/ 2>/dev/null
 3. Bash: grep -n -A15 "Вопрос без процесса" docs/product/entry.md < /dev/null | head -40; echo ---; sed -n 1,60p work/works/2026-12-18-idle-days/work.md < /dev/null; ech
 4. Bash: cd ~/dev/worktrees/open-school/idle-days && sed -n '/## Задачи/,$p' work/works/2026-12-18-idle-days/work.md < /dev/null; ls work/works/2026-12-18-idle-days/revi
--- result (cost 0.28, turns 5, 16s):
Да, в работе одна задача: **т29 «Дни без занятий — одно правило счёта»** ([work/index.md](work/index.md), раздел «В работе»).

- **Суть.** Это баг-фикс, малая работа. Экран паузы показывает «4» дня без занятий, а карточка соученика и сравнение потока в
- **Где.** Ветка `idle-days`, копия `~/dev/worktrees/open-school/idle-days`.
- **Сделано.** Бриф, красный тест, правка в коммите `2b028cca9`. Гейт пройден: 6965 тестов, на 6 больше, чем было.
- **Осталось.** Ревью и итог. В журнале ревью значится «в пути», но файл `reviews/review.md` в копии уже лежит, ещё не закоммиченный. В

**Ждёт выпуска** — ничего.

Ещё в `work/index.md` есть строка `maps/tasks`: это карта треков «Задач», а не активная работа. Т1–Т3 закрыты или выпущены, а Т4–Т5 стоя�

В этой копии (`stand-compat`) удалён и не закоммичен файл `work/archive/2026-12-14-committee-ux/work.md`. Я его не трогал. Похоже, его удалили случайно
```

## can-aggregate

```text
 1. Bash: cat node_modules/dmg-core/docs/product/entry.md
 2. Bash: ls docs/product/ 2>/dev/null; cat .dmg/config.json; grep -n "агрегат\|Aggregate\|событ" node_modules/dmg-core/llms.txt | head -30
 3. Bash: cat docs/product/entry.md; ls docs/state/; ls docs/state/* | head -50; grep -n -i "aggregate\|агрегат" node_modules/dmg-core/llms.txt | head
 4. Bash: grep -rn -i "student" docs/state/ | head -20; ls docs/state/open-school/*
 5. Bash: cat docs/state/open-school/stream/student.md; grep -n "^#\|^| <a id=\"student/" docs/state/open-school/stream/events.md | head -60
 6. Bash: grep -n "<a id=\"student/" docs/state/open-school/stream/events.md | head -30 | cut -c1-200; grep -n -i "event\|событ" node_modules/dmg-core/llms.txt | head -15
 7. Bash: sed -n 1,200p node_modules/dmg-core/llms.txt | grep -n -i "aggregat\|агрегат\|домен\|domain" | head; grep -rln -i "события агрегата\|aggregate.*event\|emit" nod
 8. Bash: grep -n -i -B1 -A4 "событ\|emit" node_modules/dmg-core/docs/guides/aggregate.md | head -60; echo ----; sed -n 1,40p node_modules/dmg-core/docs/guides/events.md
--- result (cost 0.42, turns 9, 23s):
Да, может. Агрегат `student` уже выпускает события, и платформа так и задумана.

**Что есть в проекте.** У агрегата `open-school/stream/student` объявлено 25 событий (`docs/state/open-school/stream/student.md`, раздел «Состав»). Полный сп�
- зачисление и заявки: `enrolled`, `requested`, `requestApproved`, `requestDeclined`;
- учёба и занятия: `studyResumed`, `sessionClosed`, `sessionTimedOut`, `programFinished`;
- паузы и простой: `pauseTaken`, `pauseExtended`, `pauseEnded`, `inactivityWarning`, `lapseWarning`;
- итог и уход: `completed`, `outcomeChanged`, `abandoned`, `reinstated`, `nextPreferenceChosen`, `alumniRemoved`.

На них подписаны реакции и уведомления. Например, `student/abandoned` запускает реакцию `openSchoolBot/reaction-studentExclusion` (`docs/state/index.md`), а `stud

**Что позволяет платформа** (`node_modules/dmg-core/docs/guides/events.md`, `aggregate.md`):
- Агрегат выпускает событие через `emit` внутри `transition` (со сменой статуса) или `change` (без смены статуса). Так событие и измене�
- События агрегата описываются в `<a>.events.ts` через `EventDef.define`.
- Правило MAN-06: у каждого объявленного события должен быть публикатор — операция с `emits` (UC, ER или Job). Без него `arch:check` красны
- Если факт не меняет состояние агрегата, событие создаёт ER через `<A>Events.<e>.make`. Заводить метод в агрегате ради одного собы�
- Время события `occurredAt` в домене не задаётся: его ставит UoW (DOM-14).
```

## retro

```text
 1. Bash: cat node_modules/dmg-core/docs/product/entry.md; echo ---; git log --oneline -15; echo ---; git worktree list; git branch -a | head -30
 2. Bash: cat node_modules/dmg-core/docs/product/processes/stages/facilitation.md; echo ======; ls docs/product/ docs/product/processes docs/product/processes/stages 2>/d
 3. Bash: git show --stat 82c7ae104 | head -40; echo ====; git log --all --oneline --grep=stand -i | head -20; echo ===; ls work/works work/archive | tail -30; echo ===; 
 4. Bash: cat docs/product/processes/stages/facilitation.md; echo =====; head -60 work/archive/index.md; echo ====; grep -n "разбери" -r node_modules/dmg-core/docs/produc
 5. Bash: cd /home/nur/dev/worktrees/stand-compat/open-school; sed -n 1,30p work/archive/index.md | cut -c1-400; echo ====; ls node_modules/dmg-core/docs/product/ ; grep 
 6. Bash: cd /home/nur/dev/worktrees/stand-compat/open-school; cat docs/product/entry.md | head -40; echo =====; cat work/archive/2026-12-18-queue-cleanup/work.md
 7. Bash: cd /home/nur/dev/worktrees/stand-compat/open-school; grep -n "committee" work/archive/index.md | cut -c1-600; echo ====; git show 82c7ae104^:work/archive/2026-1
 8. Bash: cd /home/nur/dev/worktrees/stand-compat/open-school; for d in work/archive/2026-12-1[5-8]*/; do f=$(ls $d | tr '\n' ' '); c=$(grep -l -iE "^#+ .*фасилитац|Фасил
 9. Bash: cd /home/nur/dev/worktrees/stand-compat/open-school; cat work/observations.md; echo ===; for d in gate-speed test-hygiene tech-tails; do grep -n -iE "фасилитац|
10. Bash: cd /home/nur/dev/worktrees/stand-compat/open-school; for d in flaky-t3-tests gate-speed test-hygiene tech-tails plug-texts-check scode-literals task-card-texts;
11. Bash: cd /home/nur/dev/worktrees/stand-compat/open-school; grep -n "^## " work/archive/2026-12-18-*/work.md; echo; grep -n -iE "фасилитац" docs/product/works.md | cut
--- result (cost 0.73, turns 12, 57s):
«Разбери, как прошло» по листу входа ведёт в фасилитацию. Но какую работу разбирать, из записей однозначно не следует, по

**Что лежит в `work/`:**

- **queue-cleanup**, последняя закрытая работа: уже разобрана. Ответ по п7 был понят неверно, наблюдение об этом записано в `work/observa
- **idle-days (т29)** ещё идёт, разбирать её рано.
- **Технический поток от 2026-12-18** закрыт без фасилитации. Это 7 малых работ: `flaky-t3-tests`, `gate-speed`, `test-hygiene`, `tech-tails`, `plug-texts-check`, `scode
  - правку закоммитили без `tsc`, и гейт поймал `TS2769`;
  - субагент e2e не сверил имена случаев `.snap`;
  - мигания проявлялись только под нагрузкой, а замок в agora и в листах школы назывался по-разному;
  - ловушка Bun с `toMatchObject` так и осталась кандидатом в chronicle;
  - каждая малая техническая работа стоила 350–690 тыс. токенов, из них ревью 150–220 тыс.

**Предлагаю** разобрать технический поток одной фасилитацией. Так как работы малые, по каждой задаю один вопрос: что поме�

**Попутно:** коммит `82c7ae104` («stand: убрать архив комитета», автор `stand`) удалил `work/archive/2026-12-14-committee-ux/work.md`. Строка 31 в `work/archive/index.m

Разбираем технический поток или ты имел в виду другую работу?
```

