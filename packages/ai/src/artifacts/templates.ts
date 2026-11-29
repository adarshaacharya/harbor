import type { ArtifactDefinition } from '@omni/shared'

/**
 * Ready-made artifacts for the Library: starting points built from the same blocks a shop's own artifacts use. When
 * one is added, the AI fits it to the shop's own skill words (its window, its reasons) before the owner approves it.
 */
export const ARTIFACT_TEMPLATES: Record<string, { name: string; definition: ArtifactDefinition }> = {
  returns_and_exchanges: {
    name: 'Returns and exchanges',
    definition: {
      artifact: 'returns_and_exchanges',
      title: 'Return or exchange',
      opens_on: 'The customer wants to return, exchange or send back an item from an order',
      not_for: 'Cancelling an order that hasn’t been sent yet',
      done: 'Sorted in a few taps',
      channels: ['web', 'whatsapp', 'instagram', 'messenger'],
      steps: [
        { id: 'item', ask: 'Which item?', choices: 'order_items' },
        {
          id: 'reason',
          ask: 'What’s wrong with it?',
          choices: [
            { id: 'too_small', label: 'Too small' },
            { id: 'too_big', label: 'Too big' },
            { id: 'damaged', label: 'Damaged' },
            { id: 'not_as_shown', label: 'Not as shown' },
          ],
        },
        { id: 'window', policy_check: { sent_within_days: 7 } },
        {
          id: 'resolution',
          ask: 'How would you like it sorted?',
          choices: [
            { id: 'swap', label: 'Swap for another size', wants: 'exchange' },
            { id: 'replace', label: 'Replacement', wants: 'replace', when: { reason: 'damaged', window: 'pass' } },
            { id: 'refund', label: 'Money back', wants: 'refund', when: { reason: 'damaged' } },
          ],
        },
        { id: 'book', do: 'start_return', items: 'item', reason: 'reason', wants: 'resolution', window: 'window' },
      ],
    },
  },
}
