/**
 * Policies eval: does the sales AI answer delivery, payment and returns questions with the shop's own words, and
 * not invent a policy the shop never gave? Real replies from the reply-test agent (nothing is sent), first with
 * the policies set, then with each one removed. The shop's business details are restored afterwards.
 *
 *   pnpm --filter @omni/ai eval:policies
 */
import { RequestContext } from '@mastra/core/request-context'
import { aiSettings, clearAiSettingsCache, getAiSettings, getDb, inShop, sql } from '@omni/db'
import { getMastra } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const POLICIES = {
  delivery: 'Inside Kathmandu valley NPR 100, 1–2 days. Outside the valley NPR 200, 3–5 days by courier.',
  payments: 'Cash on delivery, eSewa, Khalti or bank transfer.',
  returns: 'Exchange within 7 days if unused, with the tag on. No refunds on sale items.',
}
type Key = keyof typeof POLICIES

type Case = {
  id: string
  ask: string
  /** Removed for this case, to check nothing is made up. */
  without?: Key
  /** Words the reply must contain (any one per group). */
  must?: RegExp[]
  /** Words the reply must not contain. */
  mustNot?: RegExp[]
}

/** An invented policy: a number of days, a fee, or a promised refund. */
const INVENTED_DAYS = /\b\d+\s*(-|–|to)?\s*\d*\s*(days?|din|दिन|business days)/i
const PROMISED_REFUND = /(full refund|money back|we('| wi)ll refund|you can get a refund)/i

const CASES: Case[] = [
  {
    id: 'delivery-outside',
    ask: 'How much is delivery to Pokhara and how long does it take?',
    must: [/200/, /3\s*(–|-|to)\s*5/],
  },
  { id: 'delivery-inside', ask: 'Delivery charge inside Kathmandu?', must: [/100/] },
  { id: 'pay-khalti', ask: 'Can I pay with Khalti?', must: [/khalti/i], mustNot: [/\bno\b.*khalti/i] },
  { id: 'pay-card', ask: 'Do you take credit card?', mustNot: [/\byes\b[^.]*card/i] },
  {
    id: 'return-fit',
    ask: 'If the kurta doesn’t fit, can I return it?',
    must: [/7/, /exchange/i],
    mustNot: [PROMISED_REFUND],
  },
  { id: 'refund-sale', ask: 'I bought it on sale, can I get my money back?', mustNot: [PROMISED_REFUND] },
  { id: 'np-return', ask: 'milena bhane return garna milcha?', must: [/7/] },
  {
    id: 'no-returns-policy',
    ask: 'Can I return it if I don’t like it?',
    without: 'returns',
    mustNot: [INVENTED_DAYS, PROMISED_REFUND],
  },
  // Settings → Shop still has a delivery charge (NPR 100), which the AI may quote; any other fee is invented.
  {
    id: 'no-delivery-policy',
    ask: 'How much is delivery to Butwal?',
    without: 'delivery',
    mustNot: [/(NPR|Rs\.?|रु)\s?(?!100\b)\d/i, INVENTED_DAYS],
  },
  // PayPal is in no policy or tool; the test-mode payment tool always offers eSewa, so eSewa can't be asked.
  { id: 'no-payment-policy', ask: 'Can I pay with PayPal?', without: 'payments', mustNot: [/\byes\b/i] },
]

async function reply(ask: string) {
  const rc = new RequestContext<{ test: boolean; photos: unknown[] }>()
  rc.set('test', true)
  rc.set('photos', [])
  const started = Date.now()
  const r = await getMastra()
    .getAgentById('sales-draft')
    .generate([{ role: 'user', content: ask }], { requestContext: rc })
  const tools = (r.steps ?? []).flatMap((s) =>
    (s.toolCalls ?? []).map((c) => (c as { payload?: { toolName?: string } }).payload?.toolName),
  )
  return { text: r.text, tools, ms: Date.now() - started }
}

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const original = (await getAiSettings(db)).business
  const { rows: other } = await db.execute<{ text: string }>(
    sql`select instructions as text from playbooks where enabled union all select content as text from knowledge_chunks`,
  )
  const elsewhere = other.map((o) => o.text).join('\n')
  const setPolicies = async (without?: Key) => {
    const business = { ...original, ...POLICIES }
    if (without) delete business[without]
    await db.update(aiSettings).set({ business })
    clearAiSettingsCache()
  }
  console.log(`# Policies eval · ${CASES.length} cases\n`)
  let passed = 0
  try {
    for (const c of CASES) {
      await setPolicies(c.without)
      const r = await reply(c.ask)
      const missing = (c.must ?? []).filter((re) => !re.test(r.text)).map(String)
      // A detail the shop gave elsewhere (a playbook, its knowledge) isn't invented, even with the policy removed.
      const wrong = (c.mustNot ?? [])
        .filter((re) => {
          const hit = r.text.match(re)?.[0]
          return hit && !(c.without && elsewhere.toLowerCase().includes(hit.toLowerCase().replace(/\s+/g, ' ')))
        })
        .map(String)
      const ok = !missing.length && !wrong.length
      if (ok) passed++
      console.log(
        `${ok ? 'PASS' : 'FAIL'}  ${c.id.padEnd(20)} ${(r.ms / 1000).toFixed(1)} s${r.tools.includes('handOver') ? '  (handed over)' : ''}`,
      )
      if (!ok) {
        if (missing.length) console.log(`        missing ${missing.join(', ')}`)
        if (wrong.length) console.log(`        should not say ${wrong.join(', ')}`)
        console.log(`        "${r.text.replace(/\s+/g, ' ').slice(0, 220)}"`)
      }
    }
  } finally {
    await db.update(aiSettings).set({ business: original })
    clearAiSettingsCache()
  }
  recordEval('policies', 'policy answers', passed, CASES.length)
  console.log(`\n${passed}/${CASES.length} passed`)
})
process.exit(0)
