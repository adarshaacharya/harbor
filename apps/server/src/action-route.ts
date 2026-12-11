import type { ChangeTool } from '@harbor/ai'
import type { Context, Handler } from 'hono'
import type { AuthEnv } from './auth.ts'
import { can } from './authorize.ts'

/** Marks a route handler as running a change tool, so the coverage check can tell which buttons have a chat twin. */
export const ACTION = Symbol.for('harbor.action')

type Failed = { ok: false; error: string }
const failed = (result: unknown): result is Failed => (result as { ok?: unknown } | null)?.ok === false

/**
 * A button that does what the Assistant's change tool does, with the same definition: the tool's permission, its
 * input check, its `check` (a change that can't happen, or a value nobody may approve, is refused here too) and its
 * `run`. The click is the owner's yes, so no card; the change is saved as theirs (the request's actor), not the AI's.
 *
 *   app.put('/:id/tracking', ...actionRoute(orderActions.setTracking, { input: (c) => ({ ...body, order: id }) }))
 */
export function actionRoute<R>(
  tool: ChangeTool,
  how: {
    /**
     * The tool's input from the request (path params, body), checked against the tool's own schema; or a response
     * to send instead (e.g. 404 when what the path names isn't there).
     */
    input: (c: Context<AuthEnv>) => unknown | Promise<unknown>
    /** What the page gets back; the tool's result when left out. */
    reply?: (c: Context<AuthEnv>, result: R) => Response | Promise<Response>
  },
) {
  const handler: Handler<AuthEnv> = async (c) => {
    const raw = await how.input(c)
    if (raw instanceof Response) return raw
    const parsed = tool.schema.safeParse(raw)
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Check what you entered' }, 400)
    const input = parsed.data as never
    const checked = await tool.check(input)
    if ('error' in checked) return c.json({ error: checked.error }, 422)
    if (checked.card.blocked) return c.json({ error: checked.card.blocked }, 422)
    const user = c.get('user')
    const who: Record<string, string> = { userId: user.id, userName: user.name, role: user.role }
    const result = await tool.run(input, { requestContext: { get: (key: string) => who[key] } })
    if (failed(result)) return c.json({ error: result.error }, 422)
    return how.reply ? how.reply(c, result as R) : c.json(result as object)
  }
  return [can(...tool.permission), Object.assign(handler, { [ACTION]: tool.id })] as const
}
