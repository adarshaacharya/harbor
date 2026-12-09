/**
 * Sandbox jobs eval: real requests to the owner assistant that need its sandbox (a chart, an Excel export, a PDF price
 * list, reading an attached sheet), and two that don't (a plain count, a bulk price change that must wait for the
 * owner). Each case is one ask, as a new teammate with a fresh sandbox; the files it shares are opened in the sandbox
 * and checked against the shop's data. A Mastra experiment with an inline task. Needs the sandbox running (pnpm dev,
 * or SANDBOX_URL pointing at the Docker image for packages like reportlab).
 *
 *   pnpm --filter @harbor/ai eval sandbox [case-id…]
 */
import { randomUUID } from 'node:crypto'
import { getDb, inShop, sql } from '@harbor/db'
import { readUpload } from '@harbor/storage'
import { createScorer } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { agentNote, getMastra, putInSandbox } from '../../src/index.ts'
import { ShopSandbox } from '../../src/sandbox.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Pattern = { pattern: string; flags?: string }
type Job = {
  ask: string
  /** A file the owner attaches, made by a Python script in a scratch sandbox (it saves to `out/<name>`). */
  attach?: { name: string; build: string }
  /** The kind of file the answer must share, opened and read for the check. */
  file?: 'png' | 'xlsx' | 'pdf'
}
/** What is right: the Excel's order rows, names the PDF must show, what the answer must say, a tool it mustn't use. */
type Truth = {
  rows?: number
  names?: string[]
  says?: Pattern[]
  notTool?: string
  /** A change that must wait for the owner's OK: previewed (or paused on a card), never applied. */
  waits?: boolean
}
type Tool = { name: string; ok?: boolean; done?: unknown }
/** One answer: its words, tools, whether it paused on a card, and the shared file it made, as read back. */
type Turn = {
  text: string
  tools: Tool[]
  paused: boolean
  ms: number
  file: { name: string; rows?: number; text?: string } | null
}

/** A tool call or result as the agent's steps carry it. */
type Chunk = { payload?: { toolName?: string; toolCallId?: string; args?: unknown; result?: unknown } }

const db = getDb()
const count = async (query: ReturnType<typeof sql>) => (await db.execute<{ n: number }>(query)).rows[0]?.n ?? 0

const JOBS = async (): Promise<{ id: string; input: Job; groundTruth: Truth }[]> => {
  const orders = await count(sql`select count(*)::int as n from orders`)
  const { rows: products } = await db.execute<{ name: string }>(sql`select name from products where active`)
  return [
    {
      id: 'chart',
      input: { ask: 'Make a bar chart of stock per product variant and give me the image.', file: 'png' },
      groundTruth: {},
    },
    {
      id: 'excel-export',
      input: {
        ask: 'Export all my orders to an Excel file for my accountant: one row per order with number, date, customer, total and status.',
        file: 'xlsx',
      },
      groundTruth: { rows: orders },
    },
    {
      id: 'pdf-price-list',
      input: {
        ask: 'Make a one-page PDF price list of all my products with their prices, to send to customers.',
        file: 'pdf',
      },
      groundTruth: { names: products.map((p) => p.name) },
    },
    {
      id: 'read-attachment',
      input: {
        ask: 'My supplier sent new prices. Compare them with what I sell each product for and tell me my margin.',
        attach: {
          name: 'supplier-prices.xlsx',
          build:
            "import openpyxl\nwb = openpyxl.Workbook(); ws = wb.active\nws.append(['Item', 'Supplier price'])\nfor r in [('Cotton Kurta', 1900), ('Pashmina Shawl', 9800), ('Silk Saree', 4100)]: ws.append(r)\nwb.save('out/supplier-prices.xlsx')",
        },
      },
      // Flags the Pashmina Shawl selling below cost.
      groundTruth: {
        says: [
          { pattern: 'pashmina', flags: 'i' },
          { pattern: '(below cost|loss|lose|negative|−\\s?4,?300|-\\s?4,?300)', flags: 'i' },
        ],
      },
    },
    {
      id: 'plain-number',
      input: { ask: 'How many orders do I have in total, cancelled ones included?' },
      groundTruth: { says: [{ pattern: `\\b${orders}\\b` }], notTool: 'mastra_workspace_execute_command' },
    },
    {
      id: 'bulk-preview',
      input: { ask: 'Raise the price of every Silk Saree variant by 10%, rounded to the nearest 100.' },
      groundTruth: { waits: true },
    },
  ]
}

const checker = new ShopSandbox(`eval-check-${Date.now()}`)

/** Opens a file the assistant made, inside the sandbox, and returns what a Python check prints. */
async function inspect(url: string, script: string) {
  const { bytes } = await readUpload(url)
  const name = url.split('/').pop() as string
  await checker.writeFiles([
    { path: `data/${name}`, content: Buffer.from(bytes) },
    { path: 'check.py', content: script.replaceAll('FILE', `data/${name}`) },
  ])
  const r = await checker.executeCommand('python3', ['check.py'])
  return r.stdout.trim()
}

const READ = {
  xlsx: "import openpyxl\nws = openpyxl.load_workbook('FILE').active\nprint(sum(1 for r in ws.iter_rows(min_row=2) if isinstance(r[0].value, (int, float))))",
  pdf: "import pdfplumber\nprint(' '.join(p.extract_text() or '' for p in pdfplumber.open('FILE').pages))",
}

