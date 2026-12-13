import { createHash } from 'node:crypto'
import {
  type AgentTrial,
  type AgentTrialChanges,
  type AgentTrials,
  type StartTrialBody,
  TRIAL_STOP_AFTER_WRONG,
  type TrialShare,
  type TrialSide,
  trialVerdict,
} from '@harbor/shared'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { getAgent, saveAgent } from './agents.ts'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import { agentTrialChats, agentTrials, contacts } from './schema.ts'
import { asActor } from './tenant.ts'

type TrialRow = typeof agentTrials.$inferSelect

/** Issues that count as getting facts wrong: a wrong price, stock or policy, or a promise the shop can't keep. */
const WRONG_FACTS = ['wrong-info', 'broken-promise']

/** Days of chats that say how many a day an agent answers. */
const PACE_DAYS = 14

/** A chat's place in 0..99 for one trial: the same every time, and a raised share only adds chats. */
function bucket(trialId: string, conversationId: string) {
  return createHash('sha256').update(`${trialId}:${conversationId}`).digest().readUInt32BE(0) % 100
}

/** The agent's running trial row, if any. */
export const runningAgentTrial = async (db: Db, agentKey: string) =>
  (
    await db
      .select()
      .from(agentTrials)
      .where(and(eq(agentTrials.agentKey, agentKey), eq(agentTrials.status, 'running')))
  )[0]

/**
 * The words a chat's reply uses when the agent has a trial running: the trial's changes if this chat is on the new
 * version, else null. A chat's version is decided at its first reply in the trial and kept.
 */
export async function trialChangesFor(
  db: Db,
  agentKey: string,
  conversationId: string,
  contactId: string,
): Promise<{ trialId: string; changes: AgentTrialChanges } | null> {
  const trial = await runningAgentTrial(db, agentKey)
  if (!trial) return null
  const [kept] = await db
    .select({ tried: agentTrialChats.tried })
    .from(agentTrialChats)
    .where(and(eq(agentTrialChats.trialId, trial.id), eq(agentTrialChats.conversationId, conversationId)))
  let tried = kept?.tried
  if (tried === undefined) {
    const { audience } = trial
    tried =
      audience.kind === 'customers'
        ? audience.contactIds.includes(contactId)
        : bucket(trial.id, conversationId) < audience.share
    await db.insert(agentTrialChats).values({ trialId: trial.id, conversationId, tried }).onConflictDoNothing()
  }
  return tried ? { trialId: trial.id, changes: trial.changes } : null
}

/**
 * Each side's chats since they joined the trial (until it ended): checked, right, handed over; and from settled chat
 * results, shoppers and how many bought (an order within the results' window, returns not taken off).
 */
async function sides(db: Db, trial: TrialRow): Promise<{ trial: TrialSide; current: TrialSide }> {
  const until = trial.endedAt ?? new Date()
  const rows = await db.execute<{
    tried: boolean
    chats: number
    checked: number
    right: number
    handed: number
  }>(sql`
    select c.tried,
      count(*)::int as chats,
      count(r.id)::int as checked,
      count(r.id) filter (where not r.flagged or r.verdict = 'wrong')::int as right,
      count(*) filter (where exists (
        select 1 from shop_events e
        where e.subject_id = c.conversation_id::text and e.type = 'chat.handover'
          and e.created_at >= c.created_at and e.created_at <= ${until}
      ))::int as handed
    from agent_trial_chats c
    left join lateral (
      select r.id, r.flagged, r.verdict from chat_reviews r
      where r.conversation_id = c.conversation_id and r.covers_until >= c.created_at and r.created_at <= ${until}
      order by r.created_at desc limit 1
    ) r on true
    where c.trial_id = ${trial.id}
    group by c.tried`)
  const results = await db.execute<{ tried: boolean; shopping: number; sold: number }>(sql`
    select tried, count(*) filter (where result in ('sold', 'lost'))::int as shopping,
      count(*) filter (where result = 'sold')::int as sold
    from chat_results where trial_id = ${trial.id} and tried is not null
    group by tried`)
  const side = (tried: boolean): TrialSide => {
    const r = rows.rows.find((x) => x.tried === tried)
    const s = results.rows.find((x) => x.tried === tried)
    return {
      chats: r?.chats ?? 0,
      checked: r?.checked ?? 0,
      right: r?.right ?? 0,
      handedOver: r?.handed ?? 0,
      shopping: s?.shopping ?? 0,
      sold: s?.sold ?? 0,
    }
  }
  return { trial: side(true), current: side(false) }
}

