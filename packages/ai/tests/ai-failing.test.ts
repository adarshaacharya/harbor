/**
 * The alert when the AI itself keeps failing. Ways it could go wrong: it fires on one or two failures (noise), it
 * never fires, or it fires again on every failure after (a flood). Three in 30 minutes tell the owners once.
 */
import { aiActivity, alertIfAiFailing, conversations, getDb, inArray, notifications, sql } from '@harbor/db'
import { expect, it } from 'vitest'
import { inDevShop } from './shop.ts'

/** Only the test owner hears it: no Telegram or push linked, so no real person is alerted. */
const TEST_OWNER = ['e2e-owner']

it('tells the owners once when 3 replies fail in 30 minutes', () =>
  inDevShop(async () => {
    const db = getDb()
    const [chat] = await db.select({ id: conversations.id }).from(conversations).limit(1)
    if (!chat) throw new Error('The dev shop needs a chat')
    // Earlier alerts in this dev shop would keep a new one quiet.
    await db.delete(notifications).where(sql`${notifications.kind} = 'ai_failing'`)
    const failed = () =>
      db
        .insert(aiActivity)
        .values({ conversationId: chat.id, kind: 'handed_over', summary: 'test', data: { handover: 'ai-error' } })
        .returning({ id: aiActivity.id })
    const made: string[] = []
    try {
      for (let i = 0; i < 2; i++) made.push(...(await failed()).map((r) => r.id))
      expect(await alertIfAiFailing(db, TEST_OWNER)).toBe(false)
      made.push(...(await failed()).map((r) => r.id))
      expect(await alertIfAiFailing(db, TEST_OWNER)).toBe(true)
      made.push(...(await failed()).map((r) => r.id))
      expect(await alertIfAiFailing(db, TEST_OWNER)).toBe(false)
    } finally {
      await db.delete(aiActivity).where(inArray(aiActivity.id, made))
      await db.delete(notifications).where(sql`${notifications.kind} = 'ai_failing'`)
    }
  }))
