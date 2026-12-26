// Тестовые хелперы фреймворка DMG: dmg-core/testing.

export {
  MemoryTasks,
  OWNER,
  T0,
  TASK,
  TASK_2,
  taskRow,
} from '../app/app.fixture';
export { Monorepo } from '../arch/monorepo.fixture';
export type {
  FixtureManifest,
  FixtureSection,
} from '../arch/monorepo.fixture.types';
export { TEST_NOW, testAppContext } from './app-context';
export { AwaitingBus } from './awaiting-bus';
export {
  type EventBusHandle,
  type EventBusKit,
  type EventBusScenario,
  eventBusContract,
} from './event-bus-contract';
export {
  type EventFeedHandle,
  type EventFeedKit,
  type EventFeedScenario,
  eventFeedContract,
} from './event-feed-contract';
export { ExampleArch } from './example/example.arch';
export { ExampleGraph } from './example/example.graph';
export { ExampleAppDef } from './example/platform/domain/example.app';
export { expectErr, expectOk } from './expect-result';
export {
  type FeedHandle,
  type FeedKit,
  type FeedScenario,
  feedContract,
} from './feed-contract';
export { MemoryBus, RecordingBus } from './memory-bus';
export { type LogRecord, MemoryLogger } from './memory-logger';
export { MemoryOperationLog } from './memory-operation-log';
export {
  type MemoryAr,
  MemoryRepo,
  type MemorySnapshot,
} from './memory-repo';
export {
  expectIdempotentReaction,
  type ReactionIdempotencySpec,
} from './reaction-idempotency';
export {
  type ContractRepo,
  RepoContract,
  type RepoContractKit,
  type RepoQuery,
  type RepoScenario,
} from './repo-contract';
export {
  ScriptedAgentModel,
  type ScriptedReply,
} from './scripted-agent-model';
export { SettlingBus } from './settling-bus';
export { type StubCall, StubFacade } from './stub-facade';
export { TempDir, useTempDir } from './temp-dir';
export { testEnvelope } from './test-envelope';
export { TEST_TRACE, testTrace } from './test-trace';
export { testUuid } from './test-uuid';
export {
  TestWorld,
  type WorldPerson,
  type WorldPorts,
  type WorldSpec,
  type WorldTimeExpr,
  type WorldWaiter,
} from './test-world';
