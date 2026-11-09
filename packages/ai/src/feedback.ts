/**
 * A teammate's judgement of something the AI did, kept as Mastra feedback on that run's trace, next to its scores:
 * the developer view (Studio) shows, for any reply, what the owner thought of it. Never fails the action it comes
 * from: feedback is a record, not a step.
 */
export async function recordFeedback(feedback: {
  traceId: string | null | undefined
  /** What was judged, e.g. `draft`, `approval`, `review`. */
  type: string
  /** 1 good, 0 bad, in between for partly (a draft edited before it was sent). */
  value: number
  comment?: string
}) {
  if (!feedback.traceId) return
  // Lazy: the package entry imports the modules that record feedback.
  const { getMastra } = await import('./index.ts')
  const observability = getMastra().observability as {
    addFeedback?: (args: {
      traceId: string
      feedback: { feedbackSource: string; feedbackType: string; value: number; comment?: string }
    }) => Promise<void>
  }
  await observability
    .addFeedback?.({
      traceId: feedback.traceId,
      feedback: {
        feedbackSource: 'owner',
        feedbackType: feedback.type,
        value: feedback.value,
        ...(feedback.comment ? { comment: feedback.comment } : {}),
      },
    })
    .catch((err: unknown) => console.warn('[feedback] not recorded:', err instanceof Error ? err.message : err))
}
