import type {
  AgentTool,
  ToolCall,
  ToolResult,
  ToolSet,
} from '#core/agent/app/index';
import type { AppUser } from '../platform/kernel/app-user';

/** Тексты справки по темам — слова продукта. */
const TOPICS = {
  tasks: 'Задача создаётся открытой, выполняется и раз в сутки уходит в архив.',
  assignees:
    'Открытую задачу можно назначить другому активному пользователю; он увидит её среди назначенных.',
} as const;

const NAMES = Object.keys(TOPICS);

/**
 * Учебный пример своего набора агента: справка по темам. Открыт всем.
 * @see src/testing/example/agent/agent-example.assembly.test.ts
 */
export class AgentExampleHelpTools implements ToolSet<AppUser> {
  readonly name = 'help';

  open(): boolean {
    return true;
  }

  tools(): readonly AgentTool[] {
    return [
      {
        name: 'help_topic',
        description: 'Справка о том, как устроен список задач, по теме.',
        input: {
          type: 'object',
          properties: { topic: { type: 'string', enum: NAMES } },
          required: ['topic'],
        },
      },
    ];
  }

  async call({ input }: ToolCall<AppUser>): Promise<ToolResult> {
    const topic = (input as { topic?: unknown } | null | undefined)?.topic;
    if (typeof topic !== 'string' || !Object.hasOwn(TOPICS, topic)) {
      return {
        text: `Такой темы нет. Есть: ${NAMES.join(', ')}.`,
        refused: true,
      };
    }
    return { text: TOPICS[topic as keyof typeof TOPICS] };
  }
}
