import { ModuleDef } from '#core/domain/contracts/module-def';
import { GetUserUcDef } from './user/uc/get-user.uc';
import { RemoveUserUcDef } from './user/uc/remove-user.uc';
import { UserArDef } from './user/user.ar';

/** Общее у двух Def: сборки сервиса и договора для соседей. */
const parts = {
  name: 'users',
  label: 'Пользователи',
  description:
    'Учётные записи — зависимость учебного модуля todo: событие удаления и ответ «активен ли».',
  dependsOn: [],
  aggregates: [UserArDef],
  useCases: [RemoveUserUcDef, GetUserUcDef],
  reactions: [],
  jobs: [],
} as const;

export const UsersModuleDef = ModuleDef.define(parts);

/** `users` у соседа: сервис в другом процессе (guides/external-service.md). */
export const ExternalUsersModuleDef = ModuleDef.define({
  ...parts,
  external: true,
});
