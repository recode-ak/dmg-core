import { InProcEventBus } from '../app/events/in-proc-event-bus';
import { AwaitingBus } from './awaiting-bus';
import { eventBusContract } from './event-bus-contract';
import { MemoryBus, RecordingBus } from './memory-bus';
import { MemoryLogger } from './memory-logger';
import { SettlingBus } from './settling-bus';

const inProc = () => new InProcEventBus(new MemoryLogger());

eventBusContract({
  name: 'InProcEventBus',
  delivers: true,
  open: () => ({ bus: inProc() }),
}).describe();

eventBusContract({
  name: 'MemoryBus',
  delivers: true,
  open: () => {
    const bus = new MemoryBus();
    return { bus, published: bus.published };
  },
}).describe();

eventBusContract({
  name: 'AwaitingBus',
  delivers: true,
  open: () => {
    const bus = new AwaitingBus();
    return { bus, published: bus.published };
  },
}).describe();

eventBusContract({
  name: 'SettlingBus',
  delivers: true,
  open: () => ({ bus: new SettlingBus(inProc()) }),
}).describe();

eventBusContract({
  name: 'RecordingBus',
  delivers: false,
  open: () => {
    const bus = new RecordingBus();
    return { bus, published: bus.published };
  },
}).describe();
