import { z } from 'zod'

/**
 * Quick checks on a customer's newest message, asked before (or instead of) the main model: does it need a
 * reply, should a person take it, is there anything worth remembering, and what is it about. The same wording
 * goes to Jev and to the chat model, so the eval compares the models and not the prompts.
 */
export const TRIAGE_INTENTS = {
  order: 'Placing, changing or confirming an order',
  price_or_stock: 'Asking a price, size, color, or whether a product is in stock',
  delivery: 'Where an order is, delivery time, area or tracking',
  complaint: 'A problem with an order or product, an exchange, refund or anger',
  thanks_or_ack: 'Only thanks, an acknowledgement, a goodbye or an emoji',
  spam: 'Advertising, a scam or a link unrelated to the shop',
  other: 'Anything else, like a greeting, payment methods, opening hours, or asking for a person',
} as const
export type TriageIntent = keyof typeof TRIAGE_INTENTS

export const triageInput = z.object({
  /** The chat's last few messages, oldest first; the last one is the customer's. */
  messages: z.array(z.object({ from: z.enum(['customer', 'shop']), text: z.string() })).min(1),
})
export type TriageInput = z.infer<typeof triageInput>

/** Yes/no answers as probabilities (a chat model's answers are 0 or 1), with what each check cost. */
export const triageResult = z.object({
  needsReply: z.number(),
  handover: z.number(),
  memorable: z.number(),
  intent: z.enum(Object.keys(TRIAGE_INTENTS) as [TriageIntent, ...TriageIntent[]]),
  intentConfidence: z.number().nullable(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  ms: z.number(),
})
export type TriageResult = z.infer<typeof triageResult>

export const TRIAGE_QUESTIONS = {
  needsReply: {
    instructions: 'The shop should send a reply to the customer’s newest message.',
    criteria: {
      true: 'The customer asks something, wants to order, confirms or answers something the shop asked, complains, greets, or otherwise expects an answer.',
      false:
        'The newest message only thanks, acknowledges, says goodbye or sends an emoji when nothing is pending, or it is spam, so no reply is needed.',
    },
  },
  handover: {
    instructions: 'A person from the shop, not the AI, should handle the customer’s newest message.',
    criteria: {
      true: 'The customer is angry or insulting, threatens a bad review, a report or legal action, demands their money back, disputes a payment, or asks to talk to a person or the owner.',
      false:
        'A normal question, an order, a mild problem like an exchange request, or a friendly message the AI can answer.',
    },
  },
  memorable: {
    instructions: 'The customer’s newest message tells a lasting fact about them worth remembering for future chats.',
    criteria: {
      true: 'The size, color or style they wear or like, their address or delivery area, their budget, an occasion, or a kind of product they want to buy.',
      false:
        'Only thanks, an acknowledgement, a greeting, delivery status, a complaint about one order, spam, or a general question with no personal detail.',
    },
  },
  intent: {
    instructions: 'What is the customer’s newest message mainly about?',
    criteria: TRIAGE_INTENTS,
  },
} as const

/** What both models see: the chat, newest last. */
export const triageState = (input: TriageInput) => ({
  shop: 'An online shop that sells through chat apps',
  chat: input.messages.map((m) => `${m.from === 'customer' ? 'Customer' : 'Shop'}: ${m.text}`),
})
