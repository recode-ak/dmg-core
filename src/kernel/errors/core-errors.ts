import * as v from 'valibot';
import { ErrorDef } from './error-def';

/** Проблемы валидации входа и выхода. */
export const Issues = v.object({
  issues: v.pipe(
    v.array(
      v.object({
        path: v.pipe(v.string(), v.description('Путь к полю')),
        message: v.pipe(v.string(), v.description('Описание проблемы')),
      }),
    ),
    v.description('Проблемы валидации'),
  ),
});

/**
 * Базовые ошибки ядра: подмешиваются к `errors` каждого UC.
 * Новый код, после которого дело может быть записано, — только вида `internal`:
 * приложение на прежнем ядре прочтёт любой другой как отказ.
 */
export const CoreErrors = ErrorDef.define('', {
  UNAUTHORIZED: {
    kind: 'unauthorized',
    label: 'Вызов не разрешён',
    description: 'Действие недоступно.',
    payload: v.object({
      callerKind: v.pipe(v.string(), v.description('Вид вызывающего')),
      reason: v.optional(
        v.pipe(
          v.picklist(['personal', 'readOnly']),
          v.description('Сужение для заместителя, по которому отказано'),
        ),
      ),
    }),
  },
  DELEGATION_DENIED: {
    kind: 'unauthorized',
    label: 'Делегирование не принято',
    description:
      'Заявка на работу за другого не прошла проверку: запись не найдена или пара не совпала, срок истёк, делегирование отозвано или не подключено в приложении.',
    payload: v.object({
      reason: v.pipe(
        v.picklist(['invalid', 'expired', 'revoked', 'disabled']),
        v.description(
          'Недействительна, истекла, отозвана или делегирование не подключено',
        ),
      ),
    }),
  },
  INPUT_VALIDATION: {
    kind: 'validation',
    label: 'Некорректные данные',
    description: 'Данные не приняты. Что исправить в каждом поле — в `issues`.',
    payload: Issues,
  },
  ACCESS_DENIED: {
    kind: 'access',
    label: 'Доступ запрещён',
    description:
      'Тому, кто вызвал операцию, это действие не разрешено. Причина — в `denyMessage`.',
    payload: v.object({
      rule: v.pipe(v.string(), v.description('Отказавшее правило')),
      denyMessage: v.pipe(v.string(), v.description('Причина отказа')),
    }),
  },
  OUTPUT_VALIDATION: {
    kind: 'internal',
    label: 'Некорректный ответ',
    description: 'Выход операции не прошёл схему — баг реализации.',
    payload: Issues,
  },
  VERSION_CONFLICT: {
    kind: 'conflict',
    label: 'Данные изменились',
    description:
      'Запись изменили — параллельно с операцией или после того, как клиент её видел; повторите операцию с актуальными данными.',
    payload: v.object({
      aggregate: v.pipe(v.string(), v.description('Агрегат')),
      uuid: v.pipe(v.string(), v.description('Идентификатор записи')),
    }),
  },
  OPERATION_NOT_FOUND: {
    kind: 'not_found',
    label: 'Операция не найдена',
    description:
      'По адресу транспорта нет модуля или в модуле нет UC с именем из команды; обычно — расхождение версий клиента и сервиса.',
    payload: v.object({
      module: v.pipe(v.string(), v.description('Адрес модуля')),
      uc: v.pipe(v.string(), v.description('Имя UC из команды')),
    }),
  },
  REQUEST_CONFLICT: {
    kind: 'conflict',
    label: 'Запрос уже принят',
    description:
      'Команда с этим `requestId` от того же вызывающего уже есть: `input` — с другим входом (нужен новый `requestId`), `in_progress` — первый запрос ещё исполняется (повторите позже), `executed` — запрос уже исполнен, ответ с секретом не сохраняется (повторять не нужно, клиент берёт актуальное состояние).',
    payload: v.object({
      requestId: v.pipe(v.string(), v.description('Id запроса клиента')),
      reason: v.pipe(
        v.picklist(['input', 'in_progress', 'executed']),
        v.description(
          'Другой вход, первый запрос ещё исполняется или запрос уже исполнен, ответ не хранится',
        ),
      ),
    }),
  },
  SERVICE_UNAVAILABLE: {
    kind: 'internal',
    label: 'Сервис недоступен',
    description:
      'Другое приложение не ответило или сбоит. Дело могло не начаться, а могло и исполниться — отказ этого не говорит; повторите позже.',
    payload: v.object({
      service: v.pipe(v.string(), v.description('Внешний модуль')),
    }),
  },
  SERVICE_REFUSED: {
    kind: 'conflict',
    label: 'Сейчас это сделать нельзя',
    description:
      'Другое приложение отказало, а это приложение такого отказа не знает: обычно оно отстало от сервиса. Сделано ли это раньше, отказ не говорит. Исходный код отказа — в `code`.',
    payload: v.object({
      service: v.pipe(v.string(), v.description('Внешний модуль')),
      code: v.pipe(
        v.string(),
        v.description('Код отказа, как его назвал сервис'),
      ),
    }),
  },
  SERVER_INTERNAL: {
    kind: 'internal',
    label: 'Произошёл сбой',
    description:
      'Непредвиденный сбой. Дело могло не начаться, а могло и исполниться — ошибка этого не говорит; подробности — в логе.',
  },
});

export type CoreError = ReturnType<
  (typeof CoreErrors)[keyof typeof CoreErrors]['make']
>;
