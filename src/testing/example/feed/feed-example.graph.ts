import type { GraphApp } from '#core/graph/domain/graph-app.types';
import { FeedExampleAppDef } from './feed-example.app';

/** Вход `dmg-core graph` приложения-читателя. */
export const FeedExampleGraph: GraphApp = { def: FeedExampleAppDef };

export default FeedExampleGraph;
