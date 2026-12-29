import { type DomainError, ok, type Result } from 'dmg-core';
import { type ActionSteps, type DataOf, ScreenCode } from 'dmg-ui';
import { HelloScreenDef } from '../platform/hello.screen';

type Screen = typeof HelloScreenDef;

export class HelloScreenCode extends ScreenCode<Screen> {
  override readonly actions: Partial<ActionSteps<Screen>> = {
    close: { done: () => HelloScreenDef.exits.closed.with() },
  };

  override async load(): Promise<Result<DataOf<Screen>, DomainError>> {
    return ok({ greeting: 'Страница из модулей работает' });
  }
}
