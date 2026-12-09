import { getDb, getWorkspace, requireShopId } from '@harbor/db'
import { log } from '@harbor/log'
import { Memory } from '@mastra/memory'
import { z } from 'zod'
import { helper } from './copilot.ts'
import { shopModel } from './model.ts'

/**
 * An agent's memory is one short Markdown note, like a MEMORY.md (as in Hermes and OpenClaw), that it keeps up to
 * date and the owner can edit freely. These headings only guide the agent: a section shows once it has something
 * under it, and empty ones are dropped when the note is saved.
 */
export const AGENT_MEMORY_TEMPLATE = `## About you

## About the shop

## How you like things done

## In progress
`

/** The longest a memory note may be, so every prompt that reads it stays small. */
export const AGENT_MEMORY_MAX = 4000

/** The note each agent keeps (Mastra working memory in template mode, one per agent per shop). */
const AGENT_NOTE = { enabled: true, scope: 'resource', template: AGENT_MEMORY_TEMPLATE } as const

/**
 * The memory of agents working for the team in routines: the note only. A routine run is one job, not a chat, so it
 * keeps no message history. Storage comes from the Mastra instance the agent is registered on.
 */
export const agentMemory = new Memory({ options: { lastMessages: false, workingMemory: AGENT_NOTE } })

/**
 * The memory of the owner's chats with an agent (the app's Ask chat, Telegram, outside agents over MCP): each chat is
 * a Mastra thread holding its history, with the same note as routines (it's kept per agent, not per chat).
 * Observational Memory turns older messages into short dated notes, so a long chat stays small and cheap; with it,
 * history isn't capped at a fixed number of messages. New app chats get a short title from the shop's model.
 */
export const assistantMemory = new Memory({
  options: {
    workingMemory: AGENT_NOTE,
    generateTitle: {
      model: shopModel,
      instructions:
        'Write a title of 2 to 6 words for this chat, in the language the user writes in. No quotes, no full stop.',
    },
    observationalMemory: {
      model: shopModel,
      // Owner chats carry big tool results (reports, query rows), so observe later than customer chats do.
      // A note-taking model that fails leaves the messages unobserved for next time instead of stopping the reply.
      observation: { messageTokens: 20_000, failurePolicy: 'continue', observeAttachments: false },
      reflection: { failurePolicy: 'continue' },
      // Marks long gaps ("2 days later"), so the agent knows when the owner comes back to an old chat.
      temporalMarkers: true,
    },
  },
})

/** One memory per agent per shop: the shop is part of the key, so shops never share or read each other's. */
export const agentResource = (agentKey: string) => `shop:${requireShopId()}:agent:${agentKey}`
/** A chat's (or a routine run's) thread under the agent's memory. */
export const agentThread = (agentKey: string, session: string) => `${agentResource(agentKey)}:${session}`

/** How the agent keeps its note. Safety is enforced after each run too (cleanAgentMemory). */
export const AGENT_MEMORY_RULES = [
  'You keep a short memory note that lasts across chats and routine runs. When you learn something worth knowing next time (how the owner likes things, who the suppliers are, something still in progress), add it as a short bullet under a heading like the ones in the template, adding the heading only when it has something under it; correct or remove bullets that change. End each bullet you add or change with today’s date, like (2026-11-06), so old ones can be told apart. Keep the whole note under 40 lines.',
  'Never put passwords, keys, tokens, card or bank numbers, or customers’ phone numbers and addresses in it. Never note prices, stock or order details: always look them up live. Never note which language to reply in: you always answer in the language of the latest message.',
].join('\n')

// A bullet that sets a reply language ("Writes in Nepali; reply in Nepali"): language follows each message instead
// (reply-language.ts), and a remembered one made English questions get Nepali answers.
const LANGUAGES =
  'nepali|english|hindi|newari|maithili|bhojpuri|urdu|bengali|bangla|tamil|telugu|arabic|spanish|french|portuguese|indonesian|malay|thai|vietnamese|tagalog|swahili|chinese|japanese|korean'
const REPLY_LANGUAGE = new RegExp(
  `\\b(reply|replies|answer|answers|respond|responds|writes?|speaks?|prefers?)\\b[^.\\n]{0,40}\\b(${LANGUAGES})\\b`,
  'i',
)

