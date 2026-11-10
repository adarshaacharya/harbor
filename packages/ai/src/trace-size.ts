import type { AnySpan, SpanOutputProcessor } from '@mastra/core/observability'

/** Above this, a processor step's saved input or output is replaced by a note of its size. */
const KEEP_UP_TO = 4_000

const sizeOf = (value: unknown) => {
  try {
    return JSON.stringify(value)?.length ?? 0
  } catch {
    return 0
  }
}

/**
 * Keeps traces small for self-hosted shops: processor steps (the reply guard, memory, limits) each saved a full copy
 * of the conversation, about half of all trace storage. A large input or output becomes a note of its size; the
 * step's name, timing, outcome and error stay. The Why? inspector and Try it read agent, model and tool spans, not
 * these.
 */
export class TraceSize implements SpanOutputProcessor {
  readonly name = 'trace-size'

  process(span?: AnySpan) {
    if (span?.type !== 'processor_run') return span
    const input = sizeOf(span.input)
    if (input > KEEP_UP_TO) span.input = { trimmed: `${input} characters` } as never
    const output = sizeOf(span.output)
    if (output > KEEP_UP_TO) span.output = { trimmed: `${output} characters` } as never
    return span
  }

  async shutdown() {}
}
