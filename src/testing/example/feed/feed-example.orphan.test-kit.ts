// `bun --preload` для команды, что сама stdin не читает (`dmg-core feed`):
// stdin закрыт — запустивший тест умер, выходим, а не висим сиротой.
void (async () => {
  for await (const _ of Bun.stdin.stream());
  process.exit(1);
})();
