import { currentShopId } from '@harbor/db'
import type { AnySpan, SpanOutputProcessor } from '@mastra/core/observability'

/** What kind of run a trace is, by the agent or workflow that started it; anything else is a helper call. */
const KINDS: Record<string, string> = {
  'sales-agent': 'live',
  'sales-draft': 'draft',
  'shop-assistant': 'owner',
  'routine-agent': 'routine',
  'run-routine': 'routine',
  'daily-upkeep': 'routine',
  'triage-jev': 'decisions',
  'triage-chat-model': 'decisions',
}

/**
 * Labels each trace for Studio's filters: a tag for the kind of run (`live`, `draft`, `owner`, `routine`,
 * `decisions`, `helper`), `test` for practice, Studio and eval runs, `eval` for experiments, and the shop it ran in
 * (`shopId` in its metadata), so one shop's traces can be picked out on an install with several. Root spans only:
 * tags belong there, and they carry the trace's filters.
 */
export class TraceLabels implements SpanOutputProcessor {
  readonly name = 'trace-labels'

  process(span?: AnySpan) {
    if (!span?.isRootSpan) return span
    const shopId = currentShopId()
    if (shopId && span.metadata?.shopId === undefined) span.metadata = { ...span.metadata, shopId }
    const tags = new Set(span.tags ?? [])
    tags.add(KINDS[span.entityId ?? ''] ?? 'helper')
    if (span.metadata?.test === true) tags.add('test')
    if (span.metadata?.experimentId) tags.add('eval')
    span.tags = [...tags]
    return span
  }

  async shutdown() {}
}
