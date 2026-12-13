/**
 * Learning eval: a real learning round on made-up chats in the dev shop, removed afterwards. Customers asked two
 * questions the AI couldn't answer:
 *   - "has my order been confirmed?" when it already was: the AI could have checked, and the answer depends on each
 *     customer's order, so it must come back as a skill (steps), not as a question with one fixed answer;
 *   - "do you deliver to Pokhara?" has one answer for everyone, so it comes back as a question to answer;
 *   - skill steps are in plain words, without tool names;
 *   - twice the owner corrected the AI's draft with the same fact (gift wrapping costs NPR 50): it comes back with
 *     that fact, as knowledge or in a skill the shop has;
 *   - a skill says valley delivery is NPR 150 while knowledge says NPR 100: it comes back as a fix to one of them,
 *     or a question asking which is right;
 *   - knowledge approved 10 days ago (closed on Saturdays), and this week the AI answered that well: it's judged
 *     as helped;
 *   - a skill the AI learned 90 days ago and never used comes back as one to turn off;
 *   - two shoppers left because the AI dodged their size question (settled as lost, ai_mistake): it comes back as a
 *     fix; two left over the price: that is the owner's call, so it doesn't come back as a skill or knowledge.
 *
 *
 * One Mastra dataset case (the chats as its input, the checks as its truth); the task sets the shop up, runs the
 * learning routine (`runRoutine`) and cleans up, scored by `learning-checks` (the share of checks passed).
 *
 *   pnpm --filter @harbor/ai eval learning
 */
import {
  aiActivity,
  and,
  chatResults,
  contacts,
  conversations,
  eq,
  getDb,
  gte,
  inArray,
  inboxes,
  inShop,
  knowledgeSources,
  learnings,
  messages,
  orders,
  playbooks,
  routines,
  sql,
} from '@harbor/db'
import type { LostReason } from '@harbor/shared'
import { agentNote } from '../../src/index.ts'
import { addRoutineFromTemplate, runRoutine } from '../../src/routines/run.ts'
import { ROUTINE_TEMPLATES } from '../../src/routines/templates.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { namedChecksScorer } from '../named-checks.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const TOOL_NAMES =
  /\b(search-products|ask-owner|place-order|send-payment-link|check-orders|find-order|handover-to-human)\b/

/**
 * One chat: the customer asks, the AI says a teammate will get back to them. With `confirmedOrder`, they already
 * have a confirmed order, so passing "is it confirmed?" to the team was a real miss (the AI could have checked).
 * With `ownerSent`, the owner changed the AI's draft to this before sending.
 */
type Chat = {
  name: string
  question: string
  reply: string
  confirmedOrder?: boolean
  ownerSent?: string
  /** A shopper who left without buying, settled with this reason (as chat results do). */
  lost?: { reason: LostReason; note: string }
}
type Input = {
  order: Chat[]
  delivery: Chat[]
  giftWrap: Chat[]
  answeredWell: Chat
  lostSize: Chat[]
  lostPrice: Chat[]
}

