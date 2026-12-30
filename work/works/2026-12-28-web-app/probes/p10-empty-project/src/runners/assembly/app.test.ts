import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GuestCaller, UserCaller } from 'dmg-core';
import { Trace } from 'dmg-core/app';
import {
  AwaitingBus,
  expectErr,
  expectOk,
  MemoryLogger,
  TestWorld,
  testUuid,
} from 'dmg-core/testing';
import { App } from './app';

// Приложение целиком: окружение → контекст, резолвер Caller, запуск и
// остановка реакций. Порты подменены, данные — во временном каталоге.
// Сценарий через модули — на мире тестов (`TestWorld` из
// dmg-core/testing): мир строит это же приложение над своими портами.

const USER = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const PRINCIPAL = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const REQ = Trace.fromRequest({ requestId: 'r-1' });
const CLI = Trace.fromRequest({ requestId: 'r-2', channel: { name: 'cli' } });
const HTTP = Trace.fromRequest({ requestId: 'r-3', channel: { name: 'http' } });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'app-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function makeApp(): App {
  return new App(
    { mode: 'test', dataDir: dir },
    { bus: new AwaitingBus(), logger: new MemoryLogger() },
  );
}

describe('App.start', () => {
  it('повторный start() без остановки — исключение; после остановки — можно', async () => {
    const app = makeApp();
    const stop = app.start();
    expect(() => app.start()).toThrow();
    await stop();
    expect(() => app.start()).not.toThrow();
  });
});

describe('App.callers', () => {
  it('нет идентичности — GuestCaller на любом канале', async () => {
    expect(
      expectOk(await makeApp().callers.resolve(undefined, CLI)),
    ).toBeInstanceOf(GuestCaller);
  });

  it('модуля пользователей нет, канал cli — по uuid UserCaller без ролей', async () => {
    const caller = expectOk(await makeApp().callers.resolve(USER, CLI));

    expect(caller).toBeInstanceOf(UserCaller);
    expect(caller.toLog()).toEqual({ kind: 'user', subjectId: USER });
    expect(caller instanceof UserCaller && caller.user.hasRole('admin')).toBe(
      false,
    );
  });

  it('модуля пользователей нет, uuid не с канала cli — исключение конфигурации', async () => {
    const app = makeApp();
    for (const trace of [REQ, HTTP]) {
      await expect(app.callers.resolve(USER, trace)).rejects.toThrow(
        'Резолвер Caller: uuid принимается только с канала cli',
      );
    }
  });

  it('заявка на делегирование — DELEGATION_DENIED disabled, не UserCaller', async () => {
    const claim = {
      principalId: PRINCIPAL,
      actorId: USER,
      delegationId: 'd-1',
    };

    const res = await makeApp().callers.resolve(USER, CLI, claim);

    expect(expectErr(res, 'DELEGATION_DENIED').payload).toEqual({
      reason: 'disabled',
    });
  });
});

describe('App на мире тестов', () => {
  it('сборка встаёт в мир: start и stop — через мир, человек по ключу — Caller резолвера', async () => {
    const world = await TestWorld.create({
      app: (ports) => new App({ mode: 'test', dataDir: dir }, ports),
      persons: { olga: {} },
      start: (app) => app.start(),
      caller: async (app, uuid) =>
        expectOk(await app.callers.resolve(uuid, CLI)),
    });
    try {
      const olga = await world.as('olga');

      expect(olga.toLog()).toEqual({
        kind: 'user',
        subjectId: testUuid('olga'),
      });
      expect(() => world.app.start()).toThrow();
    } finally {
      await world.stop();
    }
    expect(() => world.app.start()).not.toThrow();
  });
});
