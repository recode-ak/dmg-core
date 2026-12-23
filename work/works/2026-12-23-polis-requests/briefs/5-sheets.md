# Бриф Ф5, часть первая. Листы (К15, «к сведению»)

**Назначение:** образец права по ответу соседа в гайде операции, записи обсуждения и наблюдения, строка листа test-designer. Без кода. D-170, `CHANGELOG.md` и проба подъёма — вторая часть фазы.

## Заказ

1. Агент с вопросом «праву нужен ответ другого модуля, и так у нескольких операций» находит в гайде образец с общей функцией и фразу про базовый класс (К15).
2. Отложенное и замеченное работой записано: обсуждение, наблюдения, лист test-designer.
3. DISC-16 снят: `F.day` есть.

## Что сделано

- `docs/guides/use-case.md` § 3, «Право по ответу соседа у нескольких операций»; ссылка на него из пункта про API-07.
- `docs/roadmap/discussion.md`: DISC-107 (шаг ядра), 108 (дыра API-07), 109 (`mutate`, D-143), 110 (DOC-16), 111 (слова отказа), 112 (серии долга); DISC-16 снят.
- `work/observations.md`: 6 новых строк keeper; случаи к строкам «тест случая…» (плюс специалист test-designer) и «машинный разбор свободного текста».
- `docs/product/people/test-designer.md`, «На что смотришь»: данные различают то, что различает код.

## Сдача

**Отступления:**
- DISC-110: заказ формулировал «сдача узнаётся по началу строки»; по коду (`HANDOVER_RE`) она узнаётся в любом месте строки — запись называет это, а «только начало строки» стоит в «Открыто» с оговоркой, что случай из заявки оно не отсекает.

**Проверки:**
- проба образца (копия `git archive` от `1c82b3f`): функция и две операции, включённые в модуль `todo`, — `tsc` чисто, `biome lint` чисто, `ArchChecker.of(ExampleArch).check()` — пусто, `arch-checker.test.ts` — 18 зелёных; вызов чужим при активном владельце — `ACCESS_DENIED`, при неактивном — успех; без `biome-ignore` — API-07;
- базовый класс `TaskAccessUc<D extends AnyUseCaseDef>` там же — `tsc`: TS2344 «Type 'TaskAccess' does not satisfy the constraint 'RuleContextOf<D["policy"]>'», TS2416 «Property 'load' in type 'TaskAccessUc<D>' is not assignable to the same property in base type», TS2322 (ответ `this.call` — `OutputOf<CallsOf<D>>`, а не ответ соседа), TS2345 «Argument of type 'UseCaseDef<{ readonly name: "getUser"; …' is not assignable to parameter of type 'CallsOf<D>'»;
- DISC-111: четыре текста получены `IssueText.of`;
- `bun src/cli/main.ts docs --check` — нарушений нет;
- `bun run docs:covers --strict` — красный на листах прежних фаз (`concepts/errors`, `concepts/layers`, `concepts/manifests`, `guides/errors`, `guides/layer-access`, `guides/layer-code`, `guides/project`, `guides/state`, `reference/oplog`); эта часть кода не меняла;
- `bun run check` — 4739 pass, 0 fail; первый прогон при load average 31 (рядом `mutate` другого проекта) дал 14 падений по таймаутам, повтор зелёный.

**Места правки** (поиски):
- `grep -rn 'DISC-16\b' docs src work/observations.md llms.txt README.md CHANGELOG.md` после снятия — пусто; остались записи этой работы (история);
- `grep -n 'DOC-16\|API-07\|mutate.*описани' docs/roadmap/{discussion,debt}.md` — похожие: DISC-90 (DOC-16 и малая работа — другое), долг CODE-01 (плагины по суффиксу `*.uc.ts` — другое);
- `grep -n 'API-07' docs/reference` — правило и `errors-result.md` не менялись.

**Пробелы:**
- К15 свежей сессией на копии polis не проверен — приёмка Ф5;
- DISC-108, 111, 112 по [очередям](../../../../docs/product/queues.md) ближе к долгу (известно, каким должно быть), записаны в обсуждение по плану работы.

## Часть 2

**Заказ:** D-170 с «Уточнено», `CHANGELOG.md`, листы, отставшие от кода, одна копия пределов снимка, сверка «Что сломано» по `docs/product`. Без кода.

**Сделано:**
- `docs/decisions.md`: D-170; «Уточнено D-170» — у D-84, D-99, D-119, D-121, D-122, D-124, D-126, D-165. D-86 и D-143 работа не меняла.
- `CHANGELOG.md`, «Готовится». Заголовок версии и `package.json` — коммит релиза.
- `docs:covers`: прочитаны против `git diff v0.30.0..HEAD -- src` и верны без правки, отмечены `verified: 58e1fea` — `concepts/{errors,layers,manifests}`, `guides/{errors,layer-access,layer-code,layer-review,project}`, `reference/{docs-format,graph,oplog,state}`.
- Пределы снимка — полный перечень в `reference/state.md`, в `reference/testing.md` § 3 ссылка.
- «Что сломано» против п. 1 `RELEASING.md` (`git diff v0.30.0..HEAD -- docs/product` — `queues.md` и `people/test-designer.md`): ушедших заголовков и якорей нет, пределы не менялись, изменена форма листа долга нового проекта — в D-170 (ARC-12, «Подъём», п. 5).

**Отступления:**
- заказ называл DOM-12 на `v.isoDate` новым красным — это не так: правило `v0.30.0` уже краснит `v.isoDate` (проверено `biome` со старым плагином), сменился только текст; в D-170 так и записано.

**Проверки:**
- `bun src/cli/main.ts docs --check` — нарушений нет;
- `bun run docs:covers --strict` — предупреждений нет;
- `bun run check` — зелёный, 4805 тестов;
- команда поиска uuid с заглавными из «Подъёма» — проверена на файле с обоими написаниями.

**Пробелы:** находки пробы подъёма (`reviews/upgrade-probe.md`) в «Подъём» и числа страниц не внесены — внесёт координатор.
