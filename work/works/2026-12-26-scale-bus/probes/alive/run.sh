# bash run.sh [ускорение] [часть имени случая]; RULE=strict|bracket|form|none
# Настоящий FeedReader в копии репо с правкой reader.patch: копия — во временном каталоге.
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(git -C "$HERE" rev-parse --show-toplevel); D=$(mktemp -d)
git clone -q -s "$ROOT" "$D/r" && cd "$D/r" && git checkout -q "${REV:-63a2789}" && ln -s "$ROOT/node_modules" node_modules && git apply "$HERE/reader.patch"
P=work/works/2026-12-26-scale-bus/probes/alive; mkdir -p $P && cp "$HERE"/*.ts $P/
bun $P/run.ts "${1:-4}" "${2:-}"; rm -rf "$D"
