import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import * as v from 'valibot';
import { UseCaseDef } from '#core/domain/contracts/use-case-def';
import { UserCaller } from '#core/kernel/caller/caller';
import type { DomainError } from '#core/kernel/errors/error';
import { F } from '#core/kernel/fields/fields';
import { ok, type Result } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import { CreateTaskUcDef } from '#core/testing/example/platform/domain/todo/contract';
import {
  expectErr,
  expectOk,
  testAppContext,
  testUuid,
} from '#core/testing/index';
import { CommandReplay } from './command-replay';
import type { ReplayStore } from './replay-store';

const TRACE = Trace.fromRequest({ requestId: 'r-1' });
const MARINA = testUuid(1);

/** Отсев с подсмотренным `claim` и счётчиком исполнений. */
function replaying(input: v.GenericSchema) {
  const def = UseCaseDef.define({ ...CreateTaskUcDef, input });
  const { app } = testAppContext();
  const claimed: string[] = [];
  const store: ReplayStore = {
    claim: (key, sent) => {
      claimed.push(sent);
      return app.replay.claim(key, sent);
    },
    complete: app.replay.complete.bind(app.replay),
    release: app.replay.release.bind(app.replay),
  };
  const replay = new CommandReplay('todo', { ...app, replay: store });
  const runs = { count: 0 };
  const send = (sent: object, uuid = MARINA) =>
    replay.run(
      def,
      { uc: 'createTask', input: sent as never },
      new UserCaller({ uuid }),
      TRACE,
      async (): Promise<Result<{ n: number }, DomainError>> => {
        runs.count += 1;
        return ok({ n: runs.count });
      },
    );
  return { send, claimed, runs };
}

/** `sha256:<hex>` от ключа записи и канонического входа. */
function fingerprint(input: object, uuid = MARINA): string {
  const key = JSON.stringify(['todo', 'user', uuid, 'r-1']);
  const sent = JSON.stringify({ input, uc: 'createTask' });
  return `sha256:${createHash('sha256').update(`${key}\n${sent}`).digest('hex')}`;
}

const personal = v.object({ text: F.sensitive(v.string()), n: v.number() });

describe('CommandReplay: вход с меткой', () => {
  test('в claim — отпечаток ключа и входа, текста нет', async () => {
    const { send, claimed } = replaying(personal);
    await send({ text: 'тайна', n: 1 });
    expect(claimed).toEqual([fingerprint({ n: 1, text: 'тайна' })]);
  });

  test('тот же вход, и в другом порядке ключей, — сохранённый ответ', async () => {
    const { send, runs } = replaying(personal);
    expectOk(await send({ text: 'тайна', n: 1 }));
    expect(expectOk(await send({ n: 1, text: 'тайна' }))).toEqual({ n: 1 });
    expect(runs.count).toBe(1);
  });

  test('другой текст — REQUEST_CONFLICT input', async () => {
    const { send } = replaying(personal);
    await send({ text: 'тайна', n: 1 });
    const res = await send({ text: 'другая', n: 1 });
    expect(expectErr(res, 'REQUEST_CONFLICT').payload).toEqual({
      requestId: 'r-1',
      reason: 'input',
    });
  });

  test('одинаковый вход двух людей — разные отпечатки', async () => {
    const { send, claimed } = replaying(personal);
    await send({ text: 'тайна', n: 1 });
    await send({ text: 'тайна', n: 1 }, testUuid(2));
    expect(claimed[1]).toBe(fingerprint({ n: 1, text: 'тайна' }, testUuid(2)));
    expect(claimed[1]).not.toBe(claimed[0]);
  });

  test.each([
    ['F.secret', v.object({ text: F.secret(v.string()) })],
    ['неразбираемый вид', v.object({ text: v.lazy(() => v.string()) })],
  ])('%s во входе — тоже отпечаток', async (_, input) => {
    const { send, claimed } = replaying(input);
    await send({ text: 'тайна' });
    expect(claimed).toEqual([fingerprint({ text: 'тайна' })]);
  });

  test('без метки — прежний канонический JSON', async () => {
    const { send, claimed } = replaying(
      v.object({ title: v.string(), n: v.number() }),
    );
    await send({ title: 'Хлеб', n: 1 });
    expect(claimed).toEqual([
      '{"input":{"n":1,"title":"Хлеб"},"uc":"createTask"}',
    ]);
  });
});
