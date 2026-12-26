// dmg-core/app — исполнение манифестов: UC/ER/Job по Def, модуль, UoW,
// шина событий, след операции. Импортируют прикладной слой и приложение.

export {
  type Cause,
  type RequestMeta,
  Trace,
  type TraceChannel,
  type TraceJson,
  type TraceLog,
  type TraceStamp,
} from '../kernel/trace/trace';
export { ApiApp } from './api-app/api-app';
export type { ModuleFactory } from './api-app/api-app.types';
export { type CommandTransport, ModuleApi } from './client/module-api';
export {
  type AppContext,
  type AppMode,
  type Clock,
  type Logger,
  type ModuleDeps,
  systemClock,
} from './context';
export type {
  DelegationClaim,
  DelegationRecord,
  DelegationStore,
} from './delegation/delegation.types';
export {
  DelegationCheck,
  type DelegationDenied,
} from './delegation/delegation-check';
export type { EventBus } from './events/event-bus';
export type {
  EnvelopeOf,
  EventEnvelope,
  PublishedEvent,
} from './events/event-envelope';
export { EventSubscriber } from './events/event-subscriber';
export type { TracedHandler } from './events/event-subscriber.types';
export { InProcEventBus } from './events/in-proc-event-bus';
export {
  DEFAULT_INBOX_CAPACITY,
  type Delivery,
  type Inbox,
  InProcInbox,
} from './events/inbox';
export { InProcOutbox, type Outbox } from './events/outbox';
export { type FacadeModule, ModuleFacade } from './facade/module-facade';
export { ModuleFacades, type RoutableFacade } from './facade/module-facades';
export type {
  Audience,
  EventFeed,
  Feed,
  FeedApi,
  FeedBatch,
  FeedCursor,
  FeedEntry,
  FeedPage,
  FeedReceipt,
  FeedRoute,
  FeedRoutes,
  FeedSource,
  FeedState,
  Outgoing,
  OutgoingMark,
  Published,
  Publisher,
  PublisherSign,
} from './feed/feed.types';
export { FeedError } from './feed/feed-error';
export { FeedOutbox } from './feed/feed-outbox';
export { FeedReader } from './feed/feed-reader';
export { FeedSender } from './feed/feed-sender';
export { FeedSourceError } from './feed/feed-source-error';
export { HttpFeed } from './feed/http-feed';
export { HttpFeedSource } from './feed/http-feed-source';
export { MemoryEventFeed } from './feed/memory-event-feed';
export { MemoryFeed } from './feed/memory-feed';
export { route } from './feed/route';
export { StoredOutbox } from './feed/stored-outbox';
export {
  InProcJobScheduler,
  type InProcJobSchedulerDeps,
} from './job/in-proc-job-scheduler';
export {
  JobFromDef,
  type JobReport,
  type JobRun,
} from './job/job-from-def';
export { type JobRunRepo, MemoryJobRunRepo } from './job/job-run-repo';
export { JobSchedulePlanner } from './job/job-schedule-planner';
export type { JobRunApi, JobScheduler } from './job/job-scheduler';
export { DEFAULT_START_DELAY_MS } from './job/scheduled-job-runner';
export {
  ConsoleLogger,
  type ConsoleLoggerOptions,
  type LogConsole,
  type LogLevel,
} from './logger/console-logger';
export {
  type AnyModuleFromDef,
  ModuleFromDef,
  type ModuleMap,
} from './module/module-from-def';
export {
  type AnyOperationDef,
  type CallsOf,
  OperationFromDef,
} from './operation/operation-from-def';
export type { FieldChange } from './oplog/field-diff';
export {
  DEFAULT_OPLOG_MAX_BYTES,
  DEFAULT_OPLOG_VALUE_MAX_BYTES,
  JsonlOperationLog,
  OPLOG_DAY_FILE,
  type TruncatedValue,
} from './oplog/jsonl-operation-log';
export { OperationLogFeed } from './oplog/operation-log-feed';
export {
  type OperationLogFilter,
  OperationLogFilterError,
  OperationLogReader,
} from './oplog/operation-log-reader';
export type {
  OperationLog,
  OperationRecord,
  RedactedChange,
  ValueDigest,
} from './oplog/operation-record';
export { type OperationCall, OperationRun } from './oplog/operation-run';
export {
  type ReactionEnvelopeOf,
  ReactionFromDef,
} from './reaction/reaction-from-def';
export { CommandEndpoint, type EndpointApi } from './remote/command-endpoint';
export { FeedEndpoint } from './remote/feed-endpoint';
export {
  HttpCommandTransport,
  type HttpCommandTransportSpec,
} from './remote/http-command-transport';
export { type ModuleClient, remoteModule } from './remote/remote-module';
export {
  DEFAULT_REPLAY_CAPACITY,
  DEFAULT_REPLAY_TTL_MS,
  InProcReplayStore,
  type ReplayClaim,
  type ReplayStore,
} from './replay/replay-store';
export { JsonFile } from './storage/json-file';
export { DeclaredSet, type ViolationHandler } from './uow/declared-set';
export { Lock } from './uow/lock';
export {
  type ModuleStore,
  type Repository,
  type StoredRecord,
  type StoredRepository,
  VersionConflict,
  type Versioned,
  VersionedRepository,
} from './uow/repository';
export {
  type AggregateWrite,
  type CommitError,
  type Committable,
  UnitOfWork,
  type UnitOfWorkContext,
} from './uow/unit-of-work';
export {
  type ParsedInputOf,
  type RawOutputOf,
  type UseCaseContextOf,
  UseCaseFromDef,
  type UseCaseSubjectOf,
} from './use-case/use-case-from-def';
