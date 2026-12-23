import { CONTROLS, EDGE, NODE } from './kinds';
import { uniqueBy } from './unique-by';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

export type EntryVia = 'screen' | 'plug' | 'notification' | 'signal';

/** Место, где человек вызывает операцию: кнопка экрана, дела или сообщения, сигнал мессенджера. */
export interface Entry {
  readonly control: WebNode;
  readonly via: EntryVia;
  /** Где стоит кнопка: экран, дело, уведомление; у сигнала — приложение UI. */
  readonly host?: WebNode;
  readonly stories: readonly StoryEntry[];
}

export interface StoryEntry {
  readonly story: WebNode;
  readonly screen: WebNode;
  /** Экран включён в несколько сторис: какая из них вызывает операцию, граф не говорит. */
  readonly shared: boolean;
}

export function storiesOfScreen(g: WebGraph, screenId: string): StoryEntry[] {
  const screen = g.node(screenId);
  const stories = g
    .sources(screenId, EDGE.includes)
    .filter((node) => node.kind === NODE.story);
  return screen
    ? stories.map((story) => ({ story, screen, shared: stories.length > 1 }))
    : [];
}

/** Экраны, на которых показывают вклад: вклад → место ← экран. */
function screensOfPlug(g: WebGraph, plugId: string): WebNode[] {
  return g
    .targets(plugId, EDGE.plugs)
    .flatMap((socket) => g.sources(socket.id, EDGE.hosts))
    .filter((node) => node.kind === NODE.screen);
}

export function entryOf(g: WebGraph, control: WebNode): Entry {
  const host = control.parent ? g.node(control.parent) : undefined;
  if (host?.kind === NODE.plug) {
    const stories = screensOfPlug(g, host.id).flatMap((screen) =>
      storiesOfScreen(g, screen.id),
    );
    return {
      control,
      via: 'plug',
      host,
      stories: uniqueBy(stories, (s) => s.story.id),
    };
  }
  if (host?.kind === NODE.screen)
    return {
      control,
      via: 'screen',
      host,
      stories: storiesOfScreen(g, host.id),
    };
  return {
    control,
    via: control.kind === NODE.chatSignal ? 'signal' : 'notification',
    host,
    stories: [],
  };
}

export function entries(g: WebGraph, operationId: string): Entry[] {
  return g
    .sources(operationId, EDGE.invokes)
    .map((control) => entryOf(g, control));
}

/** Кнопки сторис: свои экраны и вклады, которые на них показывают. */
export function controlsOfStory(g: WebGraph, storyId: string): WebNode[] {
  const screens = g
    .targets(storyId, EDGE.includes)
    .filter((node) => node.kind === NODE.screen);
  const plugs = screens.flatMap((screen) =>
    g
      .targets(screen.id, EDGE.hosts)
      .flatMap((socket) => g.sources(socket.id, EDGE.plugs)),
  );
  return [...screens, ...uniqueBy(plugs, (p) => p.id)].flatMap((host) =>
    g.children(host.id).filter((node) => CONTROLS.includes(node.kind)),
  );
}

export function operationsOfStory(g: WebGraph, storyId: string): WebNode[] {
  return uniqueBy(
    controlsOfStory(g, storyId).flatMap((c) => g.targets(c.id, EDGE.invokes)),
    (op) => op.id,
  );
}