/** Chats on the new version where the Inspector found it got facts wrong, newest first. */
async function wrongChats(db: Db, trial: TrialRow) {
  const rows = await db.execute<{ conversation_id: string; customer: string | null; problem: string }>(sql`
    select distinct on (c.conversation_id) c.conversation_id, ct.name as customer, i->>'problem' as problem
    from agent_trial_chats c
    join chat_reviews r on r.conversation_id = c.conversation_id and r.covers_until >= c.created_at
      and r.flagged and r.verdict is distinct from 'wrong'
    cross join lateral jsonb_array_elements(r.issues) i
    join conversations cv on cv.id = c.conversation_id
    left join contacts ct on ct.id = cv.contact_id
    where c.trial_id = ${trial.id} and c.tried and i->>'kind' in (${sql.join(
      WRONG_FACTS.map((k) => sql`${k}`),
      sql`, `,
    )})
    order by c.conversation_id, r.created_at desc`)
  return rows.rows.map((r) => ({ conversationId: r.conversation_id, customer: r.customer, problem: r.problem }))
}

async function toTrial(db: Db, row: TrialRow): Promise<AgentTrial> {
  const both = await sides(db, row)
  const { verdict, line } = trialVerdict(both.trial, both.current)
  const picked = row.audience.kind === 'customers' ? row.audience.contactIds : []
  const names = picked.length
    ? await db.select({ id: contacts.id, name: contacts.name }).from(contacts).where(inArray(contacts.id, picked))
    : []
  return {
    id: row.id,
    agentKey: row.agentKey,
    changes: row.changes,
    before: row.before,
    audience: row.audience,
    customers: picked.map((id) => ({ id, name: names.find((n) => n.id === id)?.name ?? null })),
    status: row.status,
    stopReason: row.stopReason,
    stopChats: row.stopReason ? await wrongChats(db, row) : [],
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    startedBy: row.startedBy,
    trial: both.trial,
    current: both.current,
    verdict,
    verdictLine: line,
  }
}

/** How many chats a day this agent answered over the last two weeks. */
async function chatsPerDay(db: Db, agentKey: string) {
  const rows = await db.execute<{ n: number }>(sql`
    select count(distinct conversation_id)::int as n from messages
    where sender_type = 'ai' and coalesce(agent_key, 'sales') = ${agentKey}
      and created_at > now() - make_interval(days => ${PACE_DAYS})`)
  return Math.round(((rows.rows[0]?.n ?? 0) / PACE_DAYS) * 10) / 10
}

/** The agent's running trial with how it's going, the ones before it, and its pace. */
export async function getAgentTrials(db: Db, agentKey: string): Promise<AgentTrials> {
  const rows = await db
    .select()
    .from(agentTrials)
    .where(eq(agentTrials.agentKey, agentKey))
    .orderBy(desc(agentTrials.startedAt))
    .limit(20)
  const all = await Promise.all(rows.map((r) => toTrial(db, r)))
  return {
    running: all.find((t) => t.status === 'running') ?? null,
    past: all.filter((t) => t.status !== 'running'),
    chatsPerDay: await chatsPerDay(db, agentKey),
  }
}

export class TrialError extends Error {}

