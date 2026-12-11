import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { assistantToolNames } from '@harbor/ai'
import { Hono } from 'hono'
import { ACTION } from './action-route.ts'
import { BUTTON_ONLY, NOT_YET } from './chat-parity.ts'
import { mountShopRoutes } from './shop-routes.ts'

/**
 * Anything an owner can change with a button they can also change by asking the Assistant, unless it's button-only
 * on purpose. Ways this breaks, each a test below: a new button with no chat twin; a list entry for a route that was
 * renamed or removed; a route both listed and run by a tool; a route claiming a tool the Assistant doesn't have; the
 * gap growing instead of shrinking.
 */

/** How many buttons still wait for their chat twin. Lower it as they get one; never raise it. */
const GAP = 176

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// The routes as the server mounts them. Building them touches neither the database nor the job queue.
const app = new Hono()
mountShopRoutes(app, { db: {} as never, boss: {} as never })
const routes = new Map<string, string | undefined>()
for (const route of app.routes) {
  if (!CHANGES.has(route.method)) continue
  const key = `${route.method} ${route.path}`
  const tool = (route.handler as unknown as Record<symbol, string | undefined>)[ACTION]
  routes.set(key, routes.get(key) ?? tool)
}
const actions = [...routes].filter(([, tool]) => tool)

describe('buttons and chat', () => {
  it('finds the routes', () => {
    assert.ok(routes.size > 100, `only ${routes.size} routes found`)
  })

  it('gives every button a chat twin, or a reason it has none', () => {
    const missing = [...routes]
      .filter(([key, tool]) => !tool && !(key in BUTTON_ONLY) && !NOT_YET.includes(key))
      .map(([key]) => key)
    assert.deepEqual(
      missing,
      [],
      'Make each a change tool run by actionRoute, or add it to BUTTON_ONLY with why (chat-parity.ts)',
    )
  })

  it('lists only routes that exist', () => {
    const stale = [...Object.keys(BUTTON_ONLY), ...NOT_YET].filter((key) => !routes.has(key))
    assert.deepEqual(stale, [], 'Remove these from chat-parity.ts: no such route')
  })

  it('never lists a route a tool already runs', () => {
    const both = actions.map(([key]) => key).filter((key) => key in BUTTON_ONLY || NOT_YET.includes(key))
    assert.deepEqual(both, [], 'These run a change tool: take them out of chat-parity.ts')
  })

  it('runs only tools the Assistant has', () => {
    const offered = new Set(assistantToolNames.changeIds)
    const unknown = actions.filter(([, tool]) => !offered.has(tool as string)).map(([key, tool]) => `${key} → ${tool}`)
    assert.deepEqual(unknown, [], 'Give the Assistant these tools too (shop-assistant.ts changeTools)')
  })

  it('only closes the gap', () => {
    assert.equal(new Set(NOT_YET).size, NOT_YET.length, 'NOT_YET lists a route twice')
    assert.ok(NOT_YET.length <= GAP, `NOT_YET grew to ${NOT_YET.length}: a new button needs its chat twin`)
  })
})
