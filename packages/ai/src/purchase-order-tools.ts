import { draftPurchaseOrder, getDb, PurchaseOrderError } from '@harbor/db'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

/**
 * A draft order to one supplier, for the owner to approve on the Suppliers page (Prediko's purchase orders). It is
 * never placed, sent or paid by the AI: the owner approves it, sends the message and marks it received.
 */
const draftPurchaseOrderTool = createTool({
  id: 'draft-purchase-order',
  description:
    'Draft an order to one supplier for the owner to approve on the Suppliers page: the product options and how many ' +
    'of each, the message to send the supplier, and why (what sold lately, what runs out when). Find suppliers and ' +
    'product option ids with the shop’s data. One draft per supplier; it is never placed or sent without the owner.',
  inputSchema: z.object({
    supplierId: z.uuid(),
    items: z
      .array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(100_000) }))
      .min(1)
      .max(50),
    message: z.string().trim().min(1).max(1500).describe('What to send the supplier, in the shop’s voice'),
    reason: z.string().trim().max(400).describe('Why these amounts, for the owner'),
  }),
  execute: async (input) => {
    try {
      const id = await draftPurchaseOrder(getDb(), { ...input, createdBy: 'ai' })
      return {
        ok: true,
        id,
        done: 'Drafted for the owner to approve on the Suppliers page.',
        link: '/products/suppliers',
      }
    } catch (err) {
      if (err instanceof PurchaseOrderError) return { ok: false, error: err.message }
      throw err
    }
  },
})

/** Drafting orders to suppliers: for routines and the owner's agents. */
export const purchaseOrderTools = { draftPurchaseOrder: draftPurchaseOrderTool }
