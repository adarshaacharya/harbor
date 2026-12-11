import { createHash } from 'node:crypto'
import { AnalystQueryError, getDb, requireShopId, runAnalystQuery } from '@harbor/db'
import { env, sandboxConfigured } from '@harbor/env'
import { mimeTypeOf, saveUpload, sniffImage } from '@harbor/storage'
import type { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import {
  type CommandResult,
  type ExecuteCommandOptions,
  MastraSandbox,
  type ProviderStatus,
  type SandboxFileInput,
  type SandboxStartResult,
  Workspace,
} from '@mastra/core/workspace'
import { z } from 'zod'

/**
 * The owner assistant's sandbox: a separate service (apps/sandbox) with Python and the data packages, no internet
 * and no keys. Each shop's assistant gets a session folder there; shop data goes in as CSV through the same
 * read-only, shop-limited access as the SQL tool, and finished files come back out to storage.
 */

type Json = Record<string, unknown>

async function call<T extends Json>(path: string, init: { method?: string; body?: Json; timeoutMs?: number } = {}) {
  // The tools hand this to the assistant as their error, so it can tell the owner instead of retrying.
  if (!sandboxConfigured) throw new Error('This install has no sandbox, so files, charts and spreadsheets are off')
  const res = await fetch(`${env.SANDBOX_URL.replace(/\/$/, '')}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${env.SANDBOX_TOKEN}`, 'Content-Type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
  }).catch((err: Error) => {
    throw new Error(`The sandbox isn't reachable (${err.message})`)
  })
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok || body.error) throw new Error(body.error ?? `The sandbox answered ${res.status}`)
  return body
}

/** What the System page shows: whether the sandbox answers, and with which Python and packages. */
export async function sandboxHealth() {
  const started = Date.now()
  const body = await call<{ ok: boolean; python: string; packages: Record<string, string | null>; isolation: string }>(
    '/health',
    { timeoutMs: 15_000 },
  )
  return { ...body, ms: Date.now() - started }
}

/** What the sandbox answers for a session it deleted (see `live`). */
const NO_SESSION = 'No such session'

/** One session folder in the sandbox, reached through Mastra's sandbox interface. */
export class ShopSandbox extends MastraSandbox {
  readonly id: string
  readonly name = 'Shop sandbox'
  readonly provider = 'harbor-sandbox'
  status: ProviderStatus = 'pending'

  constructor(id: string) {
    super({ name: 'ShopSandbox', workingDirectory: '.' })
    this.id = id
  }

  async start(): Promise<SandboxStartResult> {
    this.status = 'starting'
    const { outcome } = await call<{ outcome: 'created' | 'connected' }>(`/sessions/${this.id}`, { method: 'POST' })
    this.status = 'running'
    return { outcome }
  }

  /**
   * Runs a call on the session, starting it first if needed. The sandbox deletes sessions left idle for 15 minutes
   * while this object still thinks it's running, so a call the sandbox no longer knows starts a fresh session and
   * tries once more (files from before are gone; the assistant copies data in again).
   */
  private async live<T>(run: () => Promise<T>): Promise<T> {
    if (this.status !== 'running') await this.start()
    try {
      return await run()
    } catch (err) {
      if (!(err instanceof Error) || err.message !== NO_SESSION) throw err
      // Mastra's start() does nothing for a sandbox marked running.
      this.status = 'stopped'
      await this.start()
      return run()
    }
  }

  async executeCommand(
    command: string,
    args: string[] = [],
    options: ExecuteCommandOptions = {},
  ): Promise<CommandResult> {
    const timeoutMs = options.timeout ?? 120_000
    const r = await this.live(() =>
      call<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean; durationMs: number }>(
        `/sessions/${this.id}/exec`,
        {
          method: 'POST',
          body: { command, args, cwd: options.cwd, timeoutMs, env: options.env },
          timeoutMs: timeoutMs + 15_000,
        },
      ),
    )
    options.onStdout?.(r.stdout)
    options.onStderr?.(r.stderr)
    return {
      success: r.exitCode === 0,
      exitCode: r.exitCode,
      stdout: r.stdout,
      stderr: r.stderr,
      executionTimeMs: r.durationMs,
      timedOut: r.timedOut,
      command,
      args,
    }
  }

  async writeFiles(files: SandboxFileInput[]) {
    await this.live(() =>
      call(`/sessions/${this.id}/files`, {
        method: 'PUT',
        body: {
          files: files.map((f) => ({ path: f.path, content: Buffer.from(f.content).toString('base64') })),
        },
        timeoutMs: 60_000,
      }),
    )
  }

  async readFile(path: string) {
    const { content } = await this.live(() =>
      call<{ content: string }>(`/sessions/${this.id}/files?path=${encodeURIComponent(path)}`, { timeoutMs: 60_000 }),
    )
    return Buffer.from(content, 'base64')
  }

  async destroy() {
    this.status = 'destroying'
    await call(`/sessions/${this.id}`, { method: 'DELETE' }).catch(() => undefined)
    this.status = 'destroyed'
  }

  getInstructions() {
    return [
      'Sandbox: Linux with Python 3 and pandas, openpyxl, xlsxwriter, matplotlib, reportlab and pdfplumber. No internet; you cannot install packages.',
      'Your folder has data/ (shop data you copied in with copy-to-sandbox), uploads/ (files the owner attached; each message gives their paths) and out/ (put finished files here).',
      'Write a short script to a file and run it with python3, rather than long one-liners. Each command has 2 minutes.',
    ].join(' ')
  }
}