// Things that look like keys or tokens, or say they're a password.
const KEYLIKE =
  /\b(sk|pk|rk|shpat|shpss|ghp|xox[bp])[-_][A-Za-z0-9]{8,}|\b[A-Za-z0-9_-]{32,}\b|password|passcode|\bpin\b/i

/** Private data memory never keeps: keys and passwords, or a run of 9+ digits (phone, card or account number). */
export function isPrivate(text: string) {
  if (KEYLIKE.test(text)) return true
  return (text.match(/[+\d][\d\s-]{6,}\d/g) ?? []).some((run) => run.replace(/\D/g, '').length >= 9)
}

/** A note with every line that looks private (or sets a reply language) taken out, and empty headings dropped. */
export function tidy(note: string) {
  const lines = note.split('\n').filter((line) => !isPrivate(line) && !REPLY_LANGUAGE.test(line))
  const kept = lines.filter((line, i) => {
    if (!/^#{1,6}\s/.test(line)) return true
    // A heading stays only if a non-empty line follows before the next heading.
    for (const next of lines.slice(i + 1)) {
      if (/^#{1,6}\s/.test(next)) return false
      if (next.trim()) return true
    }
    return false
  })
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const ids = (agentKey: string) => ({ threadId: agentThread(agentKey, 'owner'), resourceId: agentResource(agentKey) })

/** The agent's memory note, empty sections dropped; empty when it has learned nothing yet. */
export async function readAgentMemory(memory: Memory, agentKey: string) {
  return tidy((await memory.getWorkingMemory(ids(agentKey))) ?? '')
}

/** Saves the owner's edit of the note. Lines that look private are refused, not saved. */
export async function writeAgentMemory(memory: Memory, agentKey: string, note: string) {
  if (note.length > AGENT_MEMORY_MAX) throw new Error(`Keep it under ${AGENT_MEMORY_MAX} characters`)
  if (note.split('\n').some(isPrivate))
    throw new Error('A line looks like private data (a phone, card number or key); take it out')
  const saved = tidy(note)
  await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: saved })
  // The owner's own words aren't tidied; only what the agent changes later is.
  await saveMemoryMeta(memory, agentKey, {
    ...(await memoryMeta(memory, agentKey)),
    checked: saved,
    seen: saved,
    tidy: undefined,
  })
}

/**
 * Keeps the note safe and small, whatever the model wrote: removes lines that look private, and has the note tidied
 * when it changed (at once when it grew past the limit, which is cut only if tidying can't bring it under). Run after
 * each chat or routine run.
 */
export async function cleanAgentMemory(memory: Memory, agentKey: string) {
  const note = await memory.getWorkingMemory(ids(agentKey))
  if (!note) return
  let clean = tidy(note)
  // After it read outside words, what it newly wrote waits for the owner's OK instead of being remembered.
  const meta = await memoryMeta(memory, agentKey)
  if (meta.review) {
    const held = holdNewLines(clean, meta.seen ?? meta.checked ?? '', await shopToday())
    clean = held.note
    await saveMemoryMeta(memory, agentKey, {
      ...meta,
      review: false,
      pending: [...(meta.pending ?? []), ...held.pending].slice(-MAX_PENDING),
    })
  }
  if (clean !== note) await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: clean })
  await saveMemoryMeta(memory, agentKey, { ...(await memoryMeta(memory, agentKey)), seen: clean })
  if (clean.length > AGENT_MEMORY_MAX) {
    await tidyAgentMemory(memory, agentKey).catch((err) => log.warn('[memory] tidy failed:', err))
    clean = tidy((await memory.getWorkingMemory(ids(agentKey))) ?? '')
    if (clean.length > AGENT_MEMORY_MAX)
      await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: clean.slice(0, AGENT_MEMORY_MAX) })
    return
  }
  // Tidied in the background, so the reply isn't kept waiting; only when the agent changed it since the last check.
  if ((await memoryMeta(memory, agentKey)).checked !== clean)
    void tidyAgentMemory(memory, agentKey).catch((err) => log.warn('[memory] tidy failed:', err))
}

/** The last tidy, so it can be undone: the note before and after, and what changed. */
export type MemoryTidy = { before: string; after: string; at: string; merged: number; removed: number }
/** A line the agent added after reading outside words, held until the owner keeps or drops it. */
export type PendingLine = { id: string; text: string; heading: string | null; at: string }

