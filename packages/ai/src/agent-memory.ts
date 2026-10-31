import { Memory } from '@mastra/memory'
import { getDb, getWorkspace, requireShopId } from '@omni/db'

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

/**
 * The working memory of the agents that work for the team (Mastra working memory in template mode, one per agent per
 * shop). Message history is off: chats are kept in our own tables, so Mastra stores only the note. Storage comes from
 * the Mastra instance the agent is registered on.
 */
export const agentMemory = new Memory({
  options: {
    lastMessages: false,
    workingMemory: { enabled: true, scope: 'resource', template: AGENT_MEMORY_TEMPLATE },
  },
})

/** One memory per agent per shop: the shop is part of the key, so shops never share or read each other's. */
export const agentResource = (agentKey: string) => `shop:${requireShopId()}:agent:${agentKey}`
/** Mastra wants a thread with each call; with message history off it only names the session. */
export const agentThread = (agentKey: string, session: string) => `${agentResource(agentKey)}:${session}`

/** How the agent keeps its note. Safety is enforced after each run too (cleanAgentMemory). */
export const AGENT_MEMORY_RULES = [
  'You keep a short memory note that lasts across chats and Autopilot runs. When you learn something worth knowing next time (how the owner likes things, who the suppliers are, something still in progress), add it as a short bullet under a heading like the ones in the template, adding the heading only when it has something under it; correct or remove bullets that change. Keep the whole note under 40 lines.',
  'Never put passwords, keys, tokens, card or bank numbers, or customers’ phone numbers and addresses in it. Never note prices, stock or order details: always look them up live.',
].join('\n')

// Things that look like keys or tokens, or say they're a password.
const KEYLIKE =
  /\b(sk|pk|rk|shpat|shpss|ghp|xox[bp])[-_][A-Za-z0-9]{8,}|\b[A-Za-z0-9_-]{32,}\b|password|passcode|\bpin\b/i

/** Private data memory never keeps: keys and passwords, or a run of 9+ digits (phone, card or account number). */
export function isPrivate(text: string) {
  if (KEYLIKE.test(text)) return true
  return (text.match(/[+\d][\d\s-]{6,}\d/g) ?? []).some((run) => run.replace(/\D/g, '').length >= 9)
}

/** A note with every line that looks private taken out, and headings with nothing under them dropped. */
function tidy(note: string) {
  const lines = note.split('\n').filter((line) => !isPrivate(line))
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
  await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: tidy(note) })
}

/**
 * Keeps the note safe and small, whatever the model wrote: removes lines that look private, and cuts a note that
 * grew past the limit. Run after each chat or Autopilot run.
 */
export async function cleanAgentMemory(memory: Memory, agentKey: string) {
  const note = await memory.getWorkingMemory(ids(agentKey))
  if (!note) return
  let clean = tidy(note)
  if (clean.length > AGENT_MEMORY_MAX) clean = clean.slice(0, AGENT_MEMORY_MAX)
  if (clean !== note) await memory.updateWorkingMemory({ ...ids(agentKey), workingMemory: clean })
}

/** Today on the shop's clock, YYYY-MM-DD (for "updated" lines the owner sees). */
export async function shopToday() {
  const { timezone } = await getWorkspace(getDb())
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, dateStyle: 'short' }).format(new Date())
}
