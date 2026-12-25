#!/usr/bin/env bash
# Копия продукта с этим пакетом: stand.sh <продукт> <каталог копии> <dmg-core.tgz>
# Продукт только читается: git archive и копия node_modules, подмена — в копии.
set -euo pipefail
src=$1 dst=$2 tgz=$3
mkdir "$dst" "$dst.pkg"
tar -xzf "$tgz" -C "$dst.pkg"
git -C "$src" archive HEAD | tar -x -C "$dst"
(cd "$src" && find . -name node_modules -prune -not -path './.git/*' -print0) |
  while IFS= read -r -d '' nm; do mkdir -p "$dst/$(dirname "$nm")"; cp -a "$src/$nm" "$dst/$nm"; done
find "$dst" -path '*/node_modules/dmg-core' -type d -print0 |
  while IFS= read -r -d '' d; do
    find "$d" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
    cp -a "$dst.pkg/package/." "$d/"
    echo "подменён: ${d#"$dst"/}"
  done
