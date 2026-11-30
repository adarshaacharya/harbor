import { z } from 'zod'

/**
 * Artifacts: a job a customer finishes by tapping inside the chat (Manifest AI's Artifacts, Claude's "small
 * interactive tool"), made once from the shop's words and run the same way every time, with no AI between taps.
 * An artifact is a JSON file of our building blocks; the AI or the owner combines them, code runs them.
 */

/** Where an artifact can open. */
export const ARTIFACT_CHANNELS = ['web', 'whatsapp', 'instagram', 'messenger', 'email'] as const
export type ArtifactChannel = (typeof ARTIFACT_CHANNELS)[number]

/** The most steps one artifact has, and the most choices one step shows (a WhatsApp list holds 10). */
export const MAX_ARTIFACT_STEPS = 12
export const MAX_ARTIFACT_CHOICES = 10

/** What each kind of input accepts. */
export const ARTIFACT_INPUTS = ['text', 'number', 'phone', 'email', 'date'] as const

/**
 * The actions a `do` step can take, each through the app's own code with its checks. Money never moves without the
 * owner: a return that wants money back always goes to them.
 */
export const ARTIFACT_ACTIONS = {
  start_return: 'Book a return or exchange',
  cancel_order: 'Cancel the order (before it’s sent)',
  handover: 'Hand the chat to the team',
  add_label: 'Add a label to the chat',
  continue_chat: 'Let the AI carry on in the chat',
} as const
export type ArtifactAction = keyof typeof ARTIFACT_ACTIONS

/** The most products a compare step lines up: three fit side by side in a phone's chat. */
export const MAX_COMPARE_PRODUCTS = 3

/** What a compare step can show for each product, all from the catalogue except `why`, the AI's line for this chat. */
export const COMPARE_ROWS = ['price', 'stock', 'rating', 'why'] as const

/** What a return can ask for (RETURN_WANTS). */
const wants = z.enum(['refund', 'exchange', 'replace'])

const stepId = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'Step ids are short lowercase words, like "reason"')
/**
 * Shown only when earlier answers match: `{ "reason": "damaged" }`, or several allowed values
 * `{ "reason": ["damaged", "wrong_item"] }`. A check's answer is "pass" or "fail".
 */
const when = z.record(stepId, z.union([z.string(), z.array(z.string()).min(1)]))

const choice = z.object({
  id: stepId,
  /** As the customer reads it; a WhatsApp list row holds 24 characters. */
  label: z.string().trim().min(1).max(24),
  /** For a return: what picking it asks for. */
  wants: wants.optional(),
  when: when.optional(),
})

const base = { id: stepId, when: when.optional() }

export const artifactStep = z.union([
  z.object({
    ...base,
    ask: z.string().trim().min(2).max(120),
    /**
     * Fixed choices, the items of the order the artifact opened for, or the options (sizes, colours) in stock of the
     * product picked in the compare step.
     */
    choices: z.union([
      z.literal('order_items'),
      z.literal('picked_variants'),
      z.array(choice).min(1).max(MAX_ARTIFACT_CHOICES),
    ]),
  }),
  z.object({
    ...base,
    input: z.string().trim().min(2).max(120),
    kind: z.enum(ARTIFACT_INPUTS),
  }),
  z.object({
    ...base,
    /** Worked out by code from the order: "pass" or "fail". */
    policy_check: z.union([
      z.object({ sent_within_days: z.number().int().min(1).max(365) }),
      z.object({ not_shipped: z.literal(true) }),
    ]),
  }),
  z.object({
    ...base,
    show: z.string().trim().min(2).max(400),
  }),
  z.object({
    ...base,
    /**
     * Two or three products side by side, the ones the AI opened it with; the customer taps one. Each row is one
     * thing about them, with its label in the shop's words, e.g. { "row": "price", "label": "Price" }.
     */
    compare: z
      .array(z.object({ row: z.enum(COMPARE_ROWS), label: z.string().trim().min(1).max(20) }))
      .min(1)
      .max(COMPARE_ROWS.length),
    /** The button under each product, e.g. "Pick this". */
    pick: z.string().trim().min(2).max(20),
  }),
  z.object({
    ...base,
    /** Where the order stands, worked out by code: confirmed, with the courier, delivered, with its tracking link. */
    order_status: z.literal(true),
  }),
  z.object({
    ...base,
    do: z.enum(Object.keys(ARTIFACT_ACTIONS) as [ArtifactAction, ...ArtifactAction[]]),
    /** start_return: the steps that hold the item, the reason, what they want and the window check. cancel_order:
     * the step that holds the reason. */
    items: stepId.optional(),
    reason: stepId.optional(),
    wants: stepId.optional(),
    window: stepId.optional(),
    /** add_label: the label; handover: the note for the team; continue_chat: what the AI does next. */
    label: z.string().trim().min(1).max(40).optional(),
    note: z.string().trim().min(1).max(200).optional(),
  }),
])
export type ArtifactStep = z.infer<typeof artifactStep>

