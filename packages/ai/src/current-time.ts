import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'

/**
 * The date and time now, as a short note before a run's first model call (a transient Mastra signal: sent for that call
 * only, never saved). Kept out of the instructions on purpose: a prompt that changes every minute can't reuse the
 * provider's prompt cache, so every new question would pay full price for the whole prompt.
 */
export class CurrentTime implements Processor<'current-time'> {
  readonly id = 'current-time'
  readonly name = 'Current time'

  constructor(private readonly timezone: () => Promise<string>) {}

  async processInputStep({ sendSignal, stepNumber }: ProcessInputStepArgs) {
    // Once, before the first call: it's a note from us, but the model reads it as the owner speaking, so a repeat on
    // a later step (after a tool call) made it answer the note ("Noted — nothing further…").
    if (stepNumber > 0) return
    const timeZone = await this.timezone()
    const now = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone }).format(new Date())
    await sendSignal?.({
      type: 'reactive',
      tagName: 'current-time',
      contents: `It is ${now} (${timeZone}).`,
      transient: true,
    })
  }
}
