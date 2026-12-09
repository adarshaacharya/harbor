import { addExpense, getDb, getWorkspace } from '@harbor/db'
import { formatMoney } from '@harbor/shared'
import { defineAbilityFor } from '@harbor/shared/ability'
import { z } from 'zod'
import { type ChangeCheck, changeTool } from './change-tool.ts'

type Ctx = { requestContext?: { get(key: string): unknown } }
const may = (c: Ctx) =>
  defineAbilityFor({
    id: String(c.requestContext?.get('userId') ?? ''),
    role: String(c.requestContext?.get('role') ?? 'agent'),
  }).can('update', 'Workspace')

const input = z.object({
  amount: z.number().positive().max(1_000_000_000).describe('What it cost, in the shop’s currency'),
  category: z.string().trim().min(1).max(60).describe('What it was for, in the owner’s words, e.g. "Packaging"'),
  spentOn: z.iso.date().describe('The day it was spent (YYYY-MM-DD); today when they don’t say'),
  note: z.string().trim().max(300).optional().describe('Who it was paid to, or the bill number'),
})

/**
 * An expense the owner tells the AI about or sends a bill photo of (Lifetimely's and EverCFO's expenses): recorded
 * on the Money page once they approve the card, where it comes off what's left after costs. It moves no money.
 */
const recordExpense = changeTool({
  id: 'record-expense',
  description:
    'Record something the shop spent outside its orders (rent, ads, packaging, wages) on the Money page: from the ' +
    'owner’s words or a bill photo they sent (read it first). One expense per call.',
  inputSchema: input,
  check: async (i): Promise<ChangeCheck> => {
    const { currency } = await getWorkspace(getDb())
    return {
      card: {
        title: `Record ${formatMoney(i.amount, currency)} for ${i.category}`,
        link: '/money?tab=expenses',
        rows: [{ name: 'Spent on', to: i.spentOn }, ...(i.note ? [{ name: 'Note', to: i.note }] : [])],
        risk: 'low',
        undo: 'yes',
      },
    }
  },
  execute: async (i, context) => {
    if (!may(context)) return { ok: false, error: 'Only an owner or admin can record expenses' }
    const db = getDb()
    const { currency } = await getWorkspace(db)
    await addExpense(
      db,
      { ...i, currency },
      { createdBy: 'ai', userId: String(context.requestContext?.get('userId') ?? '') || null },
    )
    return { ok: true, done: 'Recorded on the Money page.', link: '/money?tab=expenses' }
  },
})

/** Recording expenses: for the owner's agents. */
export const expenseTools = { recordExpense }