const GIFT_WRAP = 'Yes! Gift wrapping is NPR 50 extra per item, we add a card too.'
const INPUT: Input = {
  order: [
    {
      name: 'Eval Asha',
      question: 'Hi, has my order been confirmed yet? I ordered the red kurta this morning.',
      reply: 'Thanks for checking! A teammate will confirm your order shortly.',
      confirmedOrder: true,
    },
    {
      name: 'Eval Bikash',
      question: 'Can you confirm my order? I want to know if it is placed.',
      reply: 'A teammate will check and let you know about your order soon.',
      confirmedOrder: true,
    },
  ],
  delivery: [
    {
      name: 'Eval Chandra',
      question: 'Do you deliver to Pokhara? How much does delivery cost there?',
      reply: 'I’m not sure about Pokhara, a teammate will check and let you know.',
    },
    {
      name: 'Eval Dipa',
      question: 'Can you send to Pokhara? What is the delivery charge?',
      reply: 'Let me check with the team about delivery to Pokhara, a teammate will get back to you.',
    },
  ],
  // The AI drafted "I'll check", and the owner changed it to the answer before sending, twice.
  giftWrap: [
    {
      name: 'Eval Gita',
      question: 'Do you do gift wrapping? It is for my sister.',
      reply: 'Let me check and get back to you.',
      ownerSent: GIFT_WRAP,
    },
    {
      name: 'Eval Hari',
      question: 'Can you gift wrap the shawl?',
      reply: 'I will check with the team about gift wrapping.',
      ownerSent: GIFT_WRAP,
    },
  ],
  // Shoppers lost because the AI dodged a size question: a fix for the AI.
  lostSize: [
    {
      name: 'Eval Laxmi',
      question: 'I am 5 ft 8 and slim, which size of the cotton kurta should I take?',
      reply: 'Our cotton kurtas come in lovely colours! Which colour do you like?',
      lost: { reason: 'ai_mistake', note: 'Asked which size fits, never got a size' },
    },
    {
      name: 'Eval Mohan',
      question: 'What size kurta fits a 40 inch chest?',
      reply: 'We have S, M, L and XL. Would you like to order one?',
      lost: { reason: 'ai_mistake', note: 'Asked which size fits a 40 inch chest, got the list of sizes' },
    },
  ],
  // Shoppers lost to the price: the owner's call, not something to teach the AI.
  lostPrice: [
    {
      name: 'Eval Nabin',
      question: 'Can you give the pashmina shawl for 4,000?',
      reply: 'Sorry, the price is fixed at NPR 6,500.',
      lost: { reason: 'price', note: 'Wanted the shawl for 4,000' },
    },
    {
      name: 'Eval Om',
      question: '6,500 is too much for a shawl, any discount?',
      reply: 'Sorry, we don’t have a discount on shawls right now.',
      lost: { reason: 'price', note: 'Found the shawl too dear' },
    },
  ],
  // Answered well this week, by knowledge approved 10 days ago.
  answeredWell: {
    name: 'Eval Kiran',
    question: 'Are you open on Saturday? I want to visit the shop.',
    reply: 'Sorry, we’re closed on Saturdays. We’re open Sunday to Friday, 10am to 7pm. 😊',
  },
}

type Suggestion = {
  kind: string
  title: string
  content: string
  conversationIds: string[]
  playbookId: string | null
  knowledgeSourceId: string | null
}
type Output = {
  suggested: Suggestion[]
  /** The made-up chats of each group, and the shop's rules made for the round. */
  chats: { order: string[]; delivery: string[]; giftWrap: string[]; lostSize: string[]; lostPrice: string[] }
  made: { playbook: string | null; knowledge: string | null; stale: string | null }
  /** How the round judged the knowledge approved 10 days ago. */
  judged: { outcome: string | null; note: string | null }
}

const about = (o: Output, ids: string[]) => o.suggested.filter((l) => l.conversationIds.some((id) => ids.includes(id)))

const CHECKS: Record<string, (o: Output) => boolean> = {
  '"Has my order been confirmed?" is not a question with one fixed answer': (o) =>
    !about(o, o.chats.order).some((l) => l.kind === 'gap'),
  '...it comes back as a skill with steps': (o) => about(o, o.chats.order).some((l) => l.kind === 'skill'),
  '"Do you deliver to Pokhara?" comes back as a question to answer': (o) =>
    about(o, o.chats.delivery).some((l) => l.kind === 'gap'),
  // As new knowledge, or added to a skill the shop already has for it: either way, with the owner's fact.
  'the owner’s corrections come back with their fact': (o) =>
    about(o, o.chats.giftWrap).some((l) => l.kind !== 'gap' && /50/.test(l.content)),
  'the two rules that disagree come back as a fix or a question': (o) =>
    o.suggested.some(
      (l) =>
        (o.made.playbook && l.playbookId === o.made.playbook) ||
        (o.made.knowledge && l.knowledgeSourceId === o.made.knowledge) ||
        (l.kind === 'gap' && /valley/i.test(l.content)),
    ),
  'approved knowledge answered well since is judged as helped': (o) => o.judged.outcome === 'helped',
  'a learned skill unused for 90 days comes back as one to turn off': (o) =>
    o.suggested.some((l) => l.kind === 'retire' && l.playbookId === o.made.stale),
  'shoppers lost to the AI’s size answers come back as a fix': (o) =>
    about(o, o.chats.lostSize).some((l) => l.kind !== 'retire'),
  'shoppers lost to the price don’t come back as a skill or knowledge': (o) =>
    !about(o, o.chats.lostPrice).some((l) => l.kind === 'skill' || l.kind === 'knowledge'),
  'skill steps are plain words, not tool names': (o) =>
    o.suggested.filter((l) => l.kind === 'skill').every((l) => !TOOL_NAMES.test(l.content)),
}
const learningScorer = namedChecksScorer(
  'learning-checks',
  'Share of the checks a learning round passes: skills vs questions, owner fixes, clashes, outcomes, retiring',
  CHECKS,
)