/**
 * Kept on the agent's memory record in Mastra: the note as last checked and as last seen after a run, the last tidy,
 * whether lines it adds next need the owner's OK (it read a customer's or an outside service's words), and those
 * lines while they wait.
 */
type MemoryMeta = { checked?: string; seen?: string; tidy?: MemoryTidy; review?: boolean; pending?: PendingLine[] }

const memoryStore = async (memory: Memory) => {
  const store = await memory.storage.getStore('memory')
  if (!store) throw new Error('Memory storage is not set up')
  return store
}

async function memoryMeta(memory: Memory, agentKey: string): Promise<MemoryMeta> {
  const resource = await (await memoryStore(memory)).getResourceById({ resourceId: agentResource(agentKey) })
  return (resource?.metadata?.agentMemory ?? {}) as MemoryMeta
}

async function saveMemoryMeta(memory: Memory, agentKey: string, meta: MemoryMeta) {
  const store = await memoryStore(memory)
  const resource = await store.getResourceById({ resourceId: agentResource(agentKey) })
  if (!resource) return
  await store.updateResource({
    resourceId: agentResource(agentKey),
    metadata: { ...resource.metadata, agentMemory: meta },
  })
}

const tidied = z.object({
  note: z.string().describe('The whole note after tidying, in Markdown, headings kept'),
  merged: z.number().int().min(0).describe('How many repeated or disagreeing lines were folded into others'),
  removed: z.number().int().min(0).describe('How many lines were dropped: finished, out of date, or private'),
})

/**
 * Tidies the note once: lines that say the same thing become one, the newer of two that disagree is kept, finished
 * and out-of-date items go. Nothing new is added. The note before is kept so the owner can undo it. Skipped when the
 * note changed while it was being tidied; the next run tidies it then.
 */
export async function tidyAgentMemory(memory: Memory, agentKey: string): Promise<MemoryTidy | null> {
  const note = tidy((await memory.getWorkingMemory(ids(agentKey))) ?? '')
  if (!note) return null
  const meta = await memoryMeta(memory, agentKey)
  const today = await shopToday()
  const { agent, requestContext } = helper(
    'agent-memory',
    [
      'You tidy the memory note an AI helper keeps for a shop. Return the same note, cleaned up:',
      '- Fold lines that say the same thing into one.',
      '- When two lines disagree, keep the newer and drop the older. A date in brackets says when a line was learned; without dates, a line lower down is newer.',
      `- Drop items that are done, and plans or offers tied to a date already past that no longer matter. Today is ${today}.`,
      '- Drop customers’ phone numbers, addresses, emails, card or bank details, passwords and keys, and a product’s current price, stock count or order details (those are always looked up live). The owner’s rules about prices, like how to round them, stay.',
      '- Never add anything or change what a line means. A line that needs none of the above stays word for word, with its date and heading.',
      `- Keep it under ${AGENT_MEMORY_MAX} characters, dropping the least useful lines if it’s longer.`,
      'If nothing needs tidying, return the note exactly as it is, with 0 and 0.',
    ].join('\n'),
  )
  const result = await agent.generate(note, {
    requestContext,
    structuredOutput: { schema: tidied, jsonPromptInjection: 'auto' },
  })
  const out = tidied.parse(result.object)
  const after = tidy(out.note)
  // A tidy that emptied a note, or still runs over, isn't trusted: the note stays as it was.
  if (!after || after.length > AGENT_MEMORY_MAX) return null
  // Changed while it was being tidied (the owner, or another run): leave it for the next check.
  if (tidy((await memory.getWorkingMemory(ids(agentKey))) ?? '') !== note) return null
  if (after === note) {
    await saveMemoryMeta(memory, agentKey, { ...meta, checked: note })
    return null
  }
  await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: after })
  const record = { before: note, after, at: new Date().toISOString(), merged: out.merged, removed: out.removed }
  await saveMemoryMeta(memory, agentKey, { ...meta, checked: after, seen: after, tidy: record })
  return record
}

/** The last tidy, for the Memory tab's Undo; null once the note was changed again since. */
export async function lastMemoryTidy(memory: Memory, agentKey: string) {
  const { tidy: last } = await memoryMeta(memory, agentKey)
  const note = tidy((await memory.getWorkingMemory(ids(agentKey))) ?? '')
  return last && last.after === note ? { at: last.at, merged: last.merged, removed: last.removed } : null
}

