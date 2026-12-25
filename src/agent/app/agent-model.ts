import type { JsonSchema } from '#core/kernel/schema/json-schema';

/** Инструмент, как его видит модель. */
export type AgentTool = {
  /** `/^[A-Za-z0-9_-]{1,128}$/`. */
  readonly name: string;
  readonly description: string;
  readonly input: JsonSchema;
};

export type AgentCall = {
  readonly id: string;
  readonly tool: string;
  readonly input: unknown;
};

export type AgentMessage =
  | { readonly role: 'user'; readonly text: string }
  | { readonly role: 'agent'; readonly text: string }
  | {
      readonly role: 'agent';
      readonly calls: readonly AgentCall[];
      /** Своё модели из ответа с вызовами — как пришло; до конца вопроса. */
      readonly carry?: unknown;
    }
  | {
      readonly role: 'tools';
      readonly results: readonly {
        readonly id: string;
        readonly text: string;
        readonly refused?: true;
      }[];
    };

export type AgentRequest = {
  readonly system: string;
  /**
   * `uuid` спросившего — для своего счёта продукта: поставщику модели его не
   * передавать.
   */
  readonly askedBy: string;
  readonly messages: readonly AgentMessage[];
  readonly tools: readonly AgentTool[];
};

/** Ответ модели. */
export type AgentReply =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'calls';
      readonly calls: readonly AgentCall[];
      readonly carry?: unknown;
    }
  | {
      readonly kind: 'failed';
      /**
       * Короткий код причины (`http_429`) из латиницы, цифр, `_ . -`, до 30
       * знаков. Иное в лог не пишется: в тексте ошибки бывает ключ.
       */
      readonly reason: string;
    };

/** Модель агента — порт продукта. */
export type AgentModel = {
  reply(request: AgentRequest, signal: AbortSignal): Promise<AgentReply>;
};