export const artifactDefinition = z.object({
  artifact: stepId,
  /** The card's title, e.g. "Return or exchange". */
  title: z.string().trim().min(2).max(40),
  /** When the AI opens it, in plain words. */
  opens_on: z.string().trim().min(3).max(200),
  /** When it must not open, even if it looks close. */
  not_for: z.string().trim().max(200).optional(),
  /** Its last line once done, e.g. "Booked in {taps} taps". */
  done: z.string().trim().max(80).optional(),
  channels: z.array(z.enum(ARTIFACT_CHANNELS)).min(1),
  steps: z.array(artifactStep).min(1).max(MAX_ARTIFACT_STEPS),
})
export type ArtifactDefinition = z.infer<typeof artifactDefinition>

export const stepKind = (s: ArtifactStep) =>
  'ask' in s
    ? 'ask'
    : 'input' in s
      ? 'input'
      : 'compare' in s
        ? 'compare'
        : 'policy_check' in s
          ? 'check'
          : 'show' in s || 'order_status' in s
            ? 'show'
            : 'do'

/**
 * What's wrong with an artifact beyond its shape, in plain words, each with the step it's about; empty when it can
 * run. The same checks run on the AI's draft, the owner's JSON edits, and before a run starts.
 */
export function artifactProblems(def: ArtifactDefinition): { step: string | null; problem: string }[] {
  const problems: { step: string | null; problem: string }[] = []
  const seen = new Map<string, ArtifactStep>()
  // The values an earlier step can answer with, to check `when`.
  const answers = (s: ArtifactStep): string[] | null =>
    'policy_check' in s
      ? ['pass', 'fail']
      : 'choices' in s && Array.isArray(s.choices)
        ? s.choices.map((c) => c.id)
        : null
  const checkWhen = (owner: string, w: Record<string, string | string[]> | undefined) => {
    for (const [ref, value] of Object.entries(w ?? {})) {
      const earlier = seen.get(ref)
      if (!earlier) {
        problems.push({ step: owner, problem: `“${ref}” must be a step before this one` })
        continue
      }
      const allowed = answers(earlier)
      for (const v of [value].flat())
        if (allowed && !allowed.includes(v))
          problems.push({ step: owner, problem: `“${ref}” never answers “${v}” (it can be ${allowed.join(', ')})` })
    }
  }
  for (const s of def.steps) {
    if (seen.has(s.id)) problems.push({ step: s.id, problem: 'Two steps share this id' })
    checkWhen(s.id, s.when)
    if ('choices' in s && Array.isArray(s.choices)) {
      const ids = s.choices.map((c) => c.id)
      if (new Set(ids).size !== ids.length) problems.push({ step: s.id, problem: 'Two choices share an id' })
      for (const c of s.choices) checkWhen(s.id, c.when)
    }
    if ('do' in s && s.do === 'start_return') {
      const ref = (key: 'items' | 'reason' | 'wants' | 'window', want: string) => {
        const id = s[key]
        if (!id) return problems.push({ step: s.id, problem: `Say which step holds the ${want} (“${key}”)` })
        const target = seen.get(id)
        if (!target) return problems.push({ step: s.id, problem: `“${id}” must be a step before this one` })
        if (key === 'items' && !('choices' in target && target.choices === 'order_items'))
          problems.push({ step: s.id, problem: `“${id}” must ask for items from the order` })
        if (
          key === 'wants' &&
          !('choices' in target && Array.isArray(target.choices) && target.choices.every((c) => c.wants))
        )
          problems.push({
            step: s.id,
            problem: `Every choice in “${id}” must say what it wants (exchange, replace or refund)`,
          })
        if (key === 'window' && !('policy_check' in target))
          problems.push({ step: s.id, problem: `“${id}” must be a policy check` })
        return null
      }
      ref('items', 'items')
      ref('reason', 'reason')
      ref('wants', 'choice of what they want')
      if (s.window) ref('window', 'window check')
    }
    if ('compare' in s && [...seen.values()].some((e) => 'compare' in e))
      problems.push({ step: s.id, problem: 'One compare step per artifact' })
    if ('compare' in s && new Set(s.compare.map((r) => r.row)).size !== s.compare.length)
      problems.push({ step: s.id, problem: 'Each row once' })
    if ('choices' in s && s.choices === 'picked_variants' && ![...seen.values()].some((e) => 'compare' in e))
      problems.push({ step: s.id, problem: 'A compare step must come before it, to pick the product' })
    if ('do' in s && s.do === 'add_label' && !s.label) problems.push({ step: s.id, problem: 'Say the label to add' })
    if ('do' in s && s.do === 'cancel_order' && s.reason && !seen.has(s.reason))
      problems.push({ step: s.id, problem: `“${s.reason}” must be a step before this one` })
    seen.set(s.id, s)
  }
  if (!def.steps.some((s) => 'ask' in s || 'input' in s || 'compare' in s))
    problems.push({ step: null, problem: 'It needs at least one step the customer answers' })
  return problems
}

