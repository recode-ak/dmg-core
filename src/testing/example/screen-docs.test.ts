import { describe, expect, it } from 'bun:test';
import { ExampleAppDef } from './platform/domain/example.app';
import { ScreenProvider } from './screen/screen-provider';
import { TasksScreenDef } from './screen/tasks.screen';

// Образец расширения: гайд `graph-extension.md` ссылается на `docs()` экрана,
// поэтому образец объявляет раскладку вида так, как предписывает порт.
describe('ScreenProvider.docs(): образец порта docs', () => {
  it('вид screen объявлен страницей и входит в kinds() поставщика', () => {
    const provider = new ScreenProvider(ExampleAppDef, [TasksScreenDef]);
    const kinds = provider.kinds().nodes.map((spec) => spec.kind);
    const screen = provider.docs().find((item) => item.kind === 'screen');
    expect(screen).toBeDefined();
    expect(screen?.layout ?? 'page').toBe('page');
    for (const item of provider.docs()) expect(kinds).toContain(item.kind);
  });
});
