import type { ReportFileKind, ReportRecipe } from '@harbor/shared'

/**
 * Reading a saved report's recipe out of an Assistant chat: the tool calls of the turn being saved, as the chat
 * stored them (AI SDK UI message parts). Only what actually ran and worked is kept, never text the model wrote
 * about it, so a re-run does exactly what the chat did.
 */

type Part = { type: string; toolCallId?: string; state?: string; input?: unknown; output?: unknown; text?: string }
export type ChatMessage = { id?: string; role: string; parts: unknown[] }

/** A tool part's name, by the key the agent gave it or its id (routines and the chat name some differently). */
const TOOLS = {
  copy: new Set(['copyToSandbox', 'copy-to-sandbox']),
  query: new Set(['queryShopData', 'query-shop-data']),
  share: new Set(['shareSandboxFile', 'share-sandbox-file']),
  command: new Set(['mastra_workspace_execute_command']),
}
const nameOf = (part: Part) => (part.type.startsWith('tool-') ? part.type.slice(5) : '')
const done = (part: Part) => part.state === 'output-available'
const ok = (part: Part) => done(part) && (part.output as { ok?: unknown } | null)?.ok === true
const input = (part: Part) => (part.input ?? {}) as Record<string, unknown>

/** The command tool answers a failed command with its exit code on the last line. */
const failed = (output: unknown) => typeof output !== 'string' || /Exit code: -?\d+\s*$/.test(output)
/** Looking at files changes nothing a re-run needs. */
const looksOnly = (command: string) =>
  /^\s*(ls|head|tail|wc|file|pwd|du|stat)\b/.test(command) || (/^\s*cat\s/.test(command) && !command.includes('>'))

export const fileKind = (path: string): ReportFileKind =>
  /\.(png|jpe?g)$/i.test(path) ? 'image' : /\.pdf$/i.test(path) ? 'pdf' : /\.xlsx$/i.test(path) ? 'sheet' : 'csv'

type Steps = { copies: { sql: string; file: string }[]; queries: string[]; commands: string[]; shared: string[] }

function stepsOf(message: ChatMessage): Steps {
  const steps: Steps = { copies: [], queries: [], commands: [], shared: [] }
  for (const raw of message.parts) {
    const part = raw as Part
    const name = nameOf(part)
    const args = input(part)
    if (TOOLS.copy.has(name) && ok(part)) steps.copies.push({ sql: String(args.sql), file: String(args.file) })
    else if (TOOLS.query.has(name) && ok(part)) steps.queries.push(String(args.sql))
    else if (TOOLS.share.has(name) && ok(part)) steps.shared.push(String(args.path))
    else if (TOOLS.command.has(name) && done(part) && !failed(part.output)) {
      const command = String(args.command ?? '')
      if (command && !looksOnly(command)) steps.commands.push(command)
    }
  }
  return steps
}

const hasWork = (s: Steps) => s.copies.length + s.queries.length + s.shared.length > 0

/** Paths a command reads that it doesn't write: data files and scripts an earlier turn made. */
const pathsIn = (command: string) =>
  [...command.matchAll(/(?:^|[\s'"(=])((?:data|out)\/[\w./-]+|[\w-]+\.py)\b/g)].map((m) => m[1] as string)
const writes = (command: string, path: string) =>
  new RegExp(`>\\s*['"]?${path.replaceAll('.', '\\.')}\\b`).test(command)

export type CapturedReport = { recipe: ReportRecipe; question: string | null }

/**
 * The recipe of one turn: the one holding `toolCallId` (the Save button on that answer), or else the latest turn
 * that looked at shop data or shared a file (the Assistant's save-report, asked after the answer). Data files and
 * scripts that turn used but an earlier turn made come along, so the recipe runs on its own.
 */
export function captureRecipe(messages: ChatMessage[], toolCallId?: string): CapturedReport | { error: string } {
  const at = toolCallId
    ? messages.findIndex((m) => m.role === 'assistant' && m.parts.some((p) => (p as Part).toolCallId === toolCallId))
    : messages.findLastIndex((m) => m.role === 'assistant' && hasWork(stepsOf(m)))
  const turn = messages[at]
  if (!turn) return { error: 'There’s no answer with shop data or a file to save yet' }
  const steps = stepsOf(turn)
  if (!hasWork(steps))
    return { error: 'That answer didn’t look at shop data or make a file, so there’s nothing to re-run' }

  // What the turn's commands need from earlier turns: the latest copy of each data file, the latest script write.
  const earlier = messages
    .slice(0, at)
    .filter((m) => m.role === 'assistant')
    .map(stepsOf)
  const copies = new Map<string, string>()
  const scripts: string[] = []
  const used = new Set(steps.commands.flatMap(pathsIn))
  for (const path of used) {
    const file = path.replace(/^data\//, '')
    if (path.startsWith('data/') && !steps.copies.some((c) => c.file === file)) {
      const sql = earlier.flatMap((s) => s.copies).findLast((c) => c.file === file)?.sql
      if (sql) copies.set(file, sql)
    }
    if (!steps.commands.some((c) => writes(c, path))) {
      const write = earlier.flatMap((s) => s.commands).findLast((c) => writes(c, path))
      if (write) scripts.push(write)
    }
  }

  const queries = [
    ...[...copies].map(([file, sql]) => ({ sql, file })),
    ...steps.copies,
    ...steps.queries.map((sql, i) => ({ sql, file: `answer${steps.queries.length > 1 ? `-${i + 1}` : ''}.csv` })),
  ]
  // Shared files are what it made; with none, the numbers it looked up are kept as CSV.
  const outputs = steps.shared.length
    ? [...new Set(steps.shared)].map((path) => ({ path, kind: fileKind(path) }))
    : queries.map((q) => ({ path: `data/${q.file}`, kind: 'csv' as const }))

  const asked = messages
    .slice(0, at)
    .findLast((m) => m.role === 'user')
    ?.parts.flatMap((p) => ((p as Part).type === 'text' ? [String((p as Part).text ?? '')] : []))
    .join(' ')
    .trim()
  return {
    recipe: { queries, commands: [...scripts, ...steps.commands], outputs },
    question: asked ? asked.slice(0, 500) : null,
  }
}
