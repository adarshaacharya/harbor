import { eq, getDb, listRoutines, routines } from '@harbor/db'
import {
  CUSTOMER_EVENTS,
  describeTrigger,
  FOLLOW_UP_CONDITIONS,
  FOLLOW_UP_STOPS,
  type MadeItem,
  ROUTINE_TOOLSETS,
  type RoutineFollowUp,
  type RoutineTrigger,
  routineBody,
  routineFollowUpSchema,
  routineTriggerSchema,
} from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { changeTool } from '../change-tool.ts'
import { findTemplate, ROUTINE_TEMPLATES } from './templates.ts'

type Ctx = { requestContext?: { get(key: string): unknown } }
const who = (c: Ctx) => ({ id: String(c.requestContext?.get('userId') ?? '') })
const ROUTINES_REFUSED = 'Only owners and admins can change routines'

// The routine engine imports the assistant's tools, so it is loaded only when a routine is saved.
const engine = () => import('./run.ts')

const hours = (h: number) => (h >= 24 && h % 24 === 0 ? `${h / 24} days` : `${h} hours`)

/** A routine's settings in a few plain lines, for its approval card. */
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
  return lines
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
      link: '/routines',
    }
  },
})

const createRoutineInput = z.object({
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
})

/** A new routine from the agent's input (a template or its own settings), validated, or what's wrong with it. */
function prepareRoutine(input: z.infer<typeof createRoutineInput>) {
  const template = input.templateKey ? findTemplate(input.templateKey) : undefined
  if (input.templateKey && !template) return { error: 'No such template; see list-routines' }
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
    return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
  }
  return { body: parsed.data, template }
}

export const createRoutineTool = changeTool({
  id: 'create-routine',
  page: '/routines',
  permission: ['update', 'Workspace'],
  refused: ROUTINES_REFUSED,
  description:
    'Add a routine: from a template (templateKey from list-routines), or written from what the user asked. A ' +
    'report routine checks the shop and tells the owner; a customer routine (followUp set, trigger a customer ' +
    'event) messages the customer the event is about until it is settled. Instructions are plain words for the ' +
    'AI; in a customer routine {order}, {customer} and {product} are filled in.',
  inputSchema: createRoutineInput,
  check: async (input) => {
    const ready = prepareRoutine(input)
    if (ready.error !== undefined) return { error: ready.error }
    const [, ...lines] = describe(ready.body)
    return {
      card: {
        title: `Add the routine “${ready.body.name}”?`,
        rows: [{ name: 'When', to: describeTrigger(ready.body.trigger) }],
        notes: lines,
      },
    }
  },
  execute: async (input, context) => {
    const ready = prepareRoutine(input)
    if (ready.error !== undefined) return { ok: false, error: ready.error }
    const { body, template } = ready
    const { addRoutineFromTemplate, syncRoutineSchedule } = await engine()
    const createdByUserId = who(context).id || undefined
    let created: typeof routines.$inferSelect | undefined
    if (template) {
      created = await addRoutineFromTemplate(template, { createdByUserId })
    } else {
      ;[created] = await getDb()
        .insert(routines)
        .values({ ...body, templateKey: null, createdByUserId: createdByUserId ?? null })
        .returning()
      if (!created) return { ok: false, error: 'Could not save the routine' }
      await syncRoutineSchedule(created)
    }
    const link = `/routines/${created.id}`
    return {
      ok: true,
      done: `Added “${body.name}”. It is on.`,
      link,
      made: { kind: 'routine', name: body.name, link } satisfies MadeItem,
    }
  },
})

/** A routine and the changes to make to it, validated, with what they do in plain words; or what's wrong. */
async function prepareChange({ id, ...changes }: z.infer<typeof changeRoutineInput>) {
  const [current] = await getDb().select().from(routines).where(eq(routines.id, id))
  if (!current) return { error: 'No such routine; see list-routines' }
  const next = { ...current, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) }
  const parsed = routineBody.safeParse(next)
  if (!parsed.success) {
    return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
  }
  const what = [
    changes.enabled !== undefined && (changes.enabled ? 'Switch it on' : 'Switch it off'),
    changes.name && `Rename it to “${changes.name}”`,
    changes.trigger && `Run it ${describeTrigger(changes.trigger).toLowerCase()}`,
    changes.instructions && `New instructions: ${changes.instructions}`,
  ].filter((w): w is string => Boolean(w))
  if (what.length === 0) return { error: 'Nothing to change' }
  return { current, changes, what }
}

const changeRoutineInput = z.object({
  id: z.uuid(),
  enabled: z.boolean().optional(),
  name: z.string().max(80).optional(),
  instructions: z.string().max(4000).optional(),
  trigger: routineTriggerSchema.optional(),
})

export const changeRoutineTool = changeTool({
  id: 'change-routine',
  page: '/routines',
  permission: ['update', 'Workspace'],
  refused: ROUTINES_REFUSED,
  description:
    'Switch a routine on or off, or change its name, instructions or when it runs (id from list-routines). Only ' +
    'the fields given change.',
  inputSchema: changeRoutineInput,
  check: async (input) => {
    const ready = await prepareChange(input)
    if (ready.error !== undefined) return { error: ready.error }
    return {
      card: {
        title: `Change the routine “${ready.current.name}”?`,
        link: `/routines/${ready.current.id}`,
        notes: ready.what,
      },
    }
  },
  execute: async (input) => {
    const ready = await prepareChange(input)
    if (ready.error !== undefined) return { ok: false, error: ready.error }
    const { changes } = ready
    const { id } = input
    const db = getDb()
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
    const link = `/routines/${updated.id}`
    return {
      ok: true,
      done: `Saved “${updated.name}”.`,
      link,
      made: { kind: 'routine', name: updated.name, link } satisfies MadeItem,
    }
  },
})
