import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import type { AnyEventDef } from '#core/domain/events/event-def';
import type { OperationRef } from '#core/kernel/caller/caller';
import type { DomainError } from '#core/kernel/errors/error';
import type { Result } from '#core/kernel/result/result';
import type { Timestamp } from '#core/kernel/time/timestamp';
import type { EventEnvelope } from '../events/event-envelope';
import type { JobReport } from '../job/job-from-def';
import type { JsonFile } from '../storage/json-file';

/** Кому событие: всем читателям или одному приложению по имени. */
export type Audience = 'all' | { readonly app: string };

/** Место в ленте: номер — целое ≥ 1 — и `eventId` события под ним. */
export type FeedCursor = { readonly seq: number; readonly eventId: string };

/** Издатель на странице: запуск и отметка, растущая с каждым сигналом. */
export type PublisherSign = { readonly run: string; readonly mark: number };

/** Ответ ленты читателю. */
export type FeedPage =
  | {
      readonly kind: 'page';
      /** Конверт — `unknown`: читатель разбирает его схемой договора. */
      readonly events: readonly { seq: number; envelope: unknown }[];
      /** `after` следующего запроса; `null` — лента пуста. */
      readonly next: FeedCursor | null;
      /** Есть у шины; лента одного издателя его не даёт. */
      readonly publisher?: PublisherSign;
    }
  /** Такого места в ленте нет; `head` — её конец. */
  | {
      readonly kind: 'lost';
      readonly head: FeedCursor | null;
      readonly publisher?: PublisherSign;
    };

/**
 * Порт читателя. Нет `after` — первое подключение: пустая страница, `next` —
 * конец ленты. `after = null` — «было пусто»: всё с начала.
 * @see dmg-core/testing `eventFeedContract`
 */
export type FeedSource = {
  read(app: string, after?: FeedCursor | null): Promise<FeedPage>;
};

export type FeedEntry = {
  readonly envelope: EventEnvelope;
  readonly to: Audience;
};

/**
 * Порт издателя: партия — целиком или никак. `append` отвечает или бросает за
 * секунды: за ним ждут публикации в свою шину. Текст исключения уходит в лог —
 * значений полей в нём быть не должно.
 */
export type EventFeed = FeedSource & {
  append(entries: readonly FeedEntry[]): Promise<void>;
};

/** Партия издателя шине. */
export type FeedBatch = {
  /** Запуск процесса-отправителя. */
  readonly run: string;
  readonly events: readonly {
    /** Имя издателя; в партии — одно. */
    readonly from: string;
    readonly envelope: EventEnvelope;
    readonly to: Audience;
  }[];
  /** Отправитель уходит сам. */
  readonly bye?: true;
};

/** Ответ шины на партию: отказанное по одному, прочее принято. */
export type FeedReceipt = {
  readonly refused: readonly {
    readonly eventId: string;
    /** Значений полей события здесь нет. */
    readonly reason: string;
  }[];
};

/**
 * Порт шины: журнал, общий для всех издателей. Партия пишется целиком или
 * никак, повтор `eventId` не удваивается; любая партия — отметка «издатель жив».
 * @see dmg-core/testing `feedContract`
 */
export type Feed = {
  /** `app` — кто шлёт; отказ всей партии — `FeedError`. */
  send(app: string, batch: FeedBatch): Promise<FeedReceipt>;
  /** События одного издателя; молчащий — `FeedError('unavailable')`. */
  from(publisher: string): FeedSource;
};

/** Кто когда писал и читал шину. */
export type FeedState = {
  readonly publishers: readonly {
    readonly name: string;
    readonly at: Timestamp;
    /** Нет поля — на связи. */
    readonly absent?: 'stopped' | 'silent';
  }[];
  /** `at` — с точностью до минуты. */
  readonly readers: readonly {
    readonly name: string;
    readonly at: Timestamp;
  }[];
};

/** Какое событие и кому отдаёт издатель; собирается `route`. */
export type FeedRoute = {
  readonly event: AnyEventDef;
  /** `null` — никому: записи нет. */
  readonly to: 'all' | ((envelope: EventEnvelope) => Audience | null);
};

/** Объявление издателя: чьи события отдаются и кому. */
export type FeedRoutes = {
  readonly modules: readonly AnyModuleDef[];
  readonly routes: readonly FeedRoute[];
};

/** Исход отправки события. */
export type OutgoingMark = {
  readonly eventId: string;
  /** `sent` — принято; `own` — наружу не идёт; `refused` — отдать нельзя. */
  readonly status: 'sent' | 'own' | 'refused';
  /** Почему; значений полей события здесь быть не должно — только имена и коды. */
  readonly reason?: string;
};

/**
 * Что база или файл исходящих отдаёт шине; на нём стоит отправитель. Текст
 * исключения уходит в лог: значений полей в нём быть не должно.
 */
export type Outgoing = {
  /** Чьи события лежат. */
  readonly modules: readonly AnyModuleDef[];
  /** Какие из них отдаются наружу; нет — никакие. */
  readonly outgoing: FeedRoutes | undefined;
  /** Ждущие отправки, по номеру, не больше `limit`. */
  pending(limit: number): Promise<readonly EventEnvelope[]>;
  /** Меняет только ждущие: первая отметка остаётся; незнакомый id — молча. */
  mark(marks: readonly OutgoingMark[]): Promise<void>;
  /**
   * Отказанное — снова ждать, на прежнем месте; без `eventId` — все
   * отказанные. Сколько вернулось.
   */
  resend(eventId?: string): Promise<number>;
  /** `oldest` — `occurredAt` первого по номеру из ждущих. */
  state(): Promise<{ new: number; refused: number; oldest?: Timestamp }>;
};

/** Что читателю ленты нужно от приложения; `ApiApp` им и является. */
export type FeedApi = {
  /** Def модулей приложения в порядке сборки. */
  readonly defs: readonly AnyModuleDef[];
  /** Реакции на событие в порядке сборки модулей. */
  reactionsTo(event: string): readonly OperationRef[];
  /** Одна реакция мимо `Inbox`: пройденное помнит вызывающий. */
  react(
    reaction: OperationRef,
    envelope: EventEnvelope,
  ): Promise<Result<void, DomainError>>;
};

/** Что отдаёт пакет сервиса приложению-читателю. */
export type Published = {
  readonly name: string;
  /** Договоры издателя (`external: true`). */
  readonly modules: readonly AnyModuleDef[];
  /** Лента одного издателя; нет — читатель берёт `from(name)` у шины. */
  readonly source?: FeedSource;
};

/** Издатель у читателя: что отдал сервис плюс своё приложения. */
export type Publisher = Published & {
  /** Своя шина издателя, например встроенная; нет — шина читателя. */
  readonly feed?: Feed;
  /** Файл закладки: свой у каждого издателя. */
  readonly progress: Pick<JsonFile, 'read' | 'write'>;
  /**
   * Приводит своё к состоянию издателя — задание приложения; чистое — `Ok` и
   * `failed` = 0.
   */
  readonly resync: () => Promise<
    Result<JobReport, DomainError> | Result<void, DomainError>
  >;
};