/** Whether an artifact works on an order (its items, its sent date, a return): it then opens for one order. */
export const artifactNeedsOrder = (def: ArtifactDefinition) =>
  def.steps.some(
    (s) =>
      ('choices' in s && s.choices === 'order_items') ||
      'policy_check' in s ||
      'order_status' in s ||
      ('do' in s && (s.do === 'start_return' || s.do === 'cancel_order')),
  )

/** Whether an artifact lines up products: it then opens with the two or three the AI picked for the chat. */
export const artifactNeedsProducts = (def: ArtifactDefinition) => def.steps.some((s) => 'compare' in s)

/** The products a compare step lines up, as the card draws them: a column each, a cell per row. */
export type ArtifactCompare = {
  rows: string[]
  products: { id: string; name: string; photo?: string; cells: string[] }[]
  /** The button under each. */
  pick: string
}

/** One step of a run as the customer sees it: the card shows every step so far, then the one waiting. */
export type ArtifactCardStep = {
  id: string
  kind: 'ask' | 'input' | 'compare' | 'check' | 'show' | 'do'
  /** The question, the message or the outcome line. */
  text: string
  /** For a step waiting on the customer: what they can pick, or what they type. */
  choices?: { id: string; label: string; detail?: string }[]
  input?: (typeof ARTIFACT_INPUTS)[number]
  /** Their answer once given (a choice's label, what they typed), or a check's result line. */
  answer?: string
  /** A check or action that didn't go their way, shown in a quieter colour. */
  ok?: boolean
  /** A page to open with it, e.g. the courier's tracking page. */
  link?: string
  /** A compare step's products side by side; its choices are the products. */
  compare?: ArtifactCompare
  done: boolean
}

/** A run of an artifact, as a chat shows it: one card filled in step by step. */
export type ArtifactCard = {
  runId: string
  artifact: string
  title: string
  /** The order it's for, e.g. 1042. */
  orderNumber: number | null
  status: 'open' | 'done' | 'left'
  steps: ArtifactCardStep[]
  /** Its last line once done. */
  done: string | null
  /**
   * Finished and handed back to the AI (a continue_chat step): what the customer picked, said for them in the chat
   * ("Maroon silk kurta · M"), so the AI answers it. Null otherwise.
   */
  continues: string | null
}

/** About a draft: the words it came from, which lines each step came from, and the AI's one question on a gap. */
export type ArtifactDraftNotes = {
  lines: string[]
  /** The owner's answers to the AI's questions so far, used again on a redraft. */
  answers: string[]
  sources: { step: string; lines: number[] }[]
  question: { text: string; choices: string[] } | null
}

/** An artifact as the owner's screens show it. */
export type ArtifactItem = {
  id: string
  key: string
  name: string
  /** The skill it was made from, if any. */
  skill: { id: string; name: string; version: number | null } | null
  definition: ArtifactDefinition | null
  draft: ArtifactDefinition | null
  draftNotes: ArtifactDraftNotes | null
  version: number
  enabled: boolean
  approvedBy: string | null
  approvedAt: string | null
  /** The last 7 days: chats it opened in, how many finished, and taps on the finished ones. */
  stats: { opened: number; finished: number; taps: number | null }
}

/** Saving a hand edit: the JSON as the owner wrote it. */
export const saveArtifactDraftBody = z.object({ definition: artifactDefinition })

/** A new artifact: from a Library template, a skill, or one line saying what it should do. */
export const createArtifactBody = z.union([
  z.object({ template: z.string().min(1).max(60) }),
  z.object({ playbookId: z.uuid() }),
  z.object({ words: z.string().trim().min(10).max(1000) }),
])

/** Drafting again: with a change the owner asked for, or the answer to the AI's question. */
export const redraftArtifactBody = z.object({
  change: z.string().trim().min(3).max(300).optional(),
  answer: z.string().trim().min(1).max(200).optional(),
})
