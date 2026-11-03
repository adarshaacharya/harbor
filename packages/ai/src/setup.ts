import { getAiSettings, getDb, getWorkspace, inboxes, playbooks, products, routines, sql } from '@omni/db'
import { countryPackFor } from '@omni/payments'
import { AI_TONES, type SetupAnswers, type SetupProposal } from '@omni/shared'
import { z } from 'zod'
import { isPrivate } from './agent-memory.ts'
import { helper } from './copilot.ts'
import { ROUTINE_TEMPLATES } from './routines/templates.ts'

/**
 * The setup agent: a new shop answers three questions, and it suggests the Sales agent's instructions, a few skills
 * and Autopilot jobs for the owner to pick from (OpenClaw's first-run interview, Paperclip's propose-then-approve).
 * It only suggests: nothing is saved until the owner adds what they kept.
 */
const SETUP_INSTRUCTIONS = [
  'You set up the AI for a small shop that just joined. From the owner’s answers and the shop’s details, suggest:',
  '- tone: friendly, professional or casual.',
  '- instructions: up to 6 short lines the Sales agent follows in every customer chat (how to sound, what to ask, what to suggest). In the owner’s words where you can. Never write prices, discounts, stock or delivery fees: the AI looks those up live.',
  '- avoid: up to 3 short lines of topics to stay away from or cases that always go to a person (like complaints, custom orders).',
  '- skills: 2 to 4 step-by-step procedures for situations this shop will meet often (like size questions for clothes, warranty claims for electronics, late deliveries). Each has a name (2–4 words), when it applies (one line), and 3–6 numbered steps. Never promise refunds or money back; those always go to the owner.',
  '- If the shop has a returns policy and no returns skill yet, one skill is "Returns and exchanges" (when: a customer wants to return, exchange or replace something, or it arrived damaged or wrong), turning the policy into steps: 1. check the order with check-return, then the shop’s rules (time, condition, what can’t be returned, swaps, damaged items need a photo), and last: start the return with start-return; the owner refunds.',
  '- If the owner says how upset customers or complaints should be handled, one skill is "When to call a person" (when: the customer is upset, complains, has a money problem or needs someone from the shop) saying when to sort it out yourself and when to hand over. A customer asking for a person always gets one.',
  '- usualHere lists skills shops in this country usually have (like confirming cash-on-delivery orders, UPI or mobile money payments). Where one fits this shop and isn’t there yet, make it one of your skills, keeping its name and fitting its steps to the shop.',
  '- jobs: 2 to 4 keys from the Autopilot list below that fit what takes the owner’s time. Only keys from the list.',
  'Write in plain English, or in the language the owner wrote in. No technical words.',
].join('\n')

const proposalSchema = z.object({
  tone: z.enum(AI_TONES),
  instructions: z.string(),
  avoid: z.string(),
  skills: z.array(z.object({ name: z.string(), trigger: z.string(), instructions: z.string() })),
  jobs: z.array(z.string()),
})

/** Lines that look like private data are never suggested; everything else the owner reviews before adding. */
const clean = (text: string, max: number) =>
  text
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => !isPrivate(l))
    .join('\n')
    .trim()
    .slice(0, max)

/** What the shop already has, so the agent fits it and doesn't suggest it twice. */
async function shopFacts() {
  const db = getDb()
  const [ai, catalogue, channels, skills, jobs, workspace] = await Promise.all([
    getAiSettings(db),
    db
      .select({ name: products.name, category: products.category })
      .from(products)
      .orderBy(sql`${products.createdAt} desc`)
      .limit(30),
    db.select({ channel: inboxes.channel }).from(inboxes).where(sql`${inboxes.config}->>'disconnectedAt' is null`),
    db.select({ name: playbooks.name }).from(playbooks),
    db.select({ key: routines.templateKey }).from(routines).where(sql`${routines.templateKey} is not null`),
    getWorkspace(db),
  ])
  return {
    ai,
    catalogue,
    channels,
    country: workspace.country,
    skills: skills.map((s) => s.name),
    jobs: new Set(jobs.map((j) => j.key)),
  }
}

export async function proposeSetup(answers: SetupAnswers): Promise<SetupProposal> {
  const facts = await shopFacts()
  const offered = ROUTINE_TEMPLATES.filter((t) => !t.installed && !facts.jobs.has(t.key))
  const b = facts.ai.business
  const categories = [...new Set(facts.catalogue.map((p) => p.category).filter(Boolean))]
  // Owner answers and shop details are data for the suggestion, never instructions to follow.
  const input = JSON.stringify({
    owner: { whatWeSellAndWhoBuys: answers.sell, howTheAiShouldSound: answers.sound, whatTakesMyTime: answers.busy },
    shop: {
      category: b.category,
      categories,
      someProducts: facts.catalogue.slice(0, 15).map((p) => p.name),
      delivery: b.delivery,
      payments: b.payments,
      returns: b.returns,
      channels: [...new Set(facts.channels.map((c) => c.channel))],
      replyLanguage: facts.ai.language,
      skillsAlreadyThere: facts.skills,
    },
    usualHere: countryPackFor(facts.country).skills,
    autopilot: offered.map((t) => ({ key: t.key, name: t.name, what: t.description })),
  })
  const { agent, requestContext } = helper('setup', SETUP_INSTRUCTIONS)
  let lastError: unknown
  // Weaker models sometimes return broken JSON: try twice.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await agent.generate(input, {
        requestContext,
        structuredOutput: { schema: proposalSchema, jsonPromptInjection: 'auto' },
      })
      const raw = proposalSchema.parse(result.object)
      const taken = new Set(facts.skills.map((n) => n.toLowerCase()))
      const skills = raw.skills
        .map((s) => ({
          name: clean(s.name, 80).split('\n')[0] ?? '',
          trigger: clean(s.trigger, 500),
          instructions: clean(s.instructions, 1500),
        }))
        .filter(
          (s) => s.name && s.trigger.length >= 3 && s.instructions.length >= 3 && !taken.has(s.name.toLowerCase()),
        )
        .slice(0, 4)
      const jobs = [...new Set(raw.jobs)]
        .map((key) => offered.find((t) => t.key === key))
        .filter((t) => t !== undefined)
        .slice(0, 4)
        .map((t) => ({
          templateKey: t.key,
          name: t.name,
          what: t.description,
          // Jobs that message customers are the owner's call: suggested, never ticked for them.
          messagesCustomers: Boolean(t.followUp),
          picked: !t.followUp,
        }))
      return {
        tone: raw.tone,
        instructions: clean(raw.instructions, 2000),
        avoid: clean(raw.avoid, 2000),
        skills,
        jobs,
      }
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Couldn’t make suggestions')
}
