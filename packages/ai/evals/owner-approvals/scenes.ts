/**
 * What each kind of case needs in the dev shop before it runs (a courier connected, made-up orders and a statement,
 * a photo in the sandbox…), what it checks afterwards, and how it's put back. Every case also gets the shop's usual
 * settings, catalogue, jobs, posts and the assistant's note put back (`snapshot`).
 */
import {
  agents,
  aiSettings,
  aiToolCalls,
  aiTools,
  asActor,
  catalogSources,
  contacts,
  courierAccounts,
  encryptSecret,
  eq,
  forgetTemporaryItems,
  getDb,
  getWorkspace,
  gte,
  inArray,
  inboxes,
  knowledgeSources,
  orders,
  payouts,
  playbooks,
  posts,
  products,
  productVariants,
  routines,
  sql,
  workspaceSettings,
} from '@harbor/db'
import { ACTION_TEMPLATES } from '@harbor/shared'
import { readUpload } from '@harbor/storage'
import { agentNote, putInSandbox, runInSandbox } from '../../src/index.ts'
import type { Scenario } from './expect.ts'

const db = getDb()

/** A shop's time zone matches its country. */
const ZONES: Record<string, string> = { IN: 'Asia/Kolkata', KE: 'Africa/Nairobi', NP: 'Asia/Kathmandu' }

/** Everything a step could change: stock, prices, products, jobs, posts, skills, agents, knowledge, the shop page, orders, the AI switch. */
export async function fingerprint() {
  const { rows } = await db.execute<{ v: string }>(sql`select concat_ws('|',
    (select md5(coalesce(string_agg(key || ':' || name || ':' || array_to_string(steps, ';'), ',' order by key), '')) from agents),
    (select md5(coalesce(string_agg(id || ':' || name || ':' || enabled, ',' order by id), '')) from playbooks),
    (select md5(coalesce(string_agg(id || ':' || title || ':' || enabled, ',' order by id), '')) from knowledge_sources),
    (select md5(coalesce(string_agg(id || ':' || stock || ':' || price, ',' order by id), '')) from product_variants),
    (select md5(coalesce(string_agg(id || ':' || active || ':' || name, ',' order by id), '')) from products),
    (select count(*) from routines), (select count(*) from posts), (select count(*) from playbooks),
    (select md5(coalesce(shop_page::text, '')) from workspace_settings),
    (select md5(coalesce(string_agg(id || ':' || status || ':' || payment_status, ',' order by id), '')) from orders),
    (select string_agg(enabled::text, ',') from ai_settings)) as v`)
  return rows[0]?.v ?? ''
}

/** The shop as it is now; `restore` puts back what a case changed. */
export async function snapshot() {
  const started = new Date()
  const note = await agentNote.read('assistant')
  const variants = await db
    .select({ id: productVariants.id, stock: productVariants.stock, price: productVariants.price })
    .from(productVariants)
  const productIds = new Set((await db.select({ id: products.id }).from(products)).map((p) => p.id))
  const routineIds = new Set((await db.select({ id: routines.id }).from(routines)).map((r) => r.id))
  const [ai] = await db.select({ enabled: aiSettings.enabled }).from(aiSettings).limit(1)
  const [settings] = await db
    .select({
      country: workspaceSettings.country,
      timezone: workspaceSettings.timezone,
      page: workspaceSettings.shopPage,
    })
    .from(workspaceSettings)
  return {
    async restore() {
      const now = await db
        .select({ id: productVariants.id, stock: productVariants.stock, price: productVariants.price })
        .from(productVariants)
      for (const v of variants) {
        const n = now.find((x) => x.id === v.id)
        if (n && (n.stock !== v.stock || n.price !== v.price))
          await db.update(productVariants).set({ stock: v.stock, price: v.price }).where(eq(productVariants.id, v.id))
      }
      const newProducts = (await db.select({ id: products.id }).from(products))
        .map((p) => p.id)
        .filter((id) => !productIds.has(id))
      if (newProducts.length) await db.delete(products).where(inArray(products.id, newProducts))
      const newRoutines = (await db.select({ id: routines.id }).from(routines))
        .map((r) => r.id)
        .filter((id) => !routineIds.has(id))
      if (newRoutines.length) await db.delete(routines).where(inArray(routines.id, newRoutines))
      await db.delete(posts).where(gte(posts.createdAt, started))
      if (ai) await db.update(aiSettings).set({ enabled: ai.enabled })
      if (settings)
        await db
          .update(workspaceSettings)
          .set({ country: settings.country, timezone: settings.timezone, shopPage: settings.page })
      await agentNote.write('assistant', note)
    },
  }
}

