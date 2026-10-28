import { createTool } from '@mastra/core/tools'
import { eq, getDb, listRoutines, routines } from '@omni/db'
import {
  CUSTOMER_EVENTS,
  describeTrigger,
  FOLLOW_UP_CONDITIONS,
  FOLLOW_UP_STOPS,
  ROUTINE_TOOLSETS,
  type RoutineFollowUp,
  type RoutineTrigger,
  routineBody,
  routineFollowUpSchema,
  routineTriggerSchema,
} from '@omni/shared'
import { type Action, defineAbilityFor, type Subject } from '@omni/shared/ability'
import { z } from 'zod'
import { findTemplate, ROUTINE_TEMPLATES } from './templates.ts'

type Ctx = { requestContext?: { get(key: string): unknown } }
const who = (c: Ctx) => ({
  id: String(c.requestContext?.get('userId') ?? ''),
  role: String(c.requestContext?.get('role') ?? 'agent'),
})
const allowed = (c: Ctx, action: Action, subject: Subject) =>
  defineAbilityFor({ id: who(c).id, role: who(c).role }).can(action, subject)
const confirmed = z
  .boolean()
  .describe('false first, to preview; true only after the user clearly said yes to the preview in this chat')
const preview = (text: string) => ({ ok: false, needsConfirmation: true, preview: text })
const noPermission = { ok: false, error: 'Only owners and admins can change routines' }

// The routine engine imports the assistant's tools, so it is loaded only when a routine is saved.
const engine = () => import('./run.ts')

const hours = (h: number) => (h >= 24 && h % 24 === 0 ? `${h / 24} days` : `${h} hours`)

/** A routine's settings in a few plain lines, for previews. */
function describe(r: {
  name: string
  trigger: RoutineTrigger
  instructions: string
  followUp: RoutineFollowUp | null
  toolsets: string[]
  notify: string
  channels: string[]
}) {
  const lines = [`“${r.name}”: ${describeTrigger(r.trigger)}.`, `Instructions: ${r.instructions}`]
  if (r.followUp) {
    const f = r.followUp
    lines.push(
      `Messages the customer: first ${f.firstAfterHours ? `after ${hours(f.firstAfterHours)}` : 'right away'}` +
        (f.maxMessages > 1 ? `, then every ${hours(f.gapHours)}, at most ${f.maxMessages}` : ', once') +
        `; gives up after ${f.giveUpAfterDays} days.`,
    )
    if (f.onlyIf.length) lines.push(`Only if: ${f.onlyIf.map((c) => FOLLOW_UP_CONDITIONS[c].label).join(', ')}.`)
    if (f.stopWhen.length) lines.push(`Stops when: ${f.stopWhen.map((s) => FOLLOW_UP_STOPS[s].label).join(', ')}.`)
    lines.push(r.notify === 'never' ? 'Never tells you.' : 'Tells the team when it needs a teammate.')
  } else {
    if (r.toolsets.length)
      lines.push(`It may: ${r.toolsets.map((t) => ROUTINE_TOOLSETS[t as keyof typeof ROUTINE_TOOLSETS]).join('; ')}.`)
    const tell = { always: 'every time', needed: 'only when something needs you', never: 'never' }[r.notify]
    lines.push(`Tells you ${tell}${r.notify === 'never' ? '' : ` by ${r.channels.join(' and ')}`}.`)
  }
  return lines.join('\n')
}

export const listRoutinesTool = createTool({
  id: 'list-routines',
  description:
    'The shop’s routines (jobs the AI does by itself on a schedule or when something happens) and ready-made ' +
    'templates not added yet. Check here before creating one: a template may already fit.',
  inputSchema: z.object({}),
  execute: async () => {
    const mine = await listRoutines(getDb())
    const added = new Set(mine.map((r) => r.templateKey))
    return {
      routines: mine.map((r) => ({
        id: r.id,
        name: r.name,
        when: describeTrigger(r.trigger),
        on: r.enabled,
        messagesCustomers: Boolean(r.followUp),
        runningNow: r.running,
        instructions: r.instructions.slice(0, 300),
      })),
      templates: ROUTINE_TEMPLATES.filter((t) => !added.has(t.key)).map((t) => ({
        key: t.key,
        name: t.name,
        when: describeTrigger(t.trigger),
        what: t.description,
      })),
      link: '/autopilot',
    }
  },
})

