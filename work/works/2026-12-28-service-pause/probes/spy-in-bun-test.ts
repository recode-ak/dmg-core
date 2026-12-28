// bun test ./work/works/2026-12-28-service-pause/probes/spy-in-bun-test.ts
// Подмена performance.now и fetch внутри bun test: не мешает ли прогону и снимается ли.
import { expect, spyOn, test } from 'bun:test';
test('часы и сеть теста', async () => {
  using _clock = spyOn(performance, 'now').mockImplementation(() => 7);
  using net = spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('срок', 'TimeoutError'));
  expect(performance.now()).toBe(7);
  await expect(fetch('http://h')).rejects.toThrow('срок');
  await Bun.sleep(20);
  expect(net).toHaveBeenCalledTimes(1);
});
test('после — настоящие', () => expect(performance.now()).not.toBe(7));
