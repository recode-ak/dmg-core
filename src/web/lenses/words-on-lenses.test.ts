import { expect, test } from 'bun:test';
import { WebGraph } from '../graph/web-graph';
import type { NodeProps, WebNode } from '../graph/web-graph.types';
import { library } from '../library.test-kit';
import type { View } from './lens.types';
import { lensesFor } from './lenses';

const measure = (text: string, px: number): number => text.length * px * 0.45;

function view(g: WebGraph, lensId: string, id = '', offset = 0): View {
  const lens = lensesFor(g).find((l) => l.id === lensId);
  if (!lens) throw new Error(`Нет взгляда ${lensId}`);
  const ctx = { g, measure, dev: false, expanded: new Set<string>(), offset };
  return lens.build(ctx, id);
}
const node = (
  id: string,
  kind: string,
  label: string,
  props: NodeProps = {},
): WebNode => ({ id, kind, label, description: '', props });

const club = new WebGraph({
  app: { name: 'club', version: '1' },
  providers: [],
  nodes: [
    node('m', 'module', 'Клуб'),
    { ...node('m/seat', 'aggregate', 'Место'), parent: 'm' },
    {
      ...node('m/take', 'useCase', 'Занять место', {
        type: 'command',
        callers: ['user'],
        policy: { op: 'rule', label: 'Член клуба' },
      }),
      parent: 'm',
    },
    {
      ...node('m/ban', 'useCase', 'Отобрать место', {
        type: 'command',
        callers: ['user'],
        policy: { op: 'rule', label: 'Модератор' },
      }),
      parent: 'm',
    },
    {
      ...node('m/check', 'job', 'Проверить места', {
        schedule: { kind: 'dailyAt', hour: 21, minute: 0 },
      }),
      parent: 'm',
    },
    { ...node('m/soon', 'event', 'Место скоро закроется'), parent: 'm' },
    node('ui', 'uiModule', 'Клуб'),
    { ...node('ui/hall', 'screen', 'Зал'), parent: 'ui' },
    { ...node('ui/hall/take', 'action', 'Сесть'), parent: 'ui/hall' },
    { ...node('ui/soon', 'notification', '⏳ Место скоро закроется!') },
  ],
  edges: [
    { from: 'm/take', kind: 'touches', to: 'm/seat' },
    { from: 'm/ban', kind: 'touches', to: 'm/seat' },
    { from: 'm/check', kind: 'touches', to: 'm/seat' },
    { from: 'm/check', kind: 'emits', to: 'm/soon' },
    { from: 'ui/hall/take', kind: 'invokes', to: 'm/take' },
    { from: 'ui/soon', kind: 'notifiedBy', to: 'm/soon' },
  ],
});

test('кто меняет: роль и кнопка подписаны, просмотр не считается изменением', () => {
  const { scene, brief } = view(club, 'changes', 'm/seat');
  const sub = (key: string) => scene.nodes.find((n) => n.key === key)?.sub;
  expect(sub('m/take')).toBe('член клуба · кнопка «Сесть»');
  expect(sub('m/ban')).toBe('модератор · без кнопки');
  expect(brief.lead).toContain('меняют только люди: 2 способами');
  expect(brief.lead).not.toContain('0 сценариях');
  expect(brief.lead).toContain('Ещё 1 проверка');
});

test('кому что можно: действие без кнопки помечено', () => {
  const { scene } = view(club, 'rights');
  const loose = scene.nodes.filter((n) => n.loose).map((n) => n.id);
  expect(loose).toEqual(['m/ban']);
});

test('по расписанию: час зрителя на рисунке, UTC — на панели', () => {
  const { brief } = view(club, 'schedule', '', 5 * 60);
  const text = JSON.stringify(brief).replaceAll('\u00a0', ' ');
  expect(text).toContain('Каждый день в 02:00');
  expect(text).toContain('в коде: 21:00 UTC');
});

test('повод, совпавший с названием сообщения, не повторяется', () => {
  const rows = view(club, 'schedule').brief.sections.flatMap((s) => s.items);
  const row = rows.find((r) => r.text.includes('⏳'));
  expect(row).toBeDefined();
  expect(row?.note).toBeUndefined();
});

test('начальных состояний граф не знает: сказано только о переходах', () => {
  const { scene } = view(library(), 'states', 'lib/loan/loan');
  const said = JSON.stringify(scene);
  expect(said).toContain('сюда не ведёт ни один переход');
  expect(said).not.toContain('начинают');
});
