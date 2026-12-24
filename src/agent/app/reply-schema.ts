import * as v from 'valibot';

const Call = v.object({
  id: v.string(),
  tool: v.string(),
  input: v.optional(v.unknown()),
});

/** Форма `AgentReply`: адаптер модели — чужой код, типам его веры нет. */
export const ReplySchema = v.variant('kind', [
  v.object({ kind: v.literal('text'), text: v.string() }),
  v.object({ kind: v.literal('calls'), calls: v.array(Call) }),
  v.object({ kind: v.literal('failed'), reason: v.string() }),
]);
