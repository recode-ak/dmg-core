import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { AggregateDef } from '../../domain/aggregate/aggregate-def';
import { AppDef } from '../../domain/contracts/app-def';
import { ModuleDef } from '../../domain/contracts/module-def';
import { BaseEntityFields, F } from '../../kernel/fields/fields';
import { domainGraph } from './domain-provider.fixture';

// Метки полей (D-125) уходят в граф ключами JSON Schema на узле поля.

function vaultState() {
  const VaultArDef = AggregateDef.define({
    name: 'vault',
    label: 'Хранилище',
    description: 'Агрегат с тремя видами меток.',
    state: v.object({
      ...BaseEntityFields,
      nick: F.string('Ник'),
      phone: F.sensitive(F.string('Телефон')),
      token: F.secret(F.string('Токен')),
      sent: F.service(F.int('Отправлено')),
    }),
    events: {},
    errors: {},
  });
  const app = AppDef.define({
    name: 'vault-app',
    label: 'Приложение',
    description: 'Одно хранилище.',
    modules: [
      ModuleDef.define({
        name: 'vault',
        label: 'Хранилище',
        description: 'Модуль с агрегатом.',
        dependsOn: [],
        aggregates: [VaultArDef],
        useCases: [],
        reactions: [],
        jobs: [],
      }),
    ],
  });
  return domainGraph(app).node('vault-app/vault/vault')?.props.state as {
    properties: Record<string, Record<string, unknown>>;
  };
}

describe('DomainProvider: метки полей в props.state', () => {
  it('service, sensitive и secret — булевы ключи на своём поле', () => {
    const { properties } = vaultState();
    expect(properties.sent).toMatchObject({ service: true });
    expect(properties.phone).toMatchObject({ sensitive: true });
    expect(properties.token).toMatchObject({ secret: true, sensitive: true });
  });
});
