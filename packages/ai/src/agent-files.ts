import { and, asc, createAgent, eq, getAgents, getDb, inShop, isNull, playbooks, sql, testChats } from '@harbor/db'
import {
  AGENT_FILE_VERSION,
  AGENT_ICONS,
  type AgentFile,
  type AgentIcon,
  agentFile,
  CUSTOMER_TOOL_GROUPS,
  type CustomerToolGroup,
  DEFAULT_CUSTOMER_TOOL_GROUPS,
  MAX_AGENT_FILE_SKILLS,
  MAX_AGENT_STEPS,
  MAX_HAND_OVERS,
  SKILL_FILE_MAX_BYTES,
  type SkillFileFlag,
} from '@harbor/shared'
import { strToU8, zipSync } from 'fflate'
import { z } from 'zod'
import { addTests } from './library/index.ts'
import {
  fileTests,
  flagWords,
  freeSkillName,
  readSkillFolder,
  readTests,
  SkillFileError,
  skillFolder,
  slug,
  unpack,
} from './skill-files.ts'

/**
 * Customer agents as files, in Mastra's file-based agent layout but only its words (agents here are the shop's data,
 * not code, and code from a file never runs): a folder with instructions.md (its job, when it steps in, steps, never
 * rules, hand-over), agent.json (name, icon, tool groups, tests, the format's version) and skills/ in the Agent Skills
 * format. A Mastra agent folder without agent.json still reads: its instructions become steps, with look-up tools.
 */

const WHEN = '## When it steps in'
const STEPS = '## Steps'
const NEVER = '## Never'
const HAND_OVER = '## Hand to the team when'

const numbered = (lines: string[]) => lines.map((l, i) => `${i + 1}. ${l}`).join('\n')
const bullets = (lines: string[]) => lines.map((l) => `- ${l}`).join('\n')

function instructionsMarkdown(a: Pick<AgentFile, 'name' | 'job' | 'topics' | 'steps' | 'neverRules' | 'handOver'>) {
  const parts = [`# ${a.name}`]
  if (a.job.trim()) parts.push(a.job.trim())
  parts.push(`${WHEN}\n\n${a.topics.trim()}`)
  if (a.steps.length) parts.push(`${STEPS}\n\n${numbered(a.steps)}`)
  if (a.neverRules.length) parts.push(`${NEVER}\n\n${bullets(a.neverRules)}`)
  if (a.handOver.length) parts.push(`${HAND_OVER}\n\n${bullets(a.handOver)}`)
  return `${parts.join('\n\n')}\n`
}

/** A shop's customer agent with its skills and their tests, as the file Download saves; null when it can't be one. */
export async function agentDownload(key: string) {
  const db = getDb()
  const agent = (await getAgents(db)).find((a) => a.key === key)
  if (agent?.kind !== 'customer' || agent.builtIn) return null
  const tests = (playbookId: string | null) =>
    db
      .select({ chat: testChats.chat, expect: testChats.expect, persona: testChats.persona })
      .from(testChats)
      .where(
        and(
          eq(testChats.agentKey, key),
          playbookId ? eq(testChats.playbookId, playbookId) : isNull(testChats.playbookId),
        ),
      )
      .orderBy(asc(testChats.createdAt))
  const skills = await db
    .select()
    .from(playbooks)
    .where(sql`${playbooks.agents} @> array[${key}]::text[]`)
    .orderBy(asc(playbooks.createdAt))
    .limit(MAX_AGENT_FILE_SKILLS)
  const folders: Record<string, ReturnType<typeof skillFolder>> = {}
  for (const skill of skills) {
    let name = slug(skill.name)
    for (let n = 2; folders[name]; n++) name = `${slug(skill.name).slice(0, 60)}-${n}`
    folders[name] = skillFolder(skill, fileTests(await tests(skill.id)).slice(0, 10))
  }
  const settings = {
    version: AGENT_FILE_VERSION,
    name: agent.name,
    icon: agent.icon,
    toolGroups: agent.toolGroups,
    tests: fileTests(await tests(null)).slice(0, 10),
  }
  const folder = slug(agent.name)
  const bytes = zipSync({
    [folder]: {
      'instructions.md': strToU8(instructionsMarkdown(agent)),
      'agent.json': strToU8(`${JSON.stringify(settings, null, 2)}\n`),
      ...(skills.length ? { skills: folders } : {}),
    },
  })
  return { fileName: `${folder}.zip`, bytes }
}

const listLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)

