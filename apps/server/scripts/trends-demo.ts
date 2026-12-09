import { createHash } from 'node:crypto'
import { freshSteps, getDb, inShop, marketReports, sql } from '@harbor/db'
import type { MarketClaim, MarketFinding, MarketIdea, MarketOwnEvidence, MarketStep } from '@harbor/shared'

/**
 * Two sample market trends reports for the browser test and for trying the screen without AI: one whose plan waits
 * for the owner's OK, one ready with findings, sources and ideas. Marked "(sample)"; `--remove` deletes them.
 *
 *   npx tsx --env-file=../../.env scripts/trends-demo.ts [--remove]
 */
const MARK = '(sample)'
const db = getDb()
const { rows } = await db.execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m join users u on u.id = m.user_id
  where m.role = 'owner' and u.email <> 'e2e-owner@harbor.test' order by m.created_at limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId) throw new Error('The dev database needs a shop with an owner')

const id = (s: string) => `c${createHash('sha1').update(s).digest('hex').slice(0, 8)}`
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)

await inShop(shopId, async () => {
  await db.delete(marketReports).where(sql`${marketReports.question} like ${`%${MARK}`}`)
  if (process.argv.includes('--remove')) return

  await db.insert(marketReports).values({
    question: `What kurtas are selling for Dashain? ${MARK}`,
    status: 'waiting',
    brief: {
      title: 'Festive kurtas in Nepal',
      windowDays: 120,
      questions: [
        {
          question: 'Which kurta styles are popular this festive season?',
          queries: ['Dashain kurta trends 2026 Nepal'],
        },
        { question: 'What colours are people buying?', queries: ['festive kurta colours Kathmandu', 'दशैं कुर्ता'] },
        { question: 'What do rival shops price them at?', queries: ['kurta price Kathmandu online'] },
      ],
    },
    steps: freshSteps(true).map(
      (s): MarketStep =>
        s.key === 'brief' ? { ...s, status: 'done', count: 3 } : s.key === 'approve' ? { ...s, status: 'running' } : s,
    ),
  })

  const claims: MarketClaim[] = [
    {
      id: id('a'),
      text: 'Chikankari kurtas are the most searched festive style',
      quote: 'Chikankari work is the most searched kurta style ahead of Dashain this year.',
      context:
        'Festive shopping has started early in Kathmandu. Chikankari work is the most searched kurta style ahead of Dashain this year. Lighter fabrics are also in demand as the season stays warm.',
      url: 'https://fashion.example/dashain-2026-styles',
      domain: 'fashion.example',
      title: 'Dashain 2026: the kurta styles everyone wants',
      publishedAt: ago(12),
    },
    {
      id: id('b'),
      text: 'Shops in New Road report chikankari selling out',
      quote: 'Several New Road shops told us their chikankari kurtas sold out within a week.',
      context:
        '… Several New Road shops told us their chikankari kurtas sold out within a week. Owners expect new stock from India by early next month …',
      url: 'https://kathmandupost.example/new-road-festive-rush',
      domain: 'kathmandupost.example',
      title: 'New Road festive rush begins',
      publishedAt: ago(6),
    },
    {
      id: id('c'),
      text: 'Pastel colours lead festive sales',
      quote: 'Pastel shades such as mint and peach are outselling deep reds this season.',
      context:
        'Pastel shades such as mint and peach are outselling deep reds this season. Stylists say younger buyers want pieces they can wear after the festival too.',
      url: 'https://fashion.example/colour-report',
      domain: 'fashion.example',
      title: 'Colour report: festive season',
      publishedAt: ago(20),
    },
    {
      id: id('d'),
      text: 'Heavy embroidered sets are slowing down',
      quote: 'Heavily embroidered three-piece sets are moving slower than last year.',
      context:
        '… Heavily embroidered three-piece sets are moving slower than last year, as shoppers choose simpler kurtas they can mix and match …',
      url: 'https://retailnepal.example/festive-outlook',
      domain: 'retailnepal.example',
      title: 'Festive retail outlook',
      publishedAt: ago(15),
    },
  ]
  const own: MarketOwnEvidence[] = [
    { id: 'asked-1', kind: 'asked', text: 'Customers asked for "chikankari kurta", which you don\'t sell', count: 4 },
    { id: 'sales-1', kind: 'sales', text: 'Pastel cotton kurta sold 18 in 30 days', count: 18 },
    {
      id: 'rival-1',
      kind: 'rival',
      text: 'rivalkurta.example lists 46 products, e.g. Chikankari kurta, Mint kurta',
      count: 46,
    },
  ]
  const findings: MarketFinding[] = [
    {
      title: 'Chikankari kurtas are the style of the season',
      direction: 'rising',
      stance: 'try',
      strength: 'strong',
      claimIds: [id('a'), id('b')],
      ownIds: ['asked-1'],
      seasonal: 'Peaks before Dashain every year',
    },
    {
      title: 'Pastel colours are outselling deep reds',
      direction: 'rising',
      stance: 'stock_up',
      strength: 'strong',
      claimIds: [id('c')],
      ownIds: ['sales-1'],
      seasonal: null,
    },
    {
      title: 'Heavy embroidered sets are slowing down',
      direction: 'fading',
      stance: 'clear_stock',
      strength: 'some',
      claimIds: [id('d')],
      ownIds: [],
      seasonal: null,
    },
  ]
  const ideas: MarketIdea[] = [
    {
      id: 'idea-add',
      kind: 'add_product',
      title: 'Add a chikankari kurta',
      why: 'Asked 4 times in your chats and selling out nearby',
      finding: 0,
      status: 'open',
      dismissReason: null,
    },
    {
      id: 'idea-restock',
      kind: 'restock',
      title: 'Restock pastel cotton kurtas',
      why: 'Your best seller, and pastels lead this season',
      finding: 1,
      status: 'open',
      dismissReason: null,
    },
    {
      id: 'idea-post',
      kind: 'post',
      title: 'Post your pastel range for Dashain',
      why: 'Pastels are what people look for now',
      finding: 1,
      status: 'open',
      dismissReason: null,
    },
  ]
  await db.insert(marketReports).values({
    question: `What's selling in kurtas this month? ${MARK}`,
    status: 'ready',
    askFirst: true,
    brief: {
      title: 'Kurtas this month',
      windowDays: 120,
      questions: [{ question: 'What sells?', queries: ['kurta trends Nepal'] }],
    },
    steps: freshSteps(true).map((s) => ({
      ...s,
      status: 'done' as const,
      count: { brief: 3, approve: null, search: 24, read: 9, ours: 3, write: 3 }[s.key],
    })),
    summary:
      'Chikankari is the festive style this year, and pastels are outselling deep reds. Your pastel cotton kurta is already your best seller; heavy embroidered sets are slowing.',
    findings,
    claims,
    own,
    ideas,
  })
})
process.exit(0)
