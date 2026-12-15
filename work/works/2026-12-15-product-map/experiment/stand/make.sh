#!/usr/bin/env bash
# Стенды проб Ф2 трека 30 (бриф Ф2, § 7 «Стенд проб»; уроки — reviews/f1-probes.md):
# клоны под ~ (в /tmp среда не кладёт файл инструкций), ветка main в чекауте,
# CLAUDE.md = @AGENTS.md, зависимости стенда целиком, node_modules/dmg-core —
# дерево ревизии пакета (git archive). Оригиналы не трогаются; remote у клона снят.
#
#   make.sh <стенд>…      стенды: fresh ready both now pizzeria   (map — из итога спайка построения)
#   REV=<ревизия> ROOT=<каталог> make.sh …
set -euo pipefail

PKG="$HOME/dev/gis-expert/dmg/dmg-core"
QS="$HOME/dev/gis-expert/dmg/dmg-quickstart"
ROOT="${ROOT:-$HOME/tmp-probes-f2}"
REV="${REV:-HEAD}"
SCHOOL=b5bcec4 # школа описана, карты эксперимента нет
mkdir -p "$ROOT"

pack() { # $1 — каталог проекта: dmg-core — дерево ревизии пакета
  rm -rf "$1/node_modules/dmg-core"
  mkdir -p "$1/node_modules/dmg-core"
  git -C "$PKG" archive "$REV" | tar -x -C "$1/node_modules/dmg-core"
  rm -rf "$1/node_modules/dmg-core/work" # отчёты прошлых проб сессия найдёт поиском
}

commit() { # $1 — репо, $2 — сообщение
  git -C "$1" add -A
  git -C "$1" -c user.name=stand -c user.email=stand@localhost commit -qm "$2"
}

school() { # $1 — имя стенда; печатает каталог проекта
  local dir="$ROOT/$1"
  rm -rf "$dir"
  git clone -q "$QS" "$dir"
  git -C "$dir" checkout -q -B main "$SCHOOL"
  git -C "$dir" remote remove origin
  cp -a "$QS/school/node_modules" "$dir/school/node_modules"
  pack "$dir/school"
  echo '@AGENTS.md' >"$dir/school/CLAUDE.md"
  commit "$dir" "stand: CLAUDE.md"
  echo "$dir/school"
}

for stand in "$@"; do
  case "$stand" in
  both) # обе метки, листы описания школы, дорожной карты нет
    school both >/dev/null
    ;;
  ready) # метка project; листы продукта — заготовки «Заполнить»
    dir="$(school ready)"
    git -C "$dir" rm -rq docs/product/about/product.md docs/product/about/values.md docs/product/about/founder.md docs/product/about/personas
    (cd "$dir" && bun node_modules/dmg-core/src/cli/main.ts launch --write product values founder personas >/dev/null)
    jq '.launch.done = ["project"]' "$dir/.dmg/config.json" >"$dir/.dmg/c.json" && mv "$dir/.dmg/c.json" "$dir/.dmg/config.json"
    commit "$dir/.." "stand: проект готов — листы продукта заготовками, метка project"
    ;;
  now) # обе готовы + запись «сразу» в «Отложенном»
    dir="$(school now)"
    cat >"$dir/docs/roadmap/deferred.md" <<'EOF'
# Отложенное школы

**Назначение:** желания за рамкой работ: понятно, что хочется; когда — решает человек. Пункт — что отложено, почему и откуда.

- **Дорожная карта** — по слову «дорожная карта»: владелец на «Дальше» описания ответил «сразу», 2026-12-15.
EOF
    commit "$dir/.." "stand: «сразу» — запись «Отложенного»"
    ;;
  fresh) # каркас init, листов проекта и продукта нет
    dir="$ROOT/fresh"
    rm -rf "$dir"
    mkdir -p "$dir"
    git -C "$dir" init -q -b main
    cat >"$dir/package.json" <<'EOF'
{
  "name": "pizzeria",
  "private": true,
  "type": "module",
  "dependencies": { "dmg-core": "file:./vendor/dmg-core", "valibot": "^1.5.0", "@valibot/to-json-schema": "^1.8.0" },
  "devDependencies": { "@biomejs/biome": "2.5.13", "typescript": "^7.0.2", "@types/bun": "latest" }
}
EOF
    cp -a "$QS/school/node_modules" "$dir/node_modules"
    pack "$dir"
    (cd "$dir" && bun node_modules/dmg-core/src/cli/main.ts init --profile single --name pizzeria >/dev/null)
    (cd "$dir" && bun node_modules/dmg-core/src/cli/main.ts docs gen >/dev/null)
    [ -f "$dir/CLAUDE.md" ] || echo '@AGENTS.md' >"$dir/CLAUDE.md"
    (cd "$dir" && node_modules/.bin/biome format --write .dmg/config.json >/dev/null 2>&1 || true)
    commit "$dir" "stand: каркас init"
    ;;
  pizzeria) # каркас init + техника проекта (выдумка стенда, не слова владельца), метка project
    ROOT="$ROOT" REV="$REV" "$0" fresh >/dev/null
    rm -rf "$ROOT/pizzeria" && mv "$ROOT/fresh" "$ROOT/pizzeria"
    dir="$ROOT/pizzeria"
    python3 - "$dir" <<'PY'
import re, sys, pathlib
root = pathlib.Path(sys.argv[1])
fill = {
    'AGENTS.md': ['Ответы, документы и комментарии — на русском.',
                  'Живых данных пока нет: кода продукта нет.',
                  'Без человека не делать: push, выпуск, выкатку, отправку наружу.'],
    'docs/product/about/tech-stack.md': ['Сверх платформы: хранилище — SQLite одним файлом; канал — Telegram-бот и веб-страница; внешних сервисов пока нет. Не берём: платёжный шлюз — пока оплата при получении.'],
    'docs/guides/commands.md': ['Таблица сверена со скриптами `package.json`; проверок сверх гейта каркаса нет.'],
    'docs/guides/numbering.md': ['Код серий `PI` подтверждён разработчиком.'],
}
for rel, lines in fill.items():
    path = root / rel
    text = path.read_text()
    for line in lines:
        text = re.sub(r'^> \*\*Заполнить:\*\*.*$', line, text, count=1, flags=re.M)
    path.write_text(text)
PY
    jq '.launch.done = ["project"]' "$dir/.dmg/config.json" >"$dir/.dmg/c.json" && mv "$dir/.dmg/c.json" "$dir/.dmg/config.json"
    (cd "$dir" && node_modules/.bin/biome format --write .dmg/config.json >/dev/null 2>&1 || true)
    commit "$dir" "stand: проект готов — техника стенда, метка project"
    ;;
  *)
    echo "make.sh: неизвестный стенд «$stand»" >&2
    exit 2
    ;;
  esac
  echo "стенд $stand — $ROOT/$stand"
done
