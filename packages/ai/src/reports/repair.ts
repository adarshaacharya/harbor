import { log } from '@harbor/log'
import type { ReportRecipe } from '@harbor/shared'
import { RequestContext } from '@mastra/core/request-context'
import { type ChatMessage, captureRecipe } from './recipe.ts'

/**
 * One try at fixing a saved report whose recipe broke (a renamed column, a missing table): the routine agent, with
 * the shop-data and files tools, gets the owner's question, the old steps and the error, and makes the same files
 * again. What it ran is read back from its tool calls, exactly as a chat answer is saved, so the fixed recipe is
 * plain code again from the next run on. Null when it couldn't.
 */
export async function repairRecipe(report: {
  id: string
  title: string
  question: string | null
  recipe: ReportRecipe
  routineId: string | null
  error: string
}): Promise<ReportRecipe | null> {
  const old = report.recipe
  const files = old.outputs.map((o) => o.path)
  const instructions = [
    `The saved report "${report.title}" broke and must make the same files again on today's data.`,
    report.question ? `The owner asked: "${report.question}"` : '',
    `It failed with: ${report.error}`,
    'Its old steps:',
    ...old.queries.map((q) => `- data/${q.file} from SQL: ${q.sql}`),
    ...old.commands.map((c) => `- command: ${c}`),
    `Files it must make: ${files.join(', ')}`,
    'Find what changed (look at the tables with query-shop-data), then do the steps again with the fix, in your own sandbox: copy each data file in with copy-to-sandbox under the same name, write and run the script, and share each file in out/ with share-sandbox-file under the same name. For a report that is only tables (files in data/), run each fixed query with query-shop-data instead.',
    'Keep the same files, columns and meaning; change only what is needed. If it can’t be fixed, say why.',
  ]
    .filter(Boolean)
    .join('\n')

  const requestContext = new RequestContext()
  requestContext.set('routineId', report.routineId ?? '')
  requestContext.set('routineName', `Fix the report ${report.title}`)
  requestContext.set('agentKey', 'assistant')
  requestContext.set('instructions', instructions)
  requestContext.set('toolsets', ['shop', 'files'])
  requestContext.set('actions', [])
  requestContext.set('outcome', {})
  requestContext.set('sharedFiles', [])
  requestContext.set('guarded', new Map())
  // Its own sandbox, apart from the report's run and the owner's chats.
  requestContext.set('userId', `report-fix-${report.id}`)

  try {
    const { getMastra } = await import('../index.ts')
    const guarded = requestContext.get('guarded') as Map<string, string>
    const result = await getMastra()
      .getAgentById('routine-agent')
      .generate('Fix the report now.', {
        requestContext,
        maxSteps: 16,
        tracingOptions: { rootSpanName: `report fix: ${report.title}` },
        // Nobody is there to approve: outside services' tools never run here.
        hooks: {
          beforeToolCall: async ({ toolName }) =>
            guarded.has(toolName)
              ? { proceed: false, output: { ok: false, error: 'Not while fixing a report' } }
              : undefined,
        },
      })
    // Its tool calls as one chat answer, after the old steps (so data files and scripts it reused come along).
    const results = new Map(
      result.steps.flatMap((s) => s.toolResults.map((r) => [r.payload.toolCallId, r.payload.result] as const)),
    )
    const parts = result.steps.flatMap((s) =>
      s.toolCalls.map((c) => ({
        type: `tool-${c.payload.toolName}`,
        toolCallId: c.payload.toolCallId,
        state: results.has(c.payload.toolCallId) ? 'output-available' : 'input-available',
        input: c.payload.args,
        output: results.get(c.payload.toolCallId),
      })),
    )
    const before = {
      role: 'assistant',
      parts: [
        ...old.queries.map((q, i) => ({
          type: 'tool-copyToSandbox',
          toolCallId: `old-${i}`,
          state: 'output-available',
          input: { sql: q.sql, file: q.file },
          output: { ok: true },
        })),
        ...old.commands.map((command, i) => ({
          type: 'tool-mastra_workspace_execute_command',
          toolCallId: `old-cmd-${i}`,
          state: 'output-available',
          input: { command },
          output: '',
        })),
      ],
    }
    const messages: ChatMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: report.question ?? report.title }] },
      before,
      { role: 'assistant', parts },
    ]
    const captured = captureRecipe(messages)
    if ('error' in captured) return null
    // Only a fix that makes the same files counts.
    const made = new Set(captured.recipe.outputs.map((o) => o.path.split('/').pop()))
    if (!files.every((f) => made.has(f.split('/').pop()))) return null
    // A table report's query files keep their old names, so its files stay the same.
    if (!old.commands.length && captured.recipe.queries.length === old.queries.length) {
      return {
        ...captured.recipe,
        queries: captured.recipe.queries.map((q, i) => ({ ...q, file: old.queries[i]?.file ?? q.file })),
        outputs: old.outputs,
      }
    }
    return captured.recipe
  } catch (err) {
    log.warn('[reports] repair failed', err instanceof Error ? err.message : err)
    return null
  }
}
