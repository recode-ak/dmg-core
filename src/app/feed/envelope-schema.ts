import * as v from 'valibot';

const Text = v.pipe(v.string(), v.nonEmpty());

/** Конверт соседа; поля события разбираются по его Def отдельно. */
export const EnvelopeSchema = v.object({
  name: Text,
  payload: v.unknown(),
  eventId: Text,
  occurredAt: v.number(),
  aggregateId: v.string(),
  cause: v.variant('kind', [
    v.object({
      kind: v.literal('request'),
      requestId: v.string(),
      generated: v.optional(v.literal(true)),
    }),
    v.object({ kind: v.literal('event'), eventId: v.string() }),
    v.object({ kind: v.literal('job'), job: v.string(), runId: v.string() }),
  ]),
  correlationId: v.string(),
});