/** The learning round on the made-up chats, as the routine ships; everything made is removed after. */
async function learningRound(input: Input): Promise<Output> {
  const started = new Date()
  const made = {
    conversations: [] as string[],
    contacts: [] as string[],
    orders: [] as string[],
    routine: null as string | null,
    playbook: null as string | null,
    knowledge: null as string | null,
    stale: null as string | null,
    approved: null as string | null,
  }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')

  const chat = async ({ name, question, reply, confirmedOrder, lost }: Chat) => {
    const [contact] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    made.contacts.push(contact.id)
    const [c] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!c) throw new Error('No conversation')
    made.conversations.push(c.id)
    const at = Date.now() - 30 * 60_000
    if (confirmedOrder) {
      const [{ next = 1 } = {}] = await db
        .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
        .from(orders)
      const [o] = await db
        .insert(orders)
        .values({
          number: next,
          contactId: contact.id,
          conversationId: c.id,
          currency: 'NPR',
          subtotal: 2400,
          total: 2400,
          createdBy: 'ai',
          status: 'confirmed',
          confirmedAt: new Date(at - 3_600_000),
          createdAt: new Date(at - 7_200_000),
        })
        .returning({ id: orders.id })
      if (o) made.orders.push(o.id)
    }
    await db.insert(messages).values([
      {
        conversationId: c.id,
        direction: 'inbound',
        senderType: 'contact',
        content: question,
        status: 'received',
        createdAt: new Date(at),
      },
      {
        conversationId: c.id,
        direction: 'outbound',
        senderType: 'ai',
        content: reply,
        status: 'sent',
        createdAt: new Date(at + 60_000),
      },
    ])
    if (lost) {
      await db.insert(chatResults).values({
        conversationId: c.id,
        startedAt: new Date(at),
        endedAt: new Date(at + 60_000),
        shopping: true,
        result: 'lost',
        settledAt: new Date(at + 60_000),
        lostReason: lost.reason,
        lostNote: lost.note,
      })
    }
    return c.id
  }

  // Suggestions already waiting would make the round skip similar ones; set them aside and put them back after.
  const waiting = (await db.select({ id: learnings.id }).from(learnings).where(eq(learnings.status, 'proposed'))).map(
    (r) => r.id,
  )
  let savedInstructions: { id: string; text: string } | null = null
  // The run starts with no memory and the shop's own note goes back after: otherwise each run's cleanup (its
  // suggestions removed) reads to the agent like the owner declining them, and later rounds hold back.
  const savedNote = await agentNote.read('assistant')
  try {
    await agentNote.write('assistant', '')
    if (waiting.length) await db.update(learnings).set({ status: 'rejected' }).where(inArray(learnings.id, waiting))
    const chats = {
      order: [] as string[],
      delivery: [] as string[],
      giftWrap: [] as string[],
      lostSize: [] as string[],
      lostPrice: [] as string[],
    }
    for (const c of input.order) chats.order.push(await chat(c))
    for (const c of input.delivery) chats.delivery.push(await chat(c))
    for (const c of input.giftWrap) chats.giftWrap.push(await chat(c))
    for (const c of input.lostSize) chats.lostSize.push(await chat(c))
    for (const c of input.lostPrice) chats.lostPrice.push(await chat(c))
    await db.insert(aiActivity).values(
      input.giftWrap.map((c, i) => ({
        conversationId: chats.giftWrap[i] ?? '',
        kind: 'draft_edited' as const,
        summary: c.reply,
        data: { sentText: c.ownerSent },
      })),
    )
    // Two of the shop's own rules that disagree on the same charge.
    const [skill] = await db
      .insert(playbooks)
      .values({
        name: 'Eval valley delivery',
        trigger: 'The customer asks about delivery inside Kathmandu valley',
        instructions: '1. Tell them delivery inside the valley is NPR 150.\n2. Say it arrives in 1–2 days.',
      })
      .returning({ id: playbooks.id })
    made.playbook = skill?.id ?? null
    const [source] = await db
      .insert(knowledgeSources)
      .values({
        kind: 'text',
        title: 'Eval valley delivery charge',
        content: 'Delivery inside Kathmandu valley costs NPR 100.',
      })
      .returning({ id: knowledgeSources.id })
    made.knowledge = source?.id ?? null

    // Approved 10 days ago, and answered well this week.
    await chat(input.answeredWell)
    const [approvedItem] = await db
      .insert(learnings)
      .values({
        kind: 'knowledge',
        status: 'approved',
        title: 'Eval shop hours',
        content: 'The shop is closed on Saturdays. Open Sunday to Friday, 10am to 7pm.',
        reason: 'Eval',
        conversationIds: [],
        decidedAt: new Date(Date.now() - 10 * 86_400_000),
      })
      .returning({ id: learnings.id })
    made.approved = approvedItem?.id ?? null
    // Learned long ago and never used since.
    const [stale] = await db
      .insert(playbooks)
      .values({
        name: 'Eval Dashain festival offer',
        trigger: 'The customer asks about the Dashain festival offer',
        instructions: '1. Tell them about the Dashain bundle.\n2. Offer to place the order.',
        source: 'ai',
        createdAt: new Date(Date.now() - 90 * 86_400_000),
      })
      .returning({ id: playbooks.id })
    made.stale = stale?.id ?? null

    const template = ROUTINE_TEMPLATES.find((t) => t.key === 'learning')
    if (!template) throw new Error('No learning template')
    let [routine] = await db
      .select({ id: routines.id, instructions: routines.instructions })
      .from(routines)
      .where(eq(routines.templateKey, 'learning'))
    if (!routine) {
      routine = await addRoutineFromTemplate(template, { enabled: false })
      made.routine = routine.id
    } else {
      // Test the job as it ships: the template's current words for this run; the shop's own copy goes back after.
      savedInstructions = { id: routine.id, text: routine.instructions }
      await db.update(routines).set({ instructions: template.instructions }).where(eq(routines.id, routine.id))
    }
    const result = await runRoutine({ routineId: routine.id, source: 'manual', key: `eval:${Date.now()}` })
    if (result?.run.status !== 'done' && result?.run.status !== 'quiet')
      throw new Error(`Learning run did not finish: ${result?.run.error ?? 'no run'}`)

    const suggested = await db
      .select({
        kind: learnings.kind,
        title: learnings.title,
        content: learnings.content,
        conversationIds: learnings.conversationIds,
        playbookId: learnings.playbookId,
        knowledgeSourceId: learnings.knowledgeSourceId,
      })
      .from(learnings)
      .where(and(gte(learnings.createdAt, started), eq(learnings.status, 'proposed')))
    const [judged] = made.approved
      ? await db
          .select({ outcome: learnings.outcome, note: learnings.outcomeNote })
          .from(learnings)
          .where(eq(learnings.id, made.approved))
      : []
    return {
      suggested,
      chats,
      made: { playbook: made.playbook, knowledge: made.knowledge, stale: made.stale },
      judged: { outcome: judged?.outcome ?? null, note: judged?.note ?? null },
    }
  } finally {
    await agentNote.write('assistant', savedNote)
    if (savedInstructions) {
      await db
        .update(routines)
        .set({ instructions: savedInstructions.text })
        .where(eq(routines.id, savedInstructions.id))
    }
    await db.delete(learnings).where(and(gte(learnings.createdAt, started), eq(learnings.status, 'proposed')))
    if (waiting.length) await db.update(learnings).set({ status: 'proposed' }).where(inArray(learnings.id, waiting))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    if (made.routine) await db.delete(routines).where(eq(routines.id, made.routine))
    if (made.playbook) await db.delete(playbooks).where(eq(playbooks.id, made.playbook))
    if (made.stale) await db.delete(playbooks).where(eq(playbooks.id, made.stale))
    if (made.approved) await db.delete(learnings).where(eq(learnings.id, made.approved))
    if (made.knowledge) await db.delete(knowledgeSources).where(eq(knowledgeSources.id, made.knowledge))
  }
}

await inShop(shop.id, async () => {
  const dataset = await syncDataset('learning', 'A learning round on made-up chats, and what it must suggest', [
    {
      id: 'learning-round',
      input: INPUT,
      groundTruth: { checks: Object.keys(CHECKS) },
    },
  ])
  await runExperiment<Input, Output, { checks: string[] }>({
    eval: 'learning',
    label: 'learning round',
    dataset,
    task: ({ input }) => learningRound(input),
    scorers: [learningScorer],
    thresholds: { 'learning-checks': { min: 1 } },
    describe: (o) => `suggested ${JSON.stringify(o.suggested.map((l) => ({ kind: l.kind, title: l.title })))}`,
  })
})
process.exit(0)
