/**
 * Which agent answers a customer: the sales agent, or one of the shop's live customer agents whose "when it steps
 * in" words fit the newest message. Asked with the other decisions in the same request, so routing costs no extra
 * call, and the chat stays with its agent until the topic plainly moves (Manifest's and Bik's ownership rule).
 */

/** A live customer agent, as routing sees it. */
export type RouteOption = { key: string; topics: string }

/** What the sales agent covers: every chat no customer agent is for. Its key is reserved, so no agent takes it. */
export const SALES_ROUTE = 'sales'
const SALES_TOPICS = 'Anything else: products, prices, stock, buying, ordering, paying and other questions'

/**
 * The model must be at least this sure before a chat changes hands; less sure, it stays with its agent. Chosen to
 * match the label threshold's caution at half the bar, since a wrong hand-off is easily undone by the next message.
 */
export const ROUTE_FROM = 0.6

/** The routing question: pick the one agent the message is for. */
export const routeQuestion = (options: RouteOption[]) => ({
  instructions:
    "Which of the shop's assistants should answer the customer's newest message? Judge by what the newest message is about, reading the chat for context.",
  criteria: {
    ...Object.fromEntries(options.map((o) => [o.key, o.topics])),
    [SALES_ROUTE]: SALES_TOPICS,
  },
})

/**
 * Who has the chat after this message: the agent picked, when the model is sure enough; otherwise whoever had it.
 * Null is the sales agent.
 */
export function nextOwner(current: string | null, route: { agent: string | null; confidence: number | null }) {
  const sure = route.confidence === null || route.confidence >= ROUTE_FROM
  return sure ? route.agent : current
}

/** A model's pick as a route: the sales agent becomes null, and a key that isn't a live agent counts as no pick. */
export function toRoute(options: RouteOption[], picked: string | undefined, confidence: number | null) {
  if (!picked || (picked !== SALES_ROUTE && !options.some((o) => o.key === picked))) return undefined
  return { agent: picked === SALES_ROUTE ? null : picked, confidence }
}
