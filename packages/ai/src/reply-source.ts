import {
  aiUsage,
  and,
  type Db,
  desc,
  eq,
  getAgentCached,
  getAiSettingsCached,
  lt,
  messages,
  skillVersions,
  sql,
} from '@harbor/db'
import type { AiRunExplanation, ReplySource } from '@harbor/shared'
import { matchSteps } from './followed-steps.ts'
import { playbookList } from './playbooks.ts'

/**
 * Where a customer reply came from, for "Why this answer" (Manifest's message source): the agent, the skills it
 * used with their version now, the agent's steps it followed and the hand-over reason that fits, and what it cost.
 * The steps are matched once, the first time someone asks, and kept on the message.
 */
export async function replySource(db: Db, messageId: string, explained: AiRunExplanation): Promise<ReplySource> {
  const [message] = await db.select().from(messages).where(eq(messages.id, messageId))
  if (!message) return { agent: null, skills: [], steps: [], handOver: null, costUsd: null }
  const agentKey = message.agentKey ?? 'sales'
  const agent = await getAgentCached(db, agentKey)

  const asked = new Set(
    explained.steps.flatMap((s) =>
      s.kind === 'tool' && s.tool === 'skill' ? [String((s.input as { name?: unknown } | null)?.name ?? '')] : [],
    ),
  )
  const used = asked.size ? (await playbookList(db)).filter((p) => asked.has(p.skill) || asked.has(p.name)) : []
  const versions = await skillVersions(
    db,
    used.map((p) => p.id),
  )

  const handedOver = explained.steps.some((s) => s.kind === 'tool' && s.tool === 'handoverTool')
  const reasons =
    agentKey === 'sales'
      ? (await getAiSettingsCached(db)).avoid
          .split('\n')
          .map((l) => l.replace(/^\s*[-•*]\s*/, '').trim())
          .filter(Boolean)
      : agent.handOver
  // The words to match: the agent's steps, or the lines of the skills it used when it has none (the Sales agent).
  const candidates = agent.steps.length
    ? agent.steps
    : used
        .flatMap((p) => p.instructions.split('\n'))
        .map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
        .filter((l) => l.length > 3)
        .slice(0, 40)
  let followed = message.followed
  if (!followed && message.content.trim() && (candidates.length || handedOver)) {
    const [customer] = await db
      .select({ content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, message.conversationId),
          eq(messages.direction, 'inbound'),
          lt(messages.createdAt, message.createdAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1)
    const found = await matchSteps({
      steps: candidates,
      reasons,
      customer: customer?.content ?? '',
      reply: message.content,
      handedOver,
    }).catch(() => null)
    if (found) {
      followed = {
        ...found,
        lines: found.steps.flatMap((n) => (candidates[n - 1] ? [candidates[n - 1] as string] : [])),
      }
      await db.update(messages).set({ followed }).where(eq(messages.id, messageId))
    }
  }
  const [cost] = message.aiTraceId
    ? await db
        .select({ usd: sql<number | null>`sum(${aiUsage.costUsd})` })
        .from(aiUsage)
        .where(eq(aiUsage.traceId, message.aiTraceId))
    : []
  return {
    agent: agent.name,
    skills: used.map((p) => ({ name: p.name, version: versions.get(p.id)?.version ?? 1 })),
    steps: followed?.lines ?? [],
    handOver: followed?.handOver ? (reasons[followed.handOver - 1] ?? null) : null,
    costUsd: cost?.usd ?? null,
  }
}