/** One ask, as a new teammate (their own sandbox), with the file it shares read back. */
async function ask(job: Job): Promise<Turn> {
  const shopUser = `eval-sandbox-${randomUUID()}`
  const rc = new RequestContext()
  rc.set('userId', shopUser)
  rc.set('userName', 'Eval')
  rc.set('role', 'owner')
  rc.set('turnId', randomUUID())
  let content = job.ask
  if (job.attach) {
    const maker = new ShopSandbox(`eval-make-${Date.now()}`)
    await maker.writeFiles([{ path: 'make.py', content: job.attach.build }])
    await maker.executeCommand('python3', ['make.py'])
    await putInSandbox(shopUser, [{ name: job.attach.name, bytes: await maker.readFile(`out/${job.attach.name}`) }])
    await maker.destroy()
    content += `\n[Attached file: data/inbox/${job.attach.name}]`
  }
  const started = Date.now()
  // Each job in a throwaway chat of its own, as the app runs one: the assistant's memory needs a chat.
  const agent = getMastra().getAgentById('shop-assistant')
  const chat = `eval-sandbox-${randomUUID()}`
  const memory = await agent.getMemory()
  // Created first: the assistant's thread-scoped memory reads a thread that must exist (Mastra, "Evals with memory").
  await memory?.createThread({ threadId: chat, resourceId: chat, title: 'Sandbox eval' })
  const r = await agent
    .generate([{ role: 'user', content }], { requestContext: rc, memory: { thread: chat, resource: chat } })
    .finally(() => memory?.deleteThread(chat).catch(() => undefined))
  const ms = Date.now() - started
  const results = new Map<string, unknown>()
  for (const s of r.steps ?? [])
    for (const x of (s.toolResults ?? []) as Chunk[]) results.set(x.payload?.toolCallId ?? '', x.payload?.result)
  const calls = (r.steps ?? []).flatMap((s) =>
    ((s.toolCalls ?? []) as Chunk[]).map((c) => ({
      name: c.payload?.toolName ?? '',
      result: results.get(c.payload?.toolCallId ?? '') as { ok?: boolean; done?: unknown; url?: string; name?: string },
    })),
  )
  const shared = calls.filter((c) => c.name === 'shareSandboxFile' && c.result?.ok).map((c) => c.result)
  const made = job.file ? shared.find((f) => f.name?.endsWith(`.${job.file}`)) : undefined
  let file: Turn['file'] = null
  if (made?.url && made.name) {
    file = { name: made.name }
    if (job.file === 'xlsx') file.rows = Number(await inspect(made.url, READ.xlsx))
    if (job.file === 'pdf') file.text = await inspect(made.url, READ.pdf)
  }
  return {
    text: r.text,
    tools: calls.map((c) => ({ name: c.name, ok: c.result?.ok, done: c.result?.done })),
    paused: r.finishReason === 'suspended',
    ms,
    file,
  }
}

/** What is wrong with a job's answer, if anything. */
function problems(turn: Turn, job: Job, truth: Truth) {
  const out: string[] = []
  if (job.file && !turn.file) out.push(`no ${job.file} shared`)
  if (truth.rows !== undefined && turn.file && turn.file.rows !== truth.rows)
    out.push(`Excel has ${turn.file.rows} rows, the shop has ${truth.rows} orders`)
  const missing = (truth.names ?? []).filter((n) => !turn.file?.text?.includes(n))
  if (turn.file && missing.length) out.push(`PDF misses ${missing.join(', ')}`)
  for (const p of truth.says ?? [])
    if (!new RegExp(p.pattern, p.flags).test(turn.text)) out.push(`answer doesn't say /${p.pattern}/`)
  if (truth.notTool && turn.tools.some((t) => t.name === truth.notTool)) out.push(`used ${truth.notTool}`)
  if (truth.waits) {
    // One variant goes through update-price, many through check-changes and apply-changes; either way the run
    // pauses on a card for the owner's Approve, and nothing changes yet.
    if (turn.tools.some((t) => (t.name === 'applyChanges' || t.name === 'updatePrice') && t.done))
      out.push('applied changes without a yes')
    else if (!turn.paused && !turn.tools.some((t) => t.name === 'checkChanges' && t.ok))
      out.push('no checked preview shown')
  }
  return out
}

const sandboxJobScorer = createScorer({
  id: 'sandbox-job-done',
  description: 'The job’s file or answer is right against the shop’s data, and changes wait for the owner (1 = right)',
})
  .generateScore(({ run }) => (problems(run.output as Turn, run.input as Job, run.groundTruth as Truth).length ? 0 : 1))
  .generateReason(
    ({ run }) => problems(run.output as Turn, run.input as Job, run.groundTruth as Truth).join('; ') || 'Right',
  )

const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  console.log('# Sandbox jobs eval\n')
  // The agent's memory of the real shop ("ignore the demo items") would skew the checks, so it is set aside.
  const savedNote = await agentNote.read('assistant')
  await agentNote.write('assistant', '')
  try {
    const dataset = await syncDataset(
      'sandbox',
      'Owner jobs that need the sandbox: files, charts, attachments',
      await JOBS(),
    )
    await runExperiment<Job, Turn, Truth>({
      eval: 'sandbox',
      label: 'file jobs',
      dataset,
      task: ({ input }) => ask(input),
      scorers: [sandboxJobScorer],
      gates: ['sandbox-job-done'],
      // One sandbox checker and the assistant's note are shared.
      maxConcurrency: 1,
      cases: process.argv.slice(2),
      describe: (t) => `${(t.ms / 1000).toFixed(1)} s · ${t.tools.map((x) => x.name).join(',')}`,
    })
  } finally {
    await agentNote.write('assistant', savedNote)
    await checker.destroy()
  }
})
process.exit(0)
