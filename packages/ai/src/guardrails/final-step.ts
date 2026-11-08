import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'

/**
 * Mastra's "ensure a final response" pattern: on the agent's last step it gets a short note to stop calling tools
 * and answer, so a run never ends on a tool call with no reply. Sent as a signal (an added message), not by editing
 * the system prompt, which keeps the provider's prompt cache valid. The tag only ever means "answer now without
 * tools", so a customer typing a fake one can't make the agent do anything else.
 */
export class FinalStepReminder implements Processor<'final-step'> {
  readonly id = 'final-step'
  readonly name = 'Final step reminder'

  constructor(private readonly maxSteps: number) {}

  async processInputStep({ stepNumber, sendSignal }: ProcessInputStepArgs) {
    if (stepNumber !== this.maxSteps - 1) return
    await sendSignal?.({
      type: 'reactive',
      tagName: 'final-step',
      contents:
        'This is your last step. Do not call any more tools. Reply to the customer now with what you have; if something is still unknown, say a teammate will follow up.',
      attributes: { step: stepNumber + 1, of: this.maxSteps },
    })
  }
}
