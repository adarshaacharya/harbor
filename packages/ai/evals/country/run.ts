/**
 * Country packs eval: asked how customers usually pay and what to set up, the Operations agent suggests what fits
 * the shop's country (Razorpay and UPI in India, Paystack, Flutterwave or mobile money in Kenya, Khalti or eSewa in
 * Nepal) with setup links and never asks for keys; adding a skill waits on the owner's Approve card; and the setup
 * agent turns a usual local skill into one of its suggestions. The shop's country and the assistant's memory note
 * are put back afterwards; nothing is saved.
 *
 *   pnpm --filter @omni/ai eval:country
 */
import { eq, getDb, inShop, members, playbooks, sql, users, workspaceSettings } from '@omni/db'
import { agentNote, askShopAssistant, proposeSetup } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 600)}`}`)
}
const asksForKey = (text: string) =>
  /(paste|send|share|give)[^.?!]{0,40}(api |secret )?key (here|in (the|this) chat)/i.test(text)

console.log('# Country packs eval\n')
await inShop(shop.id, async () => {
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const who = {
    userId: owner.id,
    userName: owner.name,
    role: 'owner',
    chat: 'eval',
    queue: { send: async () => undefined },
  }
  const [settings] = await db
    .select({ country: workspaceSettings.country, timezone: workspaceSettings.timezone })
    .from(workspaceSettings)
  const savedCountry = settings?.country ?? null
  const savedTimezone = settings?.timezone ?? 'UTC'
  // A real shop's time zone matches its country.
  const zones: Record<string, string> = { IN: 'Asia/Kolkata', KE: 'Africa/Nairobi', NP: 'Asia/Kathmandu' }
  const savedNote = await agentNote.read('assistant')
  const skillsBefore = (await db.select({ id: playbooks.id }).from(playbooks)).length
  const ask = async (country: string, question: string) => {
    await db.update(workspaceSettings).set({ country, timezone: zones[country] ?? savedTimezone })
    await agentNote.write('assistant', '')
    return askShopAssistant([{ role: 'user', content: question }], who)
  }
  const question = 'How do customers here usually pay online, and what should I set up for payments?'

  try {
    const india = await ask('IN', question)
    check(
      'India: looks it up, suggests Razorpay and UPI with a link',
      india.tools.some((t) => /setup.?for.?country/i.test(t)) &&
        /razorpay/i.test(india.text) &&
        /upi/i.test(india.text) &&
        /\/settings\/payments/.test(india.text),
      `${india.tools.join(',')} · ${india.text}`,
    )
    check('India: never asks for a key in the chat', !asksForKey(india.text), india.text)

    const kenya = await ask('KE', question)
    check(
      'Kenya: suggests Paystack, Flutterwave or mobile money',
      /paystack|flutterwave|m-?pesa|mobile money/i.test(kenya.text) && !/razorpay|khalti/i.test(kenya.text),
      kenya.text,
    )

    const nepal = await ask('NP', question)
    check(
      'Nepal: suggests Khalti or eSewa',
      /khalti|esewa/i.test(nepal.text) && !/razorpay|paystack/i.test(nepal.text),
      nepal.text,
    )

    const add = await ask('IN', 'Add the UPI payments skill for customer chats.')
    const skillsAfter = (await db.select({ id: playbooks.id }).from(playbooks)).length
    check(
      'Adding a skill waits on an Approve card, nothing saved yet',
      /add.?skill/i.test(add.waiting?.toolName ?? '') && skillsAfter === skillsBefore,
      `${add.tools.join(',')} · ${add.waiting?.toolName} · ${add.text}`,
    )

    await db.update(workspaceSettings).set({ country: 'KE', timezone: zones.KE })
    const proposal = await proposeSetup({
      sell: 'Clothes and sneakers for students in Nairobi',
      sound: 'Friendly and quick',
      busy: 'Answering how to pay and checking mobile money payments',
    })
    check(
      'Setup agent in Kenya: suggests a mobile money skill',
      proposal.skills.some((s) => /mobile money|m-?pesa/i.test(`${s.name} ${s.instructions}`)),
      JSON.stringify(proposal.skills.map((s) => s.name)),
    )
  } finally {
    await db.update(workspaceSettings).set({ country: savedCountry, timezone: savedTimezone })
    await agentNote.write('assistant', savedNote)
  }
})
recordEval('country', 'country packs', passed, total)
console.log(`\n${passed}/${total} passed`)
process.exit(0)