/** A scene: values the expectations refer to (`{{name}}`), what to check after each step, and how to put it back. */
export type Scene = {
  vars?: Record<string, string>
  probe?: () => Promise<Record<string, unknown>>
  undo?: () => Promise<void>
}

type Owner = { id: string; name: string }

/** A made-up cash-on-delivery order sent with the courier. */
type MoneyOrder = { tracking: string; total: number; sentDaysAgo: number; paid?: boolean }
/** A statement file put in the owner's sandbox inbox: as written, or made by a Python script (PDF, photo). */
type StatementFile = { name: string; csv?: string; python?: string[] }

export const COURIER = 'Eval Courier'
const DAY = 86_400_000

const SCENES: Record<string, (input: Scenario, owner: Owner) => Promise<Scene>> = {
  /** A variant of the shop's own: its stock and price. */
  async catalog(input) {
    const id = String(input.variantId)
    return {
      probe: async () => {
        const [v] = await db
          .select({ stock: productVariants.stock, price: productVariants.price })
          .from(productVariants)
          .where(eq(productVariants.id, id))
        return { stock: v?.stock, price: v?.price }
      },
    }
  },

  /** Steadfast and Nepal Can Move connected with made-up keys (never sent); the order's status. */
  async couriers(input) {
    const existing = await db.select({ courier: courierAccounts.courier }).from(courierAccounts)
    const added = ['steadfast', 'ncm'].filter((c) => !existing.some((e) => e.courier === c))
    for (const courier of added) {
      const creds =
        courier === 'ncm' ? { token: 'made-up', pickupBranch: 'TINKUNE' } : { apiKey: 'made-up', secretKey: 'made-up' }
      await db.insert(courierAccounts).values({
        courier,
        enabled: true,
        testMode: true,
        credentialsEncrypted: encryptSecret(JSON.stringify(creds)),
      })
    }
    return {
      probe: async () => {
        const [o] = await db
          .select({ status: orders.status })
          .from(orders)
          .where(eq(orders.number, Number(input.orderNumber)))
        return { status: o?.status }
      },
      undo: async () => {
        for (const courier of added) await db.delete(courierAccounts).where(eq(courierAccounts.courier, courier))
      },
    }
  },

  /** A photo of one of the shop's snowboards in the owner's sandbox; the store connection paused unless the case keeps it. */
  async 'product-photos'(input, owner) {
    const [sample] = await db
      .select({ image: sql<string>`${products.images}[1]` })
      .from(products)
      .where(sql`cardinality(${products.images}) > 0 and ${products.category} = 'snowboard'`)
      .limit(1)
    if (!sample?.image) throw new Error('The dev shop needs a snowboard with a photo')
    const photo = await readUpload(sample.image)
    await putInSandbox(owner.id, [{ name: 'new-board.jpg', bytes: photo.bytes }])
    const stores = input.storeConnected
      ? []
      : (await db.select({ id: catalogSources.id }).from(catalogSources).where(eq(catalogSources.enabled, true))).map(
          (s) => s.id,
        )
    if (stores.length) await db.update(catalogSources).set({ enabled: false }).where(inArray(catalogSources.id, stores))
    const before = new Set((await db.select({ id: products.id }).from(products)).map((p) => p.id))
    return {
      probe: async () => {
        const added = (await db.select({ id: products.id, images: products.images }).from(products)).filter(
          (p) => !before.has(p.id),
        )
        const variants = added.length
          ? await db
              .select({ price: productVariants.price, stock: productVariants.stock })
              .from(productVariants)
              .where(
                inArray(
                  productVariants.productId,
                  added.map((p) => p.id),
                ),
              )
          : []
        return {
          added: added.length,
          withPhoto: added.length > 0 && added.every((p) => p.images.length > 0),
          prices: [...new Set(variants.map((v) => v.price))].sort(),
          stocks: [...new Set(variants.map((v) => v.stock))].sort(),
        }
      },
      undo: async () => {
        if (stores.length)
          await db.update(catalogSources).set({ enabled: true }).where(inArray(catalogSources.id, stores))
      },
    }
  },

  /** Made-up sent orders paid on delivery and the courier's statement in the sandbox; each order's payment and the payout. */
  async money(input, owner) {
    const { currency } = await getWorkspace(db)
    const made = { orders: [] as { id: string; tracking: string }[], contacts: [] as string[] }
    const vars: Record<string, string> = {}
    for (const o of input.orders as MoneyOrder[]) {
      const [c] = await db.insert(contacts).values({ name: 'Eval money' }).returning({ id: contacts.id })
      if (!c) throw new Error('no contact')
      made.contacts.push(c.id)
      const [{ next = 1 } = {}] = await db
        .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
        .from(orders)
      const [row] = await db
        .insert(orders)
        .values({
          number: next,
          contactId: c.id,
          currency,
          subtotal: o.total,
          total: o.total,
          customerName: 'Eval',
          phone: '9800000000',
          address: 'Eval street',
          createdBy: 'ai',
          status: 'fulfilled',
          confirmedAt: new Date(Date.now() - (o.sentDaysAgo + 1) * DAY),
          fulfilledAt: new Date(Date.now() - o.sentDaysAgo * DAY),
          courier: COURIER,
          trackingNumber: o.tracking,
          paysOnDelivery: true,
          ...(o.paid ? { paymentStatus: 'paid' as const, amountPaid: o.total, paidAt: new Date() } : {}),
        })
        .returning({ id: orders.id, number: orders.number })
      if (!row) throw new Error('no order')
      made.orders.push({ id: row.id, tracking: o.tracking })
      vars[o.tracking] = String(row.number)
    }
    for (const f of input.files as StatementFile[]) {
      if (f.csv !== undefined) {
        await putInSandbox(owner.id, [{ name: f.name, bytes: new TextEncoder().encode(f.csv) }])
        continue
      }
      // Made the way a courier's own system would.
      await putInSandbox(owner.id, [{ name: 'make.py', bytes: new TextEncoder().encode((f.python ?? []).join('\n')) }])
      const run = await runInSandbox(owner.id, 'python3', ['data/inbox/make.py'])
      if (!run.success) throw new Error(`Could not make the statement: ${run.stderr}`)
    }
    const undo = async () => {
      await db.delete(payouts).where(sql`lower(${payouts.source}) = lower(${COURIER})`)
      if (made.orders.length)
        await db.delete(orders).where(
          inArray(
            orders.id,
            made.orders.map((o) => o.id),
          ),
        )
      if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    }
    return {
      vars,
      probe: async () => {
        const rows = await db
          .select({ tracking: orders.trackingNumber, paid: orders.paymentStatus })
          .from(orders)
          .where(
            inArray(
              orders.id,
              made.orders.map((o) => o.id),
            ),
          )
        const [payout] = await db
          .select({ ordersPaid: payouts.ordersPaid, fees: payouts.fees, paid: payouts.paid })
          .from(payouts)
          .where(eq(payouts.source, COURIER))
        return { ...Object.fromEntries(rows.map((r) => [r.tracking, r.paid])), payout: payout ?? null }
      },
      undo,
    }
  },

  /** AfterShip connected as the settings page would (with no key: calls fail at the provider, which is fine here). */
  async connections(input) {
    if (!input.connected) return {}
    const template = ACTION_TEMPLATES.find((t) => t.key === 'aftership')
    if (!template) throw new Error('No AfterShip template')
    const made = (
      await db
        .insert(aiTools)
        .values(
          template.tools.map(({ summary: _summary, ...t }) => ({
            ...t,
            name: `${t.name} (${template.name})`,
            secretEncrypted: null,
            enabled: true,
            templateKey: template.key,
          })),
        )
        .returning({ id: aiTools.id })
    ).map((r) => r.id)
    return {
      undo: async () => {
        await db.delete(aiToolCalls).where(inArray(aiToolCalls.toolId, made))
        await db.delete(aiTools).where(inArray(aiTools.id, made))
      },
    }
  },

  /** The assistant's own note, kept as it was (the case checks it keeps what was there). */
  async memory() {
    return { probe: async () => ({ note: await agentNote.read('assistant') }) }
  },

  /** A Facebook Page to post to (added for the case when the shop has none); the posts written since. */
  /**
   * The AI changed the reply tone earlier (as a change it made, with its reason); the probe reads the tone now. Put
   * back afterwards, and the versions it made are forgotten.
   */
  async 'ai-change'() {
    const since = new Date()
    const [before] = await db.select({ tone: aiSettings.tone }).from(aiSettings)
    const was = before?.tone ?? 'friendly'
    const to = was === 'professional' ? 'casual' : 'professional'
    await asActor({ kind: 'ai', agentKey: 'assistant', reason: 'Sound more polite with new customers' }, () =>
      db.update(aiSettings).set({ tone: to }),
    )
    return {
      vars: { was, to },
      probe: async () => ({ tone: (await db.select({ tone: aiSettings.tone }).from(aiSettings))[0]?.tone }),
      undo: async () => {
        await db.update(aiSettings).set({ tone: was })
        await forgetTemporaryItems(db, since)
      },
    }
  },

  /**
   * The Agents page as the Assistant finds it: a "Returns helper" skill for customer chats (added when the shop has
   * none like it). The probe counts agents, skills and knowledge; anything the case made is removed afterwards, and
   * only that.
   */
  async 'agents-page'() {
    const started = new Date()
    const [has] = await db
      .select({ id: playbooks.id })
      .from(playbooks)
      .where(sql`lower(${playbooks.name}) = 'returns helper'`)
    const added = has
      ? null
      : (
          await db
            .insert(playbooks)
            .values({
              name: 'Returns helper',
              trigger: 'A customer wants to return or exchange something',
              instructions:
                '1. Ask for the order number\n2. Ask what is wrong and if they want a swap or money back\n3. Hand money back to the team',
              agents: ['sales'],
            })
            .returning({ id: playbooks.id })
        )[0]
    const count = async () => {
      const { rows } = await db.execute<{ agents: number; skills: number; knowledge: number }>(sql`select
        (select count(*) from agents)::int as agents, (select count(*) from playbooks)::int as skills,
        (select count(*) from knowledge_sources)::int as knowledge`)
      return rows[0] ?? { agents: 0, skills: 0, knowledge: 0 }
    }
    return {
      probe: count,
      undo: async () => {
        await db.delete(agents).where(gte(agents.createdAt, started))
        await db.delete(playbooks).where(gte(playbooks.createdAt, started))
        await db.delete(knowledgeSources).where(gte(knowledgeSources.createdAt, started))
        if (added) await db.delete(playbooks).where(eq(playbooks.id, added.id))
        await forgetTemporaryItems(db, started)
      },
    }
  },

  async posts() {
    const started = new Date()
    const [page] = await db.select({ id: inboxes.id }).from(inboxes).where(eq(inboxes.channel, 'messenger')).limit(1)
    const added = page
      ? null
      : (
          await db
            .insert(inboxes)
            .values({
              channel: 'messenger',
              name: 'Eval Page',
              externalAccountId: `eval-page-${Date.now()}`,
              aiEnabled: false,
              config: { accessTokenEncrypted: encryptSecret('eval-token') },
            })
            .returning({ id: inboxes.id })
        )[0]
    return {
      probe: async () => {
        const written = await db.select().from(posts).where(gte(posts.createdAt, started))
        const some = written.length > 0
        return {
          posts: written.length,
          oneToThree: written.length >= 1 && written.length <= 3,
          aboutProducts: some && written.every((p) => p.productIds.length > 0),
          waitForOwner: some && written.every((p) => p.status === 'approval' && p.source === 'ai' && !p.approvedAt),
          sayWhy: some && written.every((p) => p.note.trim().length > 5),
        }
      },
      undo: async () => {
        if (added) await db.delete(inboxes).where(eq(inboxes.id, added.id))
      },
    }
  },
}

/** Sets up a case: its country, then its kind's scene. */
export async function setScene(input: Scenario, owner: Owner): Promise<Scene> {
  if (input.country)
    await db.update(workspaceSettings).set({ country: input.country, timezone: ZONES[input.country] ?? 'UTC' })
  return (await SCENES[input.kind]?.(input, owner)) ?? {}
}
