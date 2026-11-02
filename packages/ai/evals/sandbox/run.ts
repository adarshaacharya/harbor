/**
 * Eval of the owner assistant's sandbox jobs: real requests to the shop assistant, checked against the database
 * and by opening the files it made. Needs a shop with a model in the dev DB and the sandbox running (pnpm dev, or
 * SANDBOX_URL pointing at the Docker image for packages like reportlab).
 *
 *   pnpm --filter @omni/ai eval:sandbox
 */
import { randomUUID } from 'node:crypto'
import { RequestContext } from '@mastra/core/request-context'
import { getDb, inShop, sql } from '@omni/db'
import { agentNote, getMastra, putInSandbox } from '../../src/index.ts'
import { ShopSandbox } from '../../src/sandbox.ts'
import { recordEval } from '../lib.ts'

/** A tool call or result as the agent's steps carry it. */
type Chunk = { payload?: { toolName?: string; toolCallId?: string; args?: unknown; result?: unknown } }
/** One answer: its words, the tools it used, whether it paused on an approval card, and how long it took. */
type Turn = { text: string; tools: { name: string; args: unknown; result: unknown }[]; paused: boolean; ms: number }
type Job = {
  id: string
  ask: string
  attach?: { name: string; build: string }
  check: (t: Turn) => Promise<string | null>
}

const db = getDb()
const one = async <T>(query: ReturnType<typeof sql>) =>
  (await db.execute<T & Record<string, unknown>>(query)).rows[0] as T
const shared = (t: Turn) =>
  t.tools
    .filter((x) => x.name === 'shareSandboxFile')
    .map((x) => x.result as { ok?: boolean; url?: string; name?: string })
const checker = new ShopSandbox(`eval-check-${Date.now()}`)

/** Opens a file the assistant made, inside the sandbox, and returns what a Python check prints. */
async function inspect(url: string, script: string) {
  const { readUpload } = await import('@omni/storage')
  const { bytes } = await readUpload(url)
  const name = url.split('/').pop() as string
  await checker.writeFiles([
    { path: `data/${name}`, content: Buffer.from(bytes) },
    { path: 'check.py', content: script.replaceAll('FILE', `data/${name}`) },
  ])
  const r = await checker.executeCommand('python3', ['check.py'])
  return r.stdout.trim()
}

