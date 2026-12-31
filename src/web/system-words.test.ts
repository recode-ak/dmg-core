import { expect, test } from 'bun:test';
import { processLine } from './client/system/words';

test.each([
  [[], 'web'],
  [[80], 'web, порт 80'],
  [[80, 443], 'web, порты 80, 443'],
])('процесс и его порты: %j', (ports, line) => {
  expect(processLine('web', ports)).toBe(line);
});
