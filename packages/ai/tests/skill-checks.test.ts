/**
 * A skill's "must happen before" lines, in code: the action waits while a line isn't done and the AI hears what's
 * missing, goes ahead once all are, a skill counts when loaded or when the chat matches it, each wait in a real chat
 * leaves a quiet line, and the third goes to a person. Whether a line is done, or a chat matches a skill, is a model's
 * call (the skill-checks eval); here it is stubbed, so only our code runs. A throwaway skill and chat in the dev shop,
 * removed after.
 */

import { contacts, conversations, eq, getDb, inboxes, messages, playbooks } from '@harbor/db'
import { RequestContext } from '@mastra/core/request-context'
import { afterEach, expect, it, vi } from 'vitest'
import { judge } from '../src/guardrails/second-opinion.ts'
import { beforeSkillAction, type CheckChat } from '../src/skill-checks.ts'
import { inDevShop } from './shop.ts'

// The model's answers, stubbed (the whole module, so no model is ever reached): each test says what they are.
vi.mock('../src/guardrails/second-opinion.ts', () => {
  const noModel = async () => {
    throw new Error('No model calls in tests')
  }
  return {
    UNSURE: [0.15, 0.85],
    isUnsure: () => false,
    secondOpinion: noModel,
    decisionsOpinion: noModel,
    judge: vi.fn(async () => false),
  }
})
afterEach(() => vi.mocked(judge).mockReset())
/** The model's answers: does the chat match the skill, and is each line done. */
const answers = ({ matches, done }: { matches: boolean; done: boolean }) =>
  vi
    .mocked(judge)
    .mockImplementation(async (question) => (question.instructions.startsWith('Does this chat match') ? matches : done))

const SKILL = {
  name: 'Test taking an order',
  trigger: 'The customer wants to buy something',
  instructions: 'Ask size and colour, then get the delivery address and how they will pay, then place the order.',
  checks: [
    {
      action: 'place-order' as const,
      needs: ['Customer confirmed the delivery address', 'Customer chose how to pay (cash on delivery or online)'],
    },
  ],
}
const ORDER = { items: [{ variantId: 'v1', quantity: 1 }], customerName: 'Sita', address: 'Baneshwor, Kathmandu' }
const CHAT: CheckChat = [
  { from: 'customer', text: 'I want the red kurta in M' },
  { from: 'customer', text: 'ok order it' },
]

/** Runs `fn` with the throwaway skill in the dev shop, then removes it. */
function withSkill(fn: () => Promise<void>) {
  return inDevShop(async () => {
    const db = getDb()
    const [skill] = await db.insert(playbooks).values(SKILL).returning({ id: playbooks.id })
    if (!skill) throw new Error('No skill')
    try {
      await fn()
    } finally {
      await db.delete(playbooks).where(eq(playbooks.id, skill.id))
    }
  })
}

/** The hook as the sales agent runs it before a tool: a practice chat, or a real one by its id. */
function tryAction(opts: { tool?: string; loaded?: boolean; chat?: CheckChat; conversationId?: string } = {}) {
  const requestContext = new RequestContext()
  if (opts.conversationId) requestContext.set('conversationId', opts.conversationId)
  else {
    requestContext.set('test', true)
    requestContext.set('chat', opts.chat ?? CHAT)
  }
  if (opts.loaded !== false) requestContext.set('skillsUsed', new Set(['test-taking-an-order']))
  return beforeSkillAction({ toolName: opts.tool ?? 'place-order', input: ORDER, context: { requestContext } } as never)
}

it('holds back the action while a line isn’t done, and tells the AI what’s missing', () =>
  withSkill(async () => {
    answers({ matches: true, done: false })
    // As the model names it in a run: the tool's key in the agent's list.
    const result = await tryAction({ tool: 'placeOrderTool' })
    expect(result?.proceed).toBe(false)
    expect(JSON.stringify(result?.output)).toMatch(/address/i)
  }))

it('lets the action go once every line is done', () =>
  withSkill(async () => {
    answers({ matches: true, done: true })
    expect(await tryAction()).toBeUndefined()
  }))

it('doesn’t hold back an action the skill has no lines for', () =>
  withSkill(async () => {
    answers({ matches: true, done: false })
    expect(await tryAction({ tool: 'start-return' })).toBeUndefined()
  }))

it('applies a skill the AI didn’t load when the chat matches it, and not when it doesn’t', () =>
  withSkill(async () => {
    answers({ matches: true, done: false })
    expect((await tryAction({ loaded: false }))?.proceed).toBe(false)
    answers({ matches: false, done: false })
    expect(await tryAction({ loaded: false })).toBeUndefined()
  }))

it('leaves a quiet line for each wait in a real chat, and hands it to a person at the third', () =>
  withSkill(async () => {
    const db = getDb()
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const [contact] = await db.insert(contacts).values({ name: 'Test Hari' }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    try {
      await db.insert(messages).values(
        CHAT.map((line) => ({
          conversationId: chat.id,
          direction: 'inbound' as const,
          senderType: 'contact' as const,
          content: line.text,
          status: 'sent' as const,
        })),
      )
      answers({ matches: true, done: false })
      const tries = []
      for (let i = 0; i < 3; i++) tries.push(await tryAction({ conversationId: chat.id }))
      const notes = await db
        .select({ content: messages.content })
        .from(messages)
        .where(eq(messages.conversationId, chat.id))
      expect(notes.filter((n) => n.content.startsWith('Waiting before'))).toHaveLength(3)
      expect(tries[1]?.proceed).toBe(false)
      expect(JSON.stringify(tries[2]?.output)).toMatch(/handed/i)
      const [after] = await db
        .select({ ai: conversations.aiEnabled })
        .from(conversations)
        .where(eq(conversations.id, chat.id))
      expect(after?.ai).toBe(false)
    } finally {
      await db.delete(conversations).where(eq(conversations.id, chat.id))
      await db.delete(contacts).where(eq(contacts.id, contact.id))
    }
  }))