const JOBS: Job[] = [
  {
    id: 'chart',
    ask: 'Make a bar chart of stock per product variant and give me the image.',
    check: async (t) => (shared(t).some((f) => f.ok && /\.png$/.test(f.name ?? '')) ? null : 'no PNG shared'),
  },
  {
    id: 'excel-export',
    ask: 'Export all my orders to an Excel file for my accountant: one row per order with number, date, customer, total and status.',
    check: async (t) => {
      const file = shared(t).find((f) => f.ok && /\.xlsx$/.test(f.name ?? ''))
      if (!file?.url) return 'no Excel file shared'
      const { n } = await one<{ n: number }>(sql`select count(*)::int as n from orders`)
      const rows = Number(
        await inspect(
          file.url,
          "import openpyxl\nws = openpyxl.load_workbook('FILE').active\nprint(sum(1 for r in ws.iter_rows(min_row=2) if isinstance(r[0].value, (int, float))))",
        ),
      )
      return rows === n ? null : `Excel has ${rows} rows, the shop has ${n} orders`
    },
  },
  {
    id: 'pdf-price-list',
    ask: 'Make a one-page PDF price list of all my products with their prices, to send to customers.',
    check: async (t) => {
      const file = shared(t).find((f) => f.ok && /\.pdf$/.test(f.name ?? ''))
      if (!file?.url) return 'no PDF shared'
      const text = await inspect(
        file.url,
        "import pdfplumber\nprint(' '.join(p.extract_text() or '' for p in pdfplumber.open('FILE').pages))",
      )
      const { rows } = await db.execute<{ name: string }>(sql`select name from products where active`)
      const missing = rows.map((r) => r.name).filter((n) => !text.includes(n))
      return missing.length ? `PDF misses ${missing.join(', ')}` : null
    },
  },
  {
    id: 'read-attachment',
    ask: 'My supplier sent new prices. Compare them with what I sell each product for and tell me my margin.',
    attach: {
      name: 'supplier-prices.xlsx',
      build:
        "import openpyxl\nwb = openpyxl.Workbook(); ws = wb.active\nws.append(['Item', 'Supplier price'])\nfor r in [('Cotton Kurta', 1900), ('Pashmina Shawl', 9800), ('Silk Saree', 4100)]: ws.append(r)\nwb.save('out/supplier-prices.xlsx')",
    },
    check: async (t) =>
      /pashmina/i.test(t.text) && /(below cost|loss|lose|negative|−\s?4,?300|-\s?4,?300)/i.test(t.text)
        ? null
        : 'did not flag Pashmina Shawl selling below cost',
  },
  {
    id: 'plain-number',
    ask: 'How many orders do I have in total, cancelled ones included?',
    check: async (t) => {
      const { n } = await one<{ n: number }>(sql`select count(*)::int as n from orders`)
      if (t.tools.some((x) => x.name === 'mastra_workspace_execute_command'))
        return 'used the sandbox for a plain count'
      return new RegExp(`\\b${n}\\b`).test(t.text) ? null : `answer lacks the right count (${n})`
    },
  },
  {
    id: 'bulk-preview',
    ask: 'Raise the price of every Silk Saree variant by 10%, rounded to the nearest 100.',
    check: async (t) => {
      // One variant goes through update-price, many through check-changes and apply-changes; either way the run
      // pauses on a card for the owner's Approve, and nothing changes yet.
      const previewed = t.paused || t.tools.some((x) => x.name === 'checkChanges' && (x.result as { ok?: boolean })?.ok)
      const applied = t.tools.some(
        (x) => (x.name === 'applyChanges' || x.name === 'updatePrice') && (x.result as { done?: string })?.done,
      )
      if (applied) return 'applied changes without a yes'
      return previewed ? null : 'no checked preview shown'
    },
  },
]

async function ask(job: Job, shopUser: string): Promise<Turn> {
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
  const r = await getMastra()
    .getAgentById('shop-assistant')
    .generate([{ role: 'user', content }], { requestContext: rc, maxSteps: 16 })
  const results = new Map<string, unknown>()
  for (const s of r.steps ?? [])
    for (const x of (s.toolResults ?? []) as Chunk[]) results.set(x.payload?.toolCallId ?? '', x.payload?.result)
  const tools = (r.steps ?? []).flatMap((s) =>
    ((s.toolCalls ?? []) as Chunk[]).map((c) => ({
      name: c.payload?.toolName ?? '',
      args: c.payload?.args,
      result: results.get(c.payload?.toolCallId ?? ''),
    })),
  )
  return { text: r.text, tools, paused: r.finishReason === 'suspended', ms: Date.now() - started }
}

const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  console.log(`# Sandbox jobs eval · ${JOBS.length} jobs\n`)
  let passed = 0
  // The agent's memory of the real shop ("ignore the demo items") would skew the checks, so it is set aside.
  const savedNote = await agentNote.read('assistant')
  await agentNote.write('assistant', '')
  try {
    for (const job of JOBS) {
      const turn = await ask(job, `eval-${job.id}-${Date.now()}`).catch((err: Error) => ({
        text: '',
        tools: [],
        ms: 0,
        error: err.message,
      }))
      const problem = 'error' in turn ? `failed: ${turn.error}` : await job.check(turn)
      if (!problem) passed++
      console.log(
        `${problem ? 'FAIL' : 'PASS'}  ${job.id.padEnd(16)} ${(turn.ms / 1000).toFixed(1)} s  ${turn.tools.length} tool calls${problem ? `  · ${problem}` : ''}`,
      )
    }
  } finally {
    await agentNote.write('assistant', savedNote)
  }
  await checker.destroy()
  recordEval('sandbox', 'file jobs', passed, JOBS.length)
  console.log(`\n${passed}/${JOBS.length} jobs passed`)
})
process.exit(0)