/** A session per shop and teammate: their files stay theirs, and the shop's data never mixes with another's. */
const sessionFor = (userId: string) =>
  `s${createHash('sha256').update(`${requireShopId()}:${userId}`).digest('hex').slice(0, 32)}`
const sessionOf = (requestContext: RequestContext) => sessionFor(String(requestContext.get('userId') ?? 'routine'))

const sandboxes = new Map<string, ShopSandbox>()
const sandboxById = (id: string) => {
  let sandbox = sandboxes.get(id)
  if (!sandbox) {
    sandbox = new ShopSandbox(id)
    sandboxes.set(id, sandbox)
  }
  return sandbox
}
const sandboxFor = (requestContext: RequestContext) => sandboxById(sessionOf(requestContext))

/** A file from the teammate's sandbox, for tools that act on what the sandbox worked out. */
export const readSandboxFile = (requestContext: RequestContext, path: string) =>
  sandboxFor(requestContext).readFile(path)

/**
 * A file the owner sent, as a path in their sandbox: where Mastra's FileUploadProcessor put an attachment
 * (uploads/<chat>/<hash>.<ext>, often written as the full path), or data/inbox/ for one a script put there.
 */
export const ownerFilePath = (extensions: string) =>
  new RegExp(
    `^(?:/[\\w./-]+/)?(?:uploads/[\\w.-]{1,200}/[0-9a-f]{64}|data/inbox/[\\w.-]{1,80})\\.(?:${extensions})$`,
    'i',
  )

/** A saved report's own session (`report-<id>`), apart from any teammate's: its runs never touch their files. */
export const reportSandbox = (reportId: string) => new ShopSandbox(`report-${reportId}`)

/** Puts files in data/inbox/ of a teammate's sandbox: for evals, which set up files the way a script would. */
export async function putInSandbox(userId: string, files: { name: string; bytes: Uint8Array }[]) {
  if (!files.length) return
  await sandboxById(sessionFor(userId)).writeFiles(
    files.map((f) => ({ path: `data/inbox/${f.name}`, content: Buffer.from(f.bytes) })),
  )
}

/** Runs one command in a teammate's sandbox session, e.g. for an eval to set up a file the way an owner would. */
export const runInSandbox = (userId: string, command: string, args: string[] = []) =>
  sandboxById(sessionFor(userId)).executeCommand(command, args)

/**
 * The workspace the owner assistant (and routines with the files toolset) run commands in. Customer-facing agents
 * never get one. `enabled` decides per request whether its command tool is offered.
 */
export const shopWorkspace = (enabled?: (get: (key: string) => unknown) => boolean) =>
  new Workspace({
    sandbox: ({ requestContext }) => sandboxFor(requestContext),
    sandboxCacheKey: ({ requestContext }) => sessionOf(requestContext),
    ...(enabled
      ? {
          tools: {
            enabled: ({ requestContext }) => {
              // Tool listing may hand over the context as a plain record rather than a RequestContext.
              const rc = requestContext as unknown as { get?: (key: string) => unknown } & Record<string, unknown>
              return enabled((key) => (typeof rc?.get === 'function' ? rc.get(key) : rc?.[key]))
            },
          },
        }
      : {}),
  })

/** Rows as CSV, quoted where needed. */
function csvCell(v: unknown) {
  if (v === null || v === undefined) return ''
  const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

const csvLines = (lines: unknown[][]) => lines.map((line) => line.map(csvCell).join(',')).join('\n')

export function toCsv(rows: Record<string, unknown>[]) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  return csvLines([columns, ...rows.map((r) => columns.map((c) => r[c]))])
}

const EXPORT_MAX_ROWS = 50_000