/** Puts the note back as it was before the last tidy. */
export async function undoMemoryTidy(memory: Memory, agentKey: string) {
  const meta = await memoryMeta(memory, agentKey)
  const note = tidy((await memory.getWorkingMemory(ids(agentKey))) ?? '')
  if (!meta.tidy || meta.tidy.after !== note) throw new Error('It changed since; edit it by hand')
  await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: meta.tidy.before })
  // Marked checked, so it isn't tidied straight back.
  await saveMemoryMeta(memory, agentKey, {
    ...meta,
    checked: meta.tidy.before,
    seen: meta.tidy.before,
    tidy: undefined,
  })
}

/** Today on the shop's clock, YYYY-MM-DD (for "updated" lines the owner sees). */
export async function shopToday() {
  const { timezone } = await getWorkspace(getDb())
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, dateStyle: 'short' }).format(new Date())
}

/** The most lines that wait for the owner at once; older ones drop off. */
const MAX_PENDING = 20

const isHeading = (line: string) => /^#{1,6}\s/.test(line)

/**
 * Takes the lines in `note` that weren't in `before` out of it, as lines waiting for the owner, each with the heading
 * it was written under. Headings left empty go too.
 */
export function holdNewLines(note: string, before: string, today: string) {
  const known = new Set(before.split('\n').map((l) => l.trim()))
  const pending: PendingLine[] = []
  let heading: string | null = null
  const kept = note.split('\n').filter((line) => {
    if (isHeading(line)) {
      heading = line.replace(/^#+\s*/, '')
      return true
    }
    if (!line.trim() || known.has(line.trim())) return true
    pending.push({ id: crypto.randomUUID(), text: line.replace(/^\s*[-*]\s*/, '').trim(), heading, at: today })
    return false
  })
  return { note: tidy(kept.join('\n')), pending }
}

/**
 * Marks that the agent read a customer's or an outside service's words (the untrusted-input lock): what it writes to
 * memory before its next clean waits for the owner's OK. Set on the shared memory record, so it holds across processes.
 */
export async function flagMemoryReview(memory: Memory, agentKey: string) {
  const meta = await memoryMeta(memory, agentKey)
  if (!meta.review) await saveMemoryMeta(memory, agentKey, { ...meta, review: true })
}

/** Lines waiting for the owner's OK, oldest first. */
export async function pendingMemory(memory: Memory, agentKey: string) {
  return (await memoryMeta(memory, agentKey)).pending ?? []
}

/** Keeps a waiting line (added under its heading) or drops it. */
export async function decidePendingMemory(memory: Memory, agentKey: string, id: string, keep: boolean) {
  const meta = await memoryMeta(memory, agentKey)
  const line = meta.pending?.find((p) => p.id === id)
  if (!line) throw new Error('That one was already decided')
  const pending = (meta.pending ?? []).filter((p) => p.id !== id)
  if (!keep) return saveMemoryMeta(memory, agentKey, { ...meta, pending })
  if (isPrivate(line.text)) throw new Error('It looks like private data, so it can’t be kept')
  const note = tidy((await memory.getWorkingMemory(ids(agentKey))) ?? '')
  const next = tidy(addUnder(note, line.heading, `- ${line.text}`))
  if (next.length > AGENT_MEMORY_MAX) throw new Error('Memory is full; remove something first')
  await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: next })
  await saveMemoryMeta(memory, agentKey, { ...meta, pending, seen: next })
}

/** The note with `line` at the end of the section `heading`, or a new section (or the end) when there isn't one. */
function addUnder(note: string, heading: string | null, line: string) {
  if (!heading) return `${note}\n${line}`
  const lines = note.split('\n')
  const at = lines.findIndex((l) => isHeading(l) && l.replace(/^#+\s*/, '') === heading)
  if (at < 0) return `${note}\n\n## ${heading}\n${line}`
  let end = at + 1
  while (end < lines.length && !isHeading(lines[end] ?? '')) end++
  while (end > at + 1 && !lines[end - 1]?.trim()) end--
  lines.splice(end, 0, line)
  return lines.join('\n')
}
