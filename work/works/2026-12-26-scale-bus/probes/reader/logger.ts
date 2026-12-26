// Логгер читателя бросает: издатель молчит.
import { kit, FeedError } from './kit';
const { FeedReader } = await import(`${process.env.REPO}/src/app/feed/feed-reader.ts`);
const w = kit.world(); const boom = () => { throw new Error('логгер'); };
const logger = { debug: boom, info: boom, warn: boom, error: boom };
const source = { read: async () => { throw new FeedError('unavailable', 'молчит'); } };
const spec = kit.publisher(source, { read: async () => ({ cursor: null }), write: async () => {} });
process.on('exit', (c) => console.log('код процесса', c));
const r = new FeedReader({ app: 'school', api: w.api, context: { ...w.app, logger }, publishers: [spec] });
r.start(); await Bun.sleep(500); console.log('читатель жив');
