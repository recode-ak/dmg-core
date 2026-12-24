# Запуск: bash optional-peer.sh <пустой каталог> — пакет с необязательной библиотекой в продукте без агента.
set -eu
cd "$1"; mkdir -p pkg plain
cat > pkg/package.json <<'J'
{"name":"probe-pkg","version":"1.0.0","type":"module","exports":{".":"./index.ts","./agent/anthropic":"./anthropic.ts"},"peerDependencies":{"@anthropic-ai/sdk":"^1.25.0"},"peerDependenciesMeta":{"@anthropic-ai/sdk":{"optional":true}}}
J
echo 'export const a = 1;' > pkg/index.ts
echo 'import Anthropic from "@anthropic-ai/sdk"; export const make = (k: string) => new Anthropic({ apiKey: k });' > pkg/anthropic.ts
echo '{"name":"plain","type":"module","dependencies":{"probe-pkg":"file:../pkg"},"devDependencies":{"typescript":"^7.0.2"}}' > plain/package.json
echo 'import { a } from "probe-pkg"; console.log(a);' > plain/main.ts
echo '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","strict":true,"noEmit":true,"allowImportingTsExtensions":true,"types":[]},"files":["main.ts"]}' > plain/tsconfig.json
cd plain; timeout 90 bun install < /dev/null
[ ! -e node_modules/@anthropic-ai ] && echo "библиотека не поставлена"
bun main.ts; node_modules/.bin/tsc -p . && echo "tsc чистый"