export const createRoutineTool = createTool({
  id: 'create-routine',
  description:
    'Add a routine: from a template (templateKey from list-routines), or written from what the user asked. A ' +
    'report routine checks the shop and tells the owner; a customer routine (followUp set, trigger a customer ' +
    'event) messages the customer the event is about until it is settled. Instructions are plain words for the ' +
    'AI; in a customer routine {order}, {customer} and {product} are filled in.',
  inputSchema: z.object({
    templateKey: z.string().optional().describe('Add this template as it is; leave the other fields out'),
    name: z.string().max(80).optional(),
    instructions: z.string().max(4000).optional(),
    trigger: routineTriggerSchema.optional().describe('Times are HH:MM in the shop’s time zone; days 0 = Sunday'),
    followUp: routineFollowUpSchema
      .optional()
      .describe(`Only for messaging customers; trigger must be one of ${CUSTOMER_EVENTS.join(', ')}`),
    toolsets: z
      .array(z.enum(Object.keys(ROUTINE_TOOLSETS) as [keyof typeof ROUTINE_TOOLSETS]))
      .optional()
      .describe(
        `Report routines: what it may use. ${Object.entries(ROUTINE_TOOLSETS)
          .map(([k, v]) => `${k}: ${v}`)
          .join('; ')}. Default shop`,
      ),
    notify: z
      .enum(['always', 'needed', 'never'])
      .optional()
      .describe('always: report every run; needed: only when something needs the owner (default); never'),
    channels: z
      .array(z.enum(['inbox', 'telegram']))
      .optional()
      .describe('Where reports go; default inbox'),
    confirmed,
  }),
  execute: async (input, context) => {
    if (!allowed(context, 'update', 'Workspace')) return noPermission
    const template = input.templateKey ? findTemplate(input.templateKey) : undefined
    if (input.templateKey && !template) return { ok: false, error: 'No such template; see list-routines' }
    const followUp = template ? template.followUp : (input.followUp ?? null)
    const parsed = routineBody.safeParse(
      template
        ? { ...template, enabled: true }
        : {
            name: input.name,
            instructions: input.instructions,
            trigger: input.trigger,
            followUp,
            toolsets: followUp ? [] : (input.toolsets ?? ['shop']),
            notify: input.notify ?? 'needed',
            channels: followUp ? ['inbox'] : (input.channels ?? ['inbox']),
            enabled: true,
          },
    )
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
    }
    const body = parsed.data
    if (!input.confirmed) return preview(`Add the routine ${describe(body)}`)
    const { addRoutineFromTemplate, syncRoutineSchedule } = await engine()
    const createdByUserId = who(context).id || undefined
    if (template) {
      await addRoutineFromTemplate(template, { createdByUserId })
    } else {
      const [created] = await getDb()
        .insert(routines)
        .values({ ...body, templateKey: null, createdByUserId: createdByUserId ?? null })
        .returning()
      if (!created) return { ok: false, error: 'Could not save the routine' }
      await syncRoutineSchedule(created)
    }
    return { ok: true, done: `Added “${body.name}”. It is on.`, link: '/autopilot' }
  },
})

export const changeRoutineTool = createTool({
  id: 'change-routine',
  description:
    'Switch a routine on or off, or change its name, instructions or when it runs (id from list-routines). Only ' +
    'the fields given change.',
  inputSchema: z.object({
    id: z.uuid(),
    enabled: z.boolean().optional(),
    name: z.string().max(80).optional(),
    instructions: z.string().max(4000).optional(),
    trigger: routineTriggerSchema.optional(),
    confirmed,
  }),
  execute: async ({ id, confirmed: yes, ...changes }, context) => {
    if (!allowed(context, 'update', 'Workspace')) return noPermission
    const db = getDb()
    const [current] = await db.select().from(routines).where(eq(routines.id, id))
    if (!current) return { ok: false, error: 'No such routine; see list-routines' }
    const next = { ...current, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) }
    const parsed = routineBody.safeParse(next)
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
    }
    const what = [
      changes.enabled !== undefined && (changes.enabled ? 'switch it on' : 'switch it off'),
      changes.name && `rename it to “${changes.name}”`,
      changes.trigger && `run it ${describeTrigger(changes.trigger).toLowerCase()}`,
      changes.instructions && `new instructions: ${changes.instructions}`,
    ].filter(Boolean)
    if (what.length === 0) return { ok: false, error: 'Nothing to change' }
    if (!yes) return preview(`Change “${current.name}”: ${what.join('; ')}.`)
    const [updated] = await db
      .update(routines)
      .set({
        ...changes,
        // Switching a routine back on gives it a fresh start.
        ...(changes.enabled ? { pausedReason: null, failures: 0 } : {}),
        updatedAt: new Date(),
      })
      .where(eq(routines.id, id))
      .returning()
    if (!updated) return { ok: false, error: 'Could not save the routine' }
    const { syncRoutineSchedule } = await engine()
    await syncRoutineSchedule(updated)
    return { ok: true, done: `Saved “${updated.name}”.`, link: '/autopilot' }
  },
})
