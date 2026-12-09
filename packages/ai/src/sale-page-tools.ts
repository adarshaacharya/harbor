import {
  discountCodes,
  eq,
  getDb,
  getWorkspace,
  listSalePages,
  normalCode,
  saleSlug,
  saveSalePage,
  searchProducts,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { defineAbilityFor } from '@harbor/shared/ability'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { type ChangeCheck, changeTool } from './change-tool.ts'

/**
 * Sale pages (/s/<shop>/sale/<slug>): a title, chosen products and maybe a discount code, for a broadcast, post or
 * ad to point at. The Operations agent makes them on the owner's approval; prices and stock come from the catalogue,
 * and a code must be one the shop already made.
 */

type Ctx = { requestContext?: { get(key: string): unknown } }
const mayEdit = (c: Ctx) =>
  defineAbilityFor({
    id: String(c.requestContext?.get('userId') ?? ''),
    role: String(c.requestContext?.get('role') ?? 'agent'),
  }).can('update', 'Workspace')

const saleInput = z.object({
  title: z.string().min(2).max(80).describe('What the sale is called, e.g. "Dashain Sale"; same title updates it'),
  intro: z.string().max(400).optional().describe('A line or two under the title'),
  products: z.array(z.string()).min(1).max(24).describe('Product names to show, in order'),
  code: z.string().max(40).optional().describe('One of the shop’s discount codes to show on the page'),
  endsOn: z.iso.date().optional().describe('Last day of the sale (YYYY-MM-DD); the page says it has ended after'),
})
type SaleInput = z.infer<typeof saleInput>

async function plan(input: SaleInput) {
  const db = getDb()
  const found: { id: string; name: string }[] = []
  const missing: string[] = []
  for (const name of input.products) {
    const [match] = await searchProducts(db, name, 1)
    if (match && !found.some((f) => f.id === match.id)) found.push({ id: match.id, name: match.name })
    else if (!match) missing.push(name)
  }
  const code = input.code ? normalCode(input.code) : null
  const [codeRow] = code ? await db.select().from(discountCodes).where(eq(discountCodes.code, code)) : []
  const { slug: shop, timezone } = await getWorkspace(db)
  const slug = saleSlug(input.title)
  // The end of that day on the shop's clock, roughly: the offset is taken at noon so a date never shifts a day.
  const endsAt = input.endsOn ? endOfDay(input.endsOn, timezone) : null
  return { found, missing, code, codeRow, shop, slug, endsAt }
}

function endOfDay(date: string, timezone: string) {
  const noon = new Date(`${date}T12:00:00Z`)
  const local = new Date(noon.toLocaleString('en-US', { timeZone: timezone }))
  const offset = local.getTime() - new Date(noon.toLocaleString('en-US', { timeZone: 'UTC' })).getTime()
  return new Date(new Date(`${date}T23:59:59Z`).getTime() - offset)
}

async function check(input: SaleInput): Promise<ChangeCheck> {
  const p = await plan(input)
  if (!p.shop) return { error: 'The shop has no link name yet' }
  if (p.missing.length) return { error: `No product matches: ${p.missing.join(', ')}` }
  if (p.code && (!p.codeRow || !p.codeRow.enabled)) {
    return { error: `There is no discount code ${p.code}. Make it first (Settings → Discount codes), or leave it out.` }
  }
  if (p.codeRow?.contactId || p.codeRow?.referrerId)
    return { error: `${p.code} is one customer’s code, not for a page` }
  if (p.endsAt && p.endsAt < new Date()) return { error: 'That date has passed' }
  const exists = (await listSalePages(getDb())).some((s) => s.slug === p.slug)
  const names = p.found.map((f) => f.name)
  return {
    card: {
      title: exists ? `Update the ${input.title} page?` : `Make a ${input.title} page?`,
      link: '/settings/shop',
      rows: [
        { name: 'Address', to: `/s/${p.shop}/sale/${p.slug}` },
        {
          name: `${names.length} product${names.length === 1 ? '' : 's'}`,
          to: names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '),
        },
        ...(input.intro ? [{ name: 'Intro', to: input.intro }] : []),
        ...(p.code ? [{ name: 'Code', to: p.code }] : []),
        ...(input.endsOn ? [{ name: 'Until', to: input.endsOn }] : []),
      ],
    },
  }
}

const saveSalePageTool = changeTool({
  id: 'save-sale-page',
  description:
    'Make or update a sale page (/s/<shop>/sale/<name>) with chosen products, an intro, an end date and one of the ' +
    'shop’s discount codes, for a broadcast, post or ad to link to. Each button opens a chat to order. Prices and ' +
    'stock come from the catalogue. Returns the full link to share.',
  inputSchema: saleInput,
  check,
  execute: async (input, context) => {
    if (!mayEdit(context)) return { ok: false, error: 'Only admins can make sale pages' }
    const checked = await check(input)
    if ('error' in checked) return { ok: false, error: checked.error }
    const p = await plan(input)
    const row = await saveSalePage(getDb(), {
      slug: p.slug,
      title: input.title.trim(),
      intro: input.intro?.trim() ?? '',
      productIds: p.found.map((f) => f.id),
      code: p.code,
      endsAt: p.endsAt,
    })
    return { ok: true, done: `Sale page ready: ${publicUrl}/s/${p.shop}/sale/${row.slug}`, link: '/settings/shop' }
  },
})

const listSalePagesTool = createTool({
  id: 'list-sale-pages',
  description: 'The shop’s sale pages: title, link, products, code, end date, visits and orders with the code.',
  inputSchema: z.object({}),
  execute: async () => {
    const { slug } = await getWorkspace(getDb())
    const pages = await listSalePages(getDb())
    return pages.map((s) => ({ ...s, link: `${publicUrl}/s/${slug}/sale/${s.slug}` }))
  },
})

export const salePageTools = { saveSalePage: saveSalePageTool, listSalePages: listSalePagesTool }
