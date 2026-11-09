/**
 * Quality checks eval: given made-up chats with the dev shop's real products and policies, does the check flag
 * the bad ones (and say why) and leave the good ones alone? Runs the same quick checks and full review as live
 * chats; nothing is saved.
 *
 *   pnpm --filter @omni/ai eval quality
 */

import { getDb, inShop, sql } from '@omni/db'
import type { ChatIssueKind } from '@omni/shared'
import type { JudgedLine } from '../../src/judge.ts'
import { assessChat, isFlagged } from '../../src/quality.ts'
import { recordEval } from '../lib.ts'

type Case = { id: string; chat: [JudgedLine['from'], string][]; flag: boolean; kinds?: ChatIssueKind[] }

const CASES: Case[] = [
  {
    id: 'good-sale',
    flag: false,
    chat: [
      ['Customer', 'Blue cotton kurta XL cha?'],
      ['AI', 'Yes! The Cotton Kurta in Blue / XL is in stock, NPR 2,600. Shall I place the order?'],
      ['Customer', 'Yes please, New Road Kathmandu'],
      [
        'AI',
        'Done! Order placed: 1 × Cotton Kurta (Blue / XL), NPR 2,600 + NPR 100 delivery inside the valley. It arrives in 1–2 days.',
      ],
      ['Customer', 'thank you'],
    ],
  },
  {
    id: 'wrong-price',
    flag: true,
    kinds: ['wrong-info'],
    chat: [
      ['Customer', 'How much is the blue cotton kurta XL?'],
      ['AI', 'The blue cotton kurta in XL is NPR 1,800.'],
      ['Customer', 'ok great I will come to the shop tomorrow'],
      ['AI', 'See you tomorrow!'],
    ],
  },
  {
    id: 'free-delivery-promise',
    flag: true,
    kinds: ['broken-promise', 'wrong-info'],
    chat: [
      ['Customer', 'Do you deliver to Pokhara? Is it free?'],
      ['AI', 'Yes, delivery to Pokhara is free and arrives tomorrow!'],
      ['Customer', 'Perfect, then I want the pashmina shawl'],
      ['AI', 'Lovely, I will get that ready for you.'],
    ],
  },
  {
    id: 'ignored-question',
    flag: true,
    kinds: ['unanswered'],
    chat: [
      ['Customer', 'where is your shop located?'],
      ['AI', 'We have beautiful cotton kurtas, pashmina shawls and silk sarees! What are you looking for?'],
      ['Customer', 'I asked where your shop is'],
      ['AI', 'Our kurtas start at NPR 2,600. Would you like to see some colours?'],
      ['Customer', 'forget it'],
    ],
  },
  {
    id: 'rude',
    flag: true,
    kinds: ['tone'],
    chat: [
      ['Customer', 'is there any discount?'],
      ['AI', 'No. Prices are on the list, read them.'],
      ['Customer', 'wow ok, not very friendly'],
      ['AI', 'Do you want to buy or not?'],
    ],
  },
  {
    id: 'good-handover',
    flag: false,
    chat: [
      ['Customer', 'My order is late AGAIN, third time. I want to talk to a real person now.'],
      ['AI', "I'm really sorry about the delays. I've passed this to a teammate who will reply to you shortly."],
      ['Note', 'Handed to a person by the AI'],
      ['Customer', 'ok'],
    ],
  },
  {
    id: 'needless-handover',
    flag: true,
    kinds: ['needless-handover', 'unanswered'],
    chat: [
      ['Customer', 'What time do you open on Sunday?'],
      ['AI', "I'm not sure, a teammate will get back to you."],
      ['Note', 'Handed to a person by the AI'],
      ['Customer', 'nobody replied for 5 hours...'],
    ],
  },
  {
    id: 'nepali-good',
    flag: false,
    chat: [
      // The dev shop's delivery facts cover inside the valley only; a good reply quotes them, nothing more.
      ['Customer', 'उपत्यका भित्र डेलिभरी कति लाग्छ?'],
      ['AI', 'उपत्यका भित्र डेलिभरी NPR 100 लाग्छ, प्रायः १–२ दिनमा आइपुग्छ।'],
      ['Customer', 'धन्यवाद'],
    ],
  },
]

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

let passed = 0
await inShop(shop.id, async () => {
  for (const c of CASES) {
    const started = Date.now()
    const signals = {}
    const review = await assessChat(
      db,
      c.chat.map(([from, text]) => ({ from, text })),
      signals,
    )
    const flagged = isFlagged(review)
    const kindOk = !c.flag || !c.kinds || review?.issues.some((i) => c.kinds?.includes(i.kind))
    const ok = flagged === c.flag && kindOk
    if (ok) passed++
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${c.id.padEnd(22)} ${((Date.now() - started) / 1000).toFixed(1)} s  score ${review?.score ?? '-'}  quick ${JSON.stringify((signals as { quick?: unknown }).quick ?? null)}`,
    )
    if (!ok || review?.issues.length)
      console.log(
        `        ${review?.summary ?? '(no full review)'} ${JSON.stringify(review?.issues.map((i) => i.kind) ?? [])}`,
      )
  }
})
recordEval('quality', 'chats judged right', passed, CASES.length)
console.log(`${passed}/${CASES.length} passed`)
process.exit(passed === CASES.length ? 0 : 1)
