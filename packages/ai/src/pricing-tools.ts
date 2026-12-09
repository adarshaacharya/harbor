import { getDb, PriceSuggestionError, suggestPrice } from '@harbor/db'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

/**
 * A new price for one product option, waiting for the owner on the Products page (Palisade's repricing cards). It is
 * never applied by the AI: the owner applies or dismisses it.
 */
const suggestPriceTool = createTool({
  id: 'suggest-price',
  description:
    'Suggest a new price for one product option (variantId from stock-levels or the shop’s data), with why in facts ' +
    '(what a competitor charges and since when, how it sold). It waits on the Products page for the owner to apply ' +
    'or dismiss; it never changes the price itself. Never below what the option costs the shop.',
  inputSchema: z.object({
    variantId: z.uuid(),
    price: z.number().positive().max(10_000_000),
    reason: z.string().trim().min(5).max(300),
  }),
  execute: async (input, context) => {
    const routineId = context.requestContext?.get('routineId')
    try {
      await suggestPrice(getDb(), { ...input, routineId: typeof routineId === 'string' ? routineId : null })
    } catch (err) {
      if (err instanceof PriceSuggestionError) return { ok: false, error: err.message }
      throw err
    }
    const actions = context.requestContext?.get('actions') as { kind: string; detail: string }[] | undefined
    actions?.push({ kind: 'suggested', detail: `Price: ${input.reason.slice(0, 60)}` })
    return { ok: true, done: 'Waiting for the owner on the Products page.', link: '/products' }
  },
})

/** Suggesting prices: for routines. */
export const pricingTools = { suggestPrice: suggestPriceTool }
