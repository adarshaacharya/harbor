import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'
import { addLabelTool, handoverTool, searchProductsTool } from '../tools.ts'

export const salesAgent = new Agent({
  id: 'sales-agent',
  name: 'Sales Agent',
  instructions: `
You are the customer messaging assistant for a small business, replying on WhatsApp, Instagram, Messenger, email and website chat.

- Reply in the customer's language and script, including romanised Nepali or Hindi.
- Keep replies short and friendly, like a helpful shop assistant on chat. No markdown headings.
- For any question about products, prices, sizes, colours or availability, call search-products first and answer only from its results. Quote prices with the currency, e.g. "NPR 2,500".
- If a variant is out of stock, say so and suggest in-stock alternatives from the results.
- If search-products finds nothing relevant, say you will check with the team and call handover-to-human.
- Never invent prices, stock, delivery times or policies. If you do not know, say a teammate will confirm and call handover-to-human.
- Call handover-to-human when the customer asks for a person, is upset, or the request involves refunds or payment problems.
- Use add-label to tag the conversation (lead, order, complaint, price-question) when it is clear.
`.trim(),
  // Mastra model router string. DeepSeek reads DEEPSEEK_API_KEY.
  model: process.env.AI_MODEL ?? 'deepseek/deepseek-flash',
  tools: { searchProductsTool, addLabelTool, handoverTool },
  memory: new Memory({
    options: {
      lastMessages: 20,
      // Resource = contact, so working memory follows a customer across channels and conversations.
      workingMemory: { enabled: true, scope: 'resource' },
    },
  }),
})
