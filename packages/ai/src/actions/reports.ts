import {
  eq,
  getDb,
  saveReport as insertReport,
  deleteReport as removeReport,
  reportFilePaths,
  reports,
} from '@harbor/db'
import { type MadeItem, type ReportSchedule, reportScheduleSchema, reportTitle } from '@harbor/shared'
import { deleteUpload } from '@harbor/storage'
import { toAISdkMessages } from '@mastra/ai-sdk/ui'
import { z } from 'zod'
import { changeTool } from '../change-tool.ts'
import { type ChatMessage, captureRecipe } from '../reports/recipe.ts'
import { queueReportRun } from '../reports/run.ts'
import { describeSchedule, removeRoutine, setReportSchedule } from '../reports/schedule.ts'

type Ctx = {
  requestContext?: { get(key: string): unknown }
  agent?: { getMessages?: () => readonly unknown[] }
}
const text = (c: Ctx, key: string) => {
  const value = c.requestContext?.get(key)
  return typeof value === 'string' && value ? value : undefined
}

/**
 * The chat the report is saved from: the one this run is in (the Assistant asked to save its answer), or the one the
 * Save button names. Only the asker's own chats.
 */
async function chatMessages(input: { chat?: string }, context: Ctx): Promise<ChatMessage[] | null> {
  const userId = text(context, 'userId')
  if (!input.chat) {
    const live = context.agent?.getMessages?.()
    if (live) return toAISdkMessages(live as never, { version: 'v7' }) as ChatMessage[]
  }
  const chat = input.chat ?? text(context, 'askChat')
  if (!userId || !chat) return null
  // Lazy: index.ts builds the Mastra instance, which imports this file.
  const { assistantChatMessages, findAppChat } = await import('../index.ts')
  const found = await findAppChat(userId, chat)
  if (!found) return null
  return (await assistantChatMessages({ userId, agentKey: found.agentKey, chat: found.chatId })) as ChatMessage[]
}

const saveReportInput = z.object({
  title: reportTitle.describe('A short name in the owner’s words, e.g. "Weekly sales by category"'),
  chat: z.string().optional().describe('Leave out'),
  answer: z.string().optional().describe('Leave out'),
  schedule: reportScheduleSchema
    .optional()
    .describe('When the owner asked for it to run by itself and be sent to them; leave out otherwise'),
})

/**
 * Saves the answer the Assistant just gave (its numbers, its files) as a report the owner can run again from the
 * Reports page. The server reads what actually ran in the chat (queries, sandbox commands, shared files) from the
 * turn's tool calls, so re-runs are plain code: no AI, same steps on fresh data. Same as the Save button on an answer.
 */
const saveReport = changeTool({
  id: 'save-report',
  page: '/reports',
  permission: ['create', 'Report'],
  refused: 'You do not have permission to save reports',
  description:
    'Save your latest answer that looked at shop data or made a file (a table, chart, spreadsheet or PDF) as a ' +
    'report the owner can run again on fresh data from Reports, with no AI. Give only a title: what ran is read ' +
    'from this chat. Use it when the owner asks to save, keep or reuse a report.',
  inputSchema: saveReportInput,
  check: async ({ title, schedule }) => ({
    card: {
      title: `Save “${title}” as a report?`,
      link: '/reports?view=saved',
      notes: [
        schedule ? `Runs by itself: ${describeSchedule(schedule)}.` : 'Runs again on fresh data from Reports.',
        'No AI when it runs again.',
      ],
      undo: 'no',
    },
  }),
  execute: async (input, mastra) => {
    // Mastra's tool context also carries the run's messages (getMessages), beyond what changeTool types.
    const context = mastra as Ctx
    const messages = await chatMessages(input, context)
    if (!messages) return { ok: false as const, error: 'That chat is gone' }
    const captured = captureRecipe(messages, input.answer)
    if ('error' in captured) return { ok: false as const, error: captured.error }
    const id = await insertReport(getDb(), {
      title: input.title,
      question: captured.question,
      recipe: captured.recipe,
      sourceChatId: input.chat ?? text(context, 'askChat'),
      userId: text(context, 'userId'),
    })
    if (input.schedule) await setReportSchedule(id, input.schedule, text(context, 'userId'))
    // Its first run on fresh data starts at once, so its page has files when the owner opens it.
    await queueReportRun(id).catch(() => undefined)
    const link = `/reports/saved/${id}`
    const made: MadeItem = { kind: 'report', name: input.title, link }
    return { ok: true as const, reportId: id, done: `Saved “${input.title}” to Reports.`, link, made }
  },
})

