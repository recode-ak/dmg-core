# bash work/works/2026-12-28-service-pause/probes/monorepo-install.sh
# R-109: пакет из monorepo по git-тегу — внутренний пакет через file: и через workspace:* в пустом проекте. Работает во временном каталоге.
set -eo pipefail
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT; cd "$dir"
make() { # <имя> <запись зависимости>
  mkdir -p "svc-$1/platform/domain/src" "svc-$1/connect" "app-$1"
  echo '{"name":"svc","version":"1.0.0","private":true,"type":"module","workspaces":["platform/*"],"dependencies":{"@svc/domain":"'"$2"'"},"exports":{"./x":"./connect/x.ts"}}' > "svc-$1/package.json"
  echo '{"name":"@svc/domain","version":"0.0.0","type":"module","exports":{".":"./src/index.ts"}}' > "svc-$1/platform/domain/package.json"
  echo 'export const hi = "domain";' > "svc-$1/platform/domain/src/index.ts"
  echo 'export { hi } from "@svc/domain";' > "svc-$1/connect/x.ts"
  (cd "svc-$1" && git init -q && git add -A && git -c user.name=a -c user.email=a@a commit -qm x && git tag v1)
  echo '{"name":"app","private":true,"type":"module","dependencies":{"svc":"git+file://'"$dir/svc-$1"'#v1"}}' > "app-$1/package.json"
  echo 'import { hi } from "svc/x"; console.log("импорт:", hi);' > "app-$1/a.ts"
  echo "== $2"; (cd "app-$1" && timeout 25 bun install < /dev/null 2>&1 | grep -E 'installed|failed' && bun a.ts 2>&1 | tail -1) || echo 'не встал'
}
make file 'file:./platform/domain'
make ws 'workspace:*'
