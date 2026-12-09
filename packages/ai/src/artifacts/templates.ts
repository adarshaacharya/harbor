import type { ArtifactDefinition } from '@harbor/shared'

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
  cancel_order: {
    name: 'Cancel an order',
    definition: {
      artifact: 'cancel_order',
      title: 'Cancel an order',
      opens_on: 'The customer wants to cancel an order',
      not_for: 'Returning or exchanging something they already got',
      done: 'Done',
      channels: ['web', 'whatsapp', 'instagram', 'messenger', 'email'],
      steps: [
        { id: 'status', order_status: true },
        { id: 'sent', policy_check: { not_shipped: true } },
        {
          id: 'sure',
          ask: 'Cancel this order?',
          when: { sent: 'pass' },
          choices: [
            { id: 'cancel', label: 'Yes, cancel it' },
            { id: 'keep', label: 'No, keep it' },
          ],
        },
        {
          id: 'reason',
          ask: 'What made you change your mind?',
          when: { sure: 'cancel' },
          choices: [
            { id: 'mind', label: 'Changed my mind' },
            { id: 'wrong', label: 'Ordered the wrong one' },
            { id: 'slow', label: 'It takes too long' },
            { id: 'price', label: 'Found it cheaper' },
            { id: 'other', label: 'Something else' },
          ],
        },
        { id: 'cancel', do: 'cancel_order', reason: 'reason', when: { sure: 'cancel' } },
        { id: 'kept', show: 'Okay, your order stays as it is.', when: { sure: 'keep' } },
        {
          id: 'too_late',
          show: 'It’s already on its way, so it can’t be cancelled. You can return it once it arrives.',
          when: { sent: 'fail' },
        },
      ],
    },
  },
  track_order: {
    name: 'Track an order',
    definition: {
      artifact: 'track_order',
      title: 'Where’s my order',
      opens_on: 'The customer asks where their order is, when it will arrive, or for tracking',
      not_for: 'Changing the address or cancelling',
      channels: ['web', 'whatsapp', 'instagram', 'messenger', 'email'],
      steps: [
        { id: 'status', order_status: true },
        {
          id: 'next',
          ask: 'Anything else about it?',
          choices: [
            { id: 'fine', label: 'All good, thanks' },
            { id: 'late', label: 'It’s late' },
            { id: 'person', label: 'Talk to a person' },
          ],
        },
        { id: 'thanks', show: 'Glad to help!', when: { next: 'fine' } },
        {
          id: 'team',
          do: 'handover',
          note: 'Asked about their order’s delivery from the tracking card',
          when: { next: ['late', 'person'] },
        },
      ],
    },
  },
  size_guide: {
    name: 'Size guide',
    definition: {
      artifact: 'size_guide',
      title: 'Find your size',
      opens_on: 'The customer asks which size to take, or how something fits',
      channels: ['web', 'whatsapp', 'instagram', 'messenger', 'email'],
      steps: [
        {
          id: 'usual',
          ask: 'What size do you usually wear?',
          choices: [
            { id: 'xs', label: 'XS' },
            { id: 's', label: 'S' },
            { id: 'm', label: 'M' },
            { id: 'l', label: 'L' },
            { id: 'xl', label: 'XL' },
          ],
        },
        {
          id: 'fit',
          ask: 'How do you like it to fit?',
          choices: [
            { id: 'snug', label: 'Snug' },
            { id: 'regular', label: 'Regular' },
            { id: 'loose', label: 'Loose' },
          ],
        },
        { id: 'same', show: 'Take your usual size.', when: { fit: ['snug', 'regular'] } },
        { id: 'up', show: 'Take one size up from your usual.', when: { fit: 'loose' } },
      ],
    },
  },
  compare_products: {
    name: 'Compare products',
    definition: {
      artifact: 'compare_products',
      title: 'Compare',
      opens_on: 'The customer can’t choose between two or three products, or asks which one is better',
      not_for: 'Looking for products in the first place',
      channels: ['web', 'whatsapp', 'instagram', 'messenger', 'email'],
      steps: [
        {
          id: 'pick',
          compare: [
            { row: 'price', label: 'Price' },
            { row: 'stock', label: 'In stock' },
            { row: 'why', label: 'Good for' },
            { row: 'rating', label: 'Reviews' },
          ],
          pick: 'Pick this',
        },
        { id: 'size', ask: 'Which one?', choices: 'picked_variants' },
        { id: 'order', do: 'continue_chat', note: 'Take their order for what they picked' },
      ],
    },
  },
}
