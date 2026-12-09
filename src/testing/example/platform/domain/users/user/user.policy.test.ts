import { describe, expect, it } from 'bun:test';
import { allowed } from '#core/index';
import type { ExampleUser } from '#core/testing/example/platform/kernel/app-user';
import { UserAr } from './user.ar';
import { UserPolicy } from './user.policy';

const SELF = '5e3d1c2b-7a6f-4e8d-b9c0-a1f2e3d4c5b6';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

/** Субъект — пользователь приложения (`ExampleUser`): роль одна, admin. */
const person = (uuid: string, admin = false): ExampleUser => ({
  uuid,
  hasRole: () => admin,
});

const ctx = {
  user: UserAr.restore({
    uuid: SELF,
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
    version: 0,
  }),
};

const { canView } = UserPolicy.rules;

describe('UserPolicy.canView', () => {
  it('сам пользователь — allowed', () => {
    expect(canView.evaluate(person(SELF), ctx)).toEqual(allowed);
  });

  it('администратор — allowed для чужой карточки', () => {
    expect(canView.evaluate(person(OTHER, true), ctx)).toEqual(allowed);
  });

  it('чужой без роли — denied правилом canView', () => {
    expect(canView.evaluate(person(OTHER), ctx)).toMatchObject({
      allowed: false,
      rule: 'canView',
    });
  });
});