/** instructions.md in parts: ours has headed sections; a Mastra prompt is one block, read as steps. */
function readInstructions(md: string) {
  const text = md.replace(/\r\n/g, '\n').trim()
  const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? ''
  const body = text.replace(/^#\s+.+\n*/, '')
  const sections = new Map<string, string>()
  const firstHeading = body.search(/^## /m)
  const intro = (firstHeading >= 0 ? body.slice(0, firstHeading) : body).trim()
  if (firstHeading >= 0)
    for (const part of body.slice(firstHeading).split(/^(?=## )/m)) {
      const [heading = '', ...rest] = part.split('\n')
      sections.set(heading.trim().toLowerCase(), rest.join('\n').trim())
    }
  const ours = [WHEN, STEPS, NEVER, HAND_OVER].some((h) => sections.has(h.toLowerCase()))
  if (!ours) {
    // A prompt from elsewhere: its list items, else its paragraphs, are the steps.
    const items = body.split('\n').filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(l))
    const steps = items.length
      ? listLines(items.join('\n'))
      : body.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim())
    return { title, job: '', topics: '', steps: steps.filter(Boolean), neverRules: [], handOver: [], ours }
  }
  const get = (h: string) => sections.get(h.toLowerCase()) ?? ''
  return {
    title,
    job:
      intro
        .split(/\n\s*\n/)[0]
        ?.replace(/\s+/g, ' ')
        .trim() ?? '',
    topics: get(WHEN).replace(/\s+/g, ' ').trim(),
    steps: listLines(get(STEPS)),
    neverRules: listLines(get(NEVER)),
    handOver: listLines(get(HAND_OVER)),
    ours,
  }
}

const settingsFile = z.object({
  version: z.number().optional(),
  name: z.string().optional(),
  icon: z.string().optional(),
  toolGroups: z.array(z.string()).optional(),
  tests: z.array(z.unknown()).optional(),
})

const fromSlug = (name: string) => {
  const words = name.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * An agent from a file, for the owner to check: our .zip, or a Mastra agent folder (only its words). Throws
 * SkillFileError with what to do when it can't be one. `notes` are guesses the owner should check.
 */
export async function readAgentFile(
  data: Uint8Array,
): Promise<{ agent: AgentFile; leftOut: string[]; notes: SkillFileFlag[] }> {
  if (data.byteLength > SKILL_FILE_MAX_BYTES) throw new SkillFileError('This file is too big. Agents are under 1 MB.')
  const files = unpack(data)
  const depth = (p: string) => p.split('/').length
  const named = (n: string) =>
    [...files.keys()].filter((p) => p.split('/').pop()?.toLowerCase() === n).sort((a, b) => depth(a) - depth(b))
  const instructionsPath = named('instructions.md')[0]
  if (!instructionsPath) {
    if (named('skill.md').length) throw new SkillFileError('This is a skill. Add it on the Skills tab.')
    throw new SkillFileError('No agent in this file. Choose an agent’s .zip.')
  }
  const dir = instructionsPath.slice(0, instructionsPath.lastIndexOf('/') + 1)
  const words = readInstructions(new TextDecoder().decode(files.get(instructionsPath)))
  const leftOut: string[] = []
  const notes: SkillFileFlag[] = []

  let settings: z.infer<typeof settingsFile> = {}
  const settingsJson = files.get(`${dir}agent.json`)
  if (settingsJson) {
    try {
      settings = settingsFile.parse(JSON.parse(new TextDecoder().decode(settingsJson)))
    } catch {
      leftOut.push('its settings (agent.json couldn’t be read)')
    }
  }
  const known = new Set<string>(CUSTOMER_TOOL_GROUPS.map((g) => g.id))
  const toolGroups = settings.toolGroups
    ? settings.toolGroups.filter((g): g is CustomerToolGroup => known.has(g))
    : DEFAULT_CUSTOMER_TOOL_GROUPS
  const unknownTools = (settings.toolGroups ?? []).filter((g) => !known.has(g))
  if (unknownTools.length) leftOut.push(`tools this app doesn’t have (${unknownTools.join(', ')})`)
  if (!settingsJson)
    notes.push({
      quote: '',
      why: 'It came without its settings, so it can only look things up. Give it more tools after.',
    })

  // Its skills: each folder under skills/ with a SKILL.md.
  const skillPaths = [...files.keys()].filter(
    (p) => p.startsWith(`${dir}skills/`) && p.split('/').pop()?.toLowerCase() === 'skill.md',
  )
  const skills: AgentFile['skills'] = []
  for (const path of skillPaths) {
    if (skills.length >= MAX_AGENT_FILE_SKILLS) {
      leftOut.push(`${skillPaths.length - MAX_AGENT_FILE_SKILLS} skills over ${MAX_AGENT_FILE_SKILLS}`)
      break
    }
    const name = path.slice(`${dir}skills/`.length).split('/')[0] ?? path
    try {
      const read = await readSkillFolder(files, path)
      skills.push(read.skill)
      leftOut.push(...read.leftOut.filter((l) => !/other files?/.test(l)).map((l) => `${read.skill.name}: ${l}`))
    } catch (err) {
      leftOut.push(`the skill “${name}” (${err instanceof Error ? err.message.replace(/\.$/, '') : 'unreadable'})`)
    }
  }
  const used = new Set([instructionsPath, `${dir}agent.json`])
  const inSkill = (p: string) => skillPaths.some((s) => p.startsWith(s.slice(0, s.lastIndexOf('/') + 1)))
  const others = [...files.keys()].filter((p) => p.startsWith(dir) && !used.has(p) && !inSkill(p))
  const code = others.filter((p) => /\.(m?[jt]sx?|py|sh)$/i.test(p))
  if (code.length)
    leftOut.push(
      `${code.length} code ${code.length === 1 ? 'file' : 'files'}, which never run here (${code
        .map((p) => p.slice(dir.length))
        .slice(0, 3)
        .join(', ')}${code.length > 3 ? '…' : ''})`,
    )
  if (others.length > code.length) leftOut.push(`${others.length - code.length} other files`)

  const steps = words.steps.map((l) => l.slice(0, 500)).filter((l) => l.length >= 2)
  if (steps.length > MAX_AGENT_STEPS) leftOut.push(`${steps.length - MAX_AGENT_STEPS} steps over ${MAX_AGENT_STEPS}`)
  let topics = words.topics
  if (topics.length < 3) {
    topics = (words.job || steps[0] || '').slice(0, 500)
    notes.push({ quote: '', why: 'It didn’t say when it steps in, so that was guessed. Check it.' })
  }
  const folderName = dir.replace(/\/$/, '').split('/').pop() ?? ''
  const name = (settings.name?.trim() || words.title || fromSlug(folderName) || 'Agent').slice(0, 40)
  const icon = (AGENT_ICONS as readonly string[]).includes(settings.icon ?? '') ? (settings.icon as AgentIcon) : 'bot'

  const parsed = agentFile.safeParse({
    name: name.length >= 2 ? name : 'Agent',
    icon,
    job: words.job.slice(0, 160),
    topics,
    steps: steps.slice(0, MAX_AGENT_STEPS),
    handOver: words.handOver.map((l) => l.slice(0, 500)).slice(0, MAX_HAND_OVERS),
    neverRules: words.neverRules
      .map((l) => l.slice(0, 200))
      .filter((l) => l.length >= 3)
      .slice(0, 20),
    toolGroups,
    tests: readTests(settings.tests ?? [], leftOut),
    skills,
  })
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0]
    throw new SkillFileError(
      field === 'topics'
        ? 'This agent doesn’t say what it does, so it can’t be added.'
        : 'This agent couldn’t be read. Choose another file.',
    )
  }
  return { agent: parsed.data, leftOut, notes }
}

/** All of an agent's words, for the flag check: its own and its skills'. */
export const agentFlags = (agent: AgentFile) =>
  flagWords(
    'agent',
    [
      agent.job,
      agent.topics,
      ...agent.steps,
      ...agent.neverRules,
      ...agent.handOver,
      ...agent.skills.flatMap((s) => [s.trigger, s.instructions, ...s.handOver, s.tone]),
    ].join('\n'),
    {
      job: agent.job,
      when: agent.topics,
      steps: agent.steps,
      never: agent.neverRules,
      handOver: agent.handOver,
      skills: agent.skills.map((s) => ({
        name: s.name,
        when: s.trigger,
        steps: s.instructions,
        handOver: s.handOver,
        tone: s.tone,
      })),
    },
  )

/** The name an agent gets in this shop: its own, or with a number when one is called that already. */
export async function freeAgentName(name: string) {
  const taken = new Set((await getAgents(getDb())).map((a) => a.name.trim().toLowerCase()))
  if (!taken.has(name.trim().toLowerCase())) return name
  for (let n = 2; n < 100; n++) {
    const next = `${name.slice(0, 40 - ` ${n}`.length)} ${n}`
    if (!taken.has(next.toLowerCase())) return next
  }
  return `${name.slice(0, 30)} ${Date.now().toString().slice(-6)}`
}

/**
 * Adds an agent from a file as the owner checked it: a draft customer agent (it takes no chats, and goes live only once
 * its tests pass, as a Library agent), with its skills attached to it alone and every test (within the shop's cap).
 */
export async function importAgent(fileName: string, agent: AgentFile) {
  const db = getDb()
  const row = await createAgent(db, {
    name: await freeAgentName(agent.name),
    icon: agent.icon,
    job: agent.job,
    topics: agent.topics,
    steps: agent.steps,
    handOver: agent.handOver,
    neverRules: agent.neverRules,
    kind: 'customer',
    toolGroups: agent.toolGroups,
    importedFrom: fileName.slice(0, 200),
  })
  await addTests(agent.tests, row.key)
  for (const skill of agent.skills) {
    const [added] = await db
      .insert(playbooks)
      .values({
        name: await freeSkillName(skill.name),
        trigger: skill.trigger,
        instructions: skill.instructions,
        handOver: skill.handOver,
        tone: skill.tone,
        agents: [row.key],
        enabled: true,
        importedFrom: fileName.slice(0, 200),
      })
      .returning({ id: playbooks.id })
    if (added) await addTests(skill.tests, row.key, added.id)
  }
  return row
}

/** Copies a customer agent to another of the owner's shops, as Download then Add from file: a draft there. */
export async function copyAgentTo(key: string, shopId: string, from: string) {
  const file = await agentDownload(key)
  if (!file) return null
  const { agent } = await readAgentFile(file.bytes)
  return inShop(shopId, () => importAgent(from, agent))
}