export const copyToSandbox = createTool({
  id: 'copy-to-sandbox',
  description:
    'Copy shop data into your sandbox as a CSV file under data/, from one read-only SQL SELECT over the same tables ' +
    'as query-shop-data. Use it before analysing, charting or exporting with Python. Up to 50,000 rows.',
  inputSchema: z.object({
    sql: z.string().min(8).max(4000).describe('One Postgres SELECT (or WITH … SELECT), no semicolon'),
    file: z
      .string()
      .regex(/^[\w-]{1,60}\.csv$/, 'A plain file name ending in .csv')
      .describe('e.g. orders.csv'),
  }),
  execute: async ({ sql, file }, context) => {
    if (!context.requestContext) throw new Error('No request context')
    try {
      const { rows, truncated } = await runAnalystQuery(getDb(), sql, EXPORT_MAX_ROWS)
      await sandboxFor(context.requestContext).writeFiles([{ path: `data/${file}`, content: toCsv(rows) }])
      return { ok: true as const, path: `data/${file}`, rows: rows.length, truncated }
    } catch (err) {
      if (err instanceof AnalystQueryError) return { ok: false as const, error: err.message }
      return { ok: false as const, error: err instanceof Error ? err.message : 'Could not copy the data' }
    }
  },
})

export const readPhoto = createTool({
  id: 'read-photo',
  description:
    'Read a photo the owner sent (a statement, a price list, a stock count; its path is in their message) with the shop’s photo ' +
    'model. Its tables are saved as CSV files beside it and its other words as a .txt file, for you to use like any ' +
    'other file; for a document in several photos, read each and join their tables. Fails when a total printed on ' +
    'the photo doesn’t match its lines: then ask for a clearer photo or the file itself.',
  inputSchema: z.object({
    path: z
      .string()
      .regex(ownerFilePath('png|jpe?g|webp|gif'), 'The path of a photo the owner sent')
      .describe('The path from the note in their message'),
  }),
  execute: async ({ path }, context) => {
    if (!context.requestContext) throw new Error('No request context')
    const sandbox = sandboxFor(context.requestContext)
    try {
      const bytes = new Uint8Array(await sandbox.readFile(path))
      const mimeType = sniffImage(bytes)
      if (!mimeType) return { ok: false as const, error: 'That file isn’t a photo' }
      // Lazy: photos.ts reaches the Mastra instance, which imports this file.
      const { transcribePhoto } = await import('./photos.ts')
      const read = await transcribePhoto(getDb(), { bytes, mimeType })
      const base = path.replace(/\.\w+$/, '')
      const files = [
        { path: `${base}.txt`, content: read.text },
        ...read.tables.map((t, i) => ({
          path: `${base}-table${i + 1}.csv`,
          content: csvLines([t.columns, ...t.rows]),
        })),
      ]
      await sandbox.writeFiles(files)
      const saved = files.map((f) => f.path)
      if (read.misread.length) {
        return {
          ok: false as const,
          error: `The photo was read wrong (${read.misread.join('; ')}). Ask for a clearer photo or the file itself.`,
          files: saved,
        }
      }
      return {
        ok: true as const,
        files: saved,
        tables: read.tables.map((t) => ({ columns: t.columns, rows: t.rows.length })),
      }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'Could not read the photo' }
    }
  },
})

/** The media type of a finished file, by its extension. */
export function sandboxFileType(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (ext === 'csv') return 'text/csv'
  return mimeTypeOf(`x.${ext === 'jpeg' ? 'jpg' : ext}`)
}

export const SHAREABLE = /^out\/[\w .()-]{1,100}\.(png|jpg|jpeg|pdf|csv|xlsx)$/i

export const shareSandboxFile = createTool({
  id: 'share-sandbox-file',
  description:
    'Give the owner a finished file from your sandbox (in out/: png, jpg, pdf, csv or xlsx). It appears as a card ' +
    "under your reply (images shown), so just say what it is; don't paste the link.",
  inputSchema: z.object({ path: z.string().describe('e.g. out/sales-by-category.png') }),
  execute: async ({ path }, context) => {
    if (!context.requestContext) throw new Error('No request context')
    if (!SHAREABLE.test(path)) return { ok: false as const, error: 'Save it in out/ as png, jpg, pdf, csv or xlsx' }
    try {
      const bytes = await sandboxFor(context.requestContext).readFile(path)
      const url = await saveUpload(new Uint8Array(bytes), sandboxFileType(path))
      const shared = { ok: true as const, url, name: path.slice(4), image: /\.(png|jpe?g)$/i.test(path) }
      // A routine sends what it shared along with its report.
      const files = context.requestContext.get('sharedFiles') as { url: string; name: string }[] | undefined
      files?.push({ url, name: shared.name })
      return shared
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'Could not share the file' }
    }
  },
})