export async function startAgentTrial(db: Db, agentKey: string, body: StartTrialBody, userId: string | null) {
  if (await runningAgentTrial(db, agentKey)) throw new TrialError('It is already trying a new version')
  const agent = await getAgent(db, agentKey)
  if (agent.key !== agentKey) throw new TrialError('Agent not found')
  if (agent.kind !== 'customer') throw new TrialError('Only agents that talk to customers can try changes on chats')
  if (agent.status !== 'live') throw new TrialError('Put it live first')
  const [row] = await db
    .insert(agentTrials)
    .values({
      agentKey,
      changes: body.changes,
      before: { steps: agent.steps, handOver: agent.handOver },
      audience: body.audience,
      startedBy: userId,
    })
    .returning()
  if (!row) throw new TrialError('Couldn’t start')
  return toTrial(db, row)
}

async function trialById(db: Db, id: string) {
  const [row] = await db.select().from(agentTrials).where(eq(agentTrials.id, id))
  if (!row) throw new TrialError('Trial not found')
  return row
}

async function running(db: Db, id: string) {
  const row = await trialById(db, id)
  if (row.status !== 'running') throw new TrialError('This trial has ended')
  return row
}

/** Gives the new version a bigger share of chats; chats already on one version keep it. */
export async function raiseTrialShare(db: Db, id: string, share: TrialShare) {
  const row = await running(db, id)
  if (row.audience.kind !== 'share' || share <= row.audience.share) throw new TrialError('Pick a bigger share')
  await db
    .update(agentTrials)
    .set({ audience: { kind: 'share', share } })
    .where(eq(agentTrials.id, id))
}

/** Ends it: every chat goes back to the agent's saved words at once. */
export async function stopAgentTrial(db: Db, id: string, stopReason?: string) {
  await running(db, id)
  await db
    .update(agentTrials)
    .set({ status: 'stopped', endedAt: new Date(), stopReason: stopReason ?? null })
    .where(eq(agentTrials.id, id))
}

/** Uses the new version for all: its words are saved on the agent (a new version in its history). */
export async function useAgentTrial(db: Db, id: string, userId: string | null) {
  const row = await running(db, id)
  const share = row.audience.kind === 'share' ? `${row.audience.share}% of chats` : 'customers you picked'
  await asActor({ kind: 'owner', userId: userId ?? undefined, reason: `Tried on ${share} first` }, async () => {
    await saveAgent(db, row.agentKey, row.changes)
    await db.update(agentTrials).set({ status: 'used', endedAt: new Date() }).where(eq(agentTrials.id, id))
  })
}

/**
 * After the Inspector checks a chat: stops a trial whose new version keeps getting facts wrong, or does clearly
 * worse than the current one, and tells the team. Silence means no: the shop goes back to what it had.
 */
export async function checkTrialAfterReview(db: Db, conversationId: string) {
  const rows = await db
    .select({ trial: agentTrials })
    .from(agentTrialChats)
    .innerJoin(agentTrials, eq(agentTrials.id, agentTrialChats.trialId))
    .where(
      and(
        eq(agentTrialChats.conversationId, conversationId),
        eq(agentTrialChats.tried, true),
        eq(agentTrials.status, 'running'),
      ),
    )
  for (const { trial } of rows) {
    const wrong = await wrongChats(db, trial)
    const both = await sides(db, trial)
    const { verdict, line } = trialVerdict(both.trial, both.current)
    const reason =
      wrong.length >= TRIAL_STOP_AFTER_WRONG
        ? `It got facts wrong in ${wrong.length} chats`
        : verdict === 'worse'
          ? `${line} than the current version`
          : null
    if (!reason) continue
    await stopAgentTrial(db, trial.id, reason)
    const agent = await getAgent(db, trial.agentKey)
    await notifyTeam(db, {
      kind: 'ai_failing',
      actorType: 'ai',
      body: `${agent.name}: stopped trying the new version. ${reason}; every chat is back on the current one.`,
    })
  }
}
