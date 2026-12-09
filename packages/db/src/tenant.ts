import { AsyncLocalStorage } from 'node:async_hooks'
import type { RevisionActor } from '@harbor/shared'
import type pg from 'pg'

/**
 * Which shop the current request or job works in. Every database connection taken inside `inShop`
 * runs as the harbor_tenant role with app.shop_id set, so row-level security only shows that shop's rows
 * and new rows get its shop_id. Outside `inShop` the app runs as the table owner and sees every shop:
 * only cross-shop work (webhook routing, schedulers, public pay and widget lookups) belongs there.
 */
const store = new AsyncLocalStorage<string>()

/**
 * Runs `fn` in a shop. The result is awaited inside, because Drizzle queries are lazy: a query returned
 * unawaited would otherwise start after the shop context ended, as the owner.
 */
export function inShop<T>(shopId: string, fn: () => T | PromiseLike<T>): Promise<T> {
  return store.run(shopId, async () => await fn())
}

/** The shop the code runs in, if any. */
export const currentShopId = () => store.getStore()

const actors = new AsyncLocalStorage<RevisionActor>()

/**
 * Runs `fn` as someone changing the shop: the owner saving a setting, the AI making a change (with why and from where),
 * the app itself. Every connection taken inside carries it (`app.actor`), so the revisions trigger saves who and why
 * with each version. Nested calls add to the outer one (an approved AI change keeps the approver as `userId`). Without
 * an actor a change is saved as the app's.
 */
export function asActor<T>(actor: RevisionActor, fn: () => T | PromiseLike<T>): Promise<T> {
  const outer = actors.getStore()
  const merged = outer ? { ...outer, ...actor, userId: actor.userId ?? outer.userId } : actor
  return actors.run(merged, async () => await fn())
}

/** Who is changing the shop right now, if anyone said. */
export const currentActor = () => actors.getStore()

export function requireShopId() {
  const shopId = store.getStore()
  if (!shopId) throw new Error('No shop: this code must run inside inShop()')
  return shopId
}

type Connect = pg.Pool['connect']

/** Scopes every connection the pool hands out inside `inShop`, and unscopes it before it goes back. */
export function scopePoolToShops(pool: pg.Pool) {
  const connect = pool.connect.bind(pool) as () => Promise<pg.PoolClient>

  async function scoped(shopId: string | undefined) {
    const client = await connect()
    if (!shopId) return client
    try {
      await client.query(
        "select set_config('app.shop_id', $1, false), set_config('app.actor', $2, false), set_config('role', 'harbor_tenant', false)",
        [shopId, JSON.stringify(actors.getStore() ?? null)],
      )
    } catch (err) {
      client.release(err as Error)
      throw err
    }
    const release = client.release.bind(client)
    // pg-pool sets a fresh release on every checkout, so this wrapper only lives for this one.
    client.release = ((err?: Error | boolean) => {
      if (err) return release(err)
      client.query('reset role; reset app.shop_id; reset app.actor').then(
        () => release(),
        (resetError: Error) => release(resetError),
      )
    }) as typeof client.release
    return client
  }

  pool.connect = ((callback?: (err: Error | undefined, client?: pg.PoolClient, done?: () => void) => void) => {
    const pending = scoped(store.getStore())
    if (!callback) return pending
    pending.then(
      (client) => callback(undefined, client, client.release),
      (err: Error) => callback(err),
    )
  }) as Connect
}
