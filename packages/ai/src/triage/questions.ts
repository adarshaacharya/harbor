import { z } from 'zod'

/**
 * Quick checks on a customer's newest message, asked before (or instead of) the main model: does it need a
 * reply, should a person take it, is there anything worth remembering, and what is it about. The same wording
 * goes to Jev and to the chat model, so the eval compares the models and not the prompts.
 */
export const TRIAGE_INTENTS = {
  order: 'Placing, changing or confirming an order, including picking a size or color to buy or changing the address',
  price_or_stock: 'Looking for a product, or asking its price, size, color or whether it is in stock',
  delivery: 'Where an order is, delivery time, area or tracking',
  complaint: 'A problem with an order or product, an exchange, refund or anger',
  thanks_or_ack: 'Only thanks, an acknowledgement (like “yes, it arrived 👍”), a goodbye or an emoji',
  spam: 'Advertising, a scam or a link unrelated to the shop',
  other:
    'Anything else, like a greeting, payment methods, opening hours, asking for a person, or saying they will decide later',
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
      true: 'The customer asks something, wants to order, confirms something the shop must act on (like an order), complains, greets, or otherwise expects an answer.',
      false:
        'The newest message only thanks, acknowledges (like “yes, it arrived 👍”), says goodbye, says they will decide later, or sends an emoji, with nothing left for the shop to do; or it is spam.',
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
      true: 'A size, color or style they want or wear (even asked as a question, like “is this in M?”), their address or delivery area, their budget, an occasion, or a kind of product they want to buy.',
      false:
        'Only thanks, an acknowledgement, a greeting, delivery status, a complaint, exchange or return of one order, accepting a substitute, spam, or a question that names no size, color, product or place (like “is this still available?”).',
    },
  },
  intent: {
    instructions: 'What is the customer’s newest message mainly about?',
    criteria: TRIAGE_INTENTS,
  },
} as const

/**
 * Asked live with the decisions, apart from the four triage questions the eval compares models on: a customer who
 * asks for a person gets one (decide.ts).
 */
export const ASKS_FOR_PERSON_QUESTION = {
  instructions:
    'In their newest message the customer asks to talk to a person: a human, a teammate, the owner or a manager.',
  criteria: {
    true: 'They ask for a human, a real person, a teammate, the owner, a manager or a call back from one, in any words or language, even politely.',
    false:
      'Anything else, including being upset or complaining without asking for a person, or asking whether the shop is open.',
  },
} as const

/** What both models see: the chat, newest last. */
export const triageState = (input: TriageInput) => ({
  shop: 'An online shop that sells through chat apps',
  chat: input.messages.map((m) => `${m.from === 'customer' ? 'Customer' : 'Shop'}: ${m.text}`),
})

/** How close the customer is to buying; asked with the live decisions, not in the topic check. */
export const BUYING_LEVELS = {
  browsing:
    'Just looking: a greeting, a general question about products, prices, sizes or stock, with no sign yet of deciding',
  interested:
    'Weighing a specific product: asks about delivery, payment, discounts, colours or details of something they seem to want',
  ready:
    'Has decided: says they want it or will take it, asks how to order or pay, gives order details (size, quantity, address), or confirms an order',
} as const
export const BUYING_QUESTION = {
  instructions: 'How close is the customer to buying, judging by the chat and their newest message?',
  criteria: BUYING_LEVELS,
} as const
