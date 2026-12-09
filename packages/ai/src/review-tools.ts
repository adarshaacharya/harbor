import { getDb, LOW_REVIEW, recordReview, searchProducts } from '@harbor/db'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

/**
 * The sales agent records a review when a customer rates what they bought (often after the "how did it go" follow-up):
 * the stars they gave and their own words, never the AI's. A low one goes to the owner on Today.
 */
export const recordReviewTool = createTool({
  id: 'record-review',
  description:
    'When the customer rates their order or a product (stars, or says how it was): save their review. Use their ' +
    'words as they wrote them. Thank them; if it was bad, say sorry and that the team will look into it.',
  inputSchema: z.object({
    rating: z.number().int().min(1).max(5).describe('Stars from 1 to 5, as they gave or clearly meant'),
    text: z.string().max(1000).optional().describe('What they wrote about it, word for word'),
    product: z.string().optional().describe('The product, if they named one; otherwise their latest order'),
  }),
  outputSchema: z.object({ ok: z.boolean(), low: z.boolean().optional(), error: z.string().optional() }),
  execute: async ({ rating, text, product }, context) => {
    if (context.requestContext?.get('test') === true) return { ok: true, low: rating <= LOW_REVIEW }
    const contactId = context.requestContext?.get('contactId')
    if (typeof contactId !== 'string') return { ok: false, error: 'Not in a customer chat' }
    const conversationId = context.requestContext?.get('conversationId')
    const [match] = product ? await searchProducts(getDb(), product, 1) : []
    await recordReview(getDb(), {
      contactId,
      conversationId: typeof conversationId === 'string' ? conversationId : null,
      rating,
      text,
      productId: match?.id,
    })
    return { ok: true, low: rating <= LOW_REVIEW }
  },
})
