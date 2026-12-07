import { describe, expect, it } from 'bun:test';
import { StateDocs } from '#core/graph/index';
import { ExampleAppDef } from './platform/domain/example.app';
import { ScreenProvider } from './screen/screen-provider';
import { TasksScreenDef } from './screen/tasks.screen';

// Образец расширения: гайд `graph-extension.md` ссылается на `docs()` экрана —
// объявление проходит проверку `docs gen`, экран получает свою страницу.
describe('ScreenProvider.docs(): образец порта docs', () => {
  it('дерево состояния с поставщиком экрана: у экрана страница с его связями', () => {
    const files = new StateDocs({
      def: ExampleAppDef,
      providers: [new ScreenProvider(ExampleAppDef, [TasksScreenDef])],
    }).files();
    const screen = files.find(
      (file) => file.path === 'example-ui/tasks/index.md',
    );
    expect(screen?.text).toContain(TasksScreenDef.description);
    expect(screen?.text).toContain('../../example/todo/listTasks.md');
  });
});