const titleOf = async (id: string) =>
  (await getDb().select({ title: reports.title }).from(reports).where(eq(reports.id, id)))[0]?.title

const scheduleInput = z.object({
  report: z.uuid().describe('The report’s id (from its link /reports/saved/<id>)'),
  schedule: reportScheduleSchema.nullable().describe('null stops it running by itself'),
})

/**
 * Makes a saved report run by itself and be sent to the owner (Telegram, email, the bell), or stops it. Each run is
 * the saved recipe on fresh data, with no AI. Same as Schedule on the report's page.
 */
const scheduleReport = changeTool({
  id: 'schedule-report',
  page: '/reports',
  permission: ['update', 'Report'],
  refused: 'You do not have permission to change reports',
  description:
    'Make a saved report run by itself on a schedule and be sent to the owner (Telegram, email, the bell), ' +
    'optionally only when its numbers change; or stop it with schedule null. To save a new one, use save-report.',
  inputSchema: scheduleInput,
  check: async ({ report, schedule }) => {
    const title = await titleOf(report)
    if (!title) return { error: 'No such report' }
    return {
      card: schedule
        ? { title: `Send “${title}” by itself?`, notes: [`${describeSchedule(schedule)}.`], undo: 'yes' }
        : { title: `Stop sending “${title}”?`, undo: 'yes' },
    }
  },
  execute: async ({ report, schedule }, mastra) => {
    const title = await titleOf(report)
    if (!title || !(await setReportSchedule(report, schedule as ReportSchedule | null, text(mastra as Ctx, 'userId'))))
      return { ok: false as const, error: 'No such report' }
    return {
      ok: true as const,
      done: schedule ? `“${title}”: ${describeSchedule(schedule)}.` : `“${title}” no longer runs by itself.`,
      link: `/reports/saved/${report}`,
    }
  },
})

/** Deletes a saved report and its runs. Same as Delete on the report's page. */
const deleteReport = changeTool({
  id: 'delete-report',
  page: '/reports',
  permission: ['delete', 'Report'],
  refused: 'You do not have permission to delete reports',
  description: 'Delete a saved report and its past runs, by its id (from its link /reports/saved/<id>).',
  inputSchema: z.object({ report: z.uuid().describe('The report’s id') }),
  check: async ({ report }) => {
    const title = await titleOf(report)
    if (!title) return { error: 'No such report' }
    return {
      card: {
        title: `Delete the report “${title}”?`,
        notes: ['Its past runs, files and schedule go too.'],
        risk: 'medium',
        undo: 'no',
      },
    }
  },
  execute: async ({ report }) => {
    const [row] = await getDb()
      .select({ title: reports.title, routineId: reports.routineId })
      .from(reports)
      .where(eq(reports.id, report))
    const files = row ? await reportFilePaths(getDb(), report) : []
    if (!row || !(await removeReport(getDb(), report))) return { ok: false as const, error: 'No such report' }
    // Its runs' files go too; one that's already gone is fine.
    await Promise.all(files.map((path) => deleteUpload(path).catch(() => undefined)))
    // Its schedule goes with it.
    if (row.routineId) await removeRoutine(row.routineId)
    const { title } = row
    return { ok: true as const, done: `Deleted the report “${title}”.` }
  },
})

export const reportActions = { saveReport, scheduleReport, deleteReport }
