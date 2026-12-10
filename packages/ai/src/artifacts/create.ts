import { artifacts, type Db, type playbooks, skillVersions } from '@harbor/db'
import { draftArtifact } from './draft.ts'

type Skill = typeof playbooks.$inferSelect

/** A skill's words as one text to draft from: its name, when, steps and extra lines. */
export const skillWords = (p: Skill) =>
  [
    `${p.name}. Use when: ${p.trigger}`,
    p.instructions,
    p.tone && `Tone: ${p.tone}`,
    ...p.handOver.map((l) => `Hand over when: ${l}`),
  ]
    .filter(Boolean)
    .join('\n')

/** "returns" stays "returns" unless the shop has one; then "returns_2". Keys are one per shop. */
async function freeKey(db: Db, base: string) {
  const taken = new Set((await db.select({ key: artifacts.key }).from(artifacts)).map((r) => r.key))
  let key = base
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`.slice(0, 32)
  return key
}

/**
 * A new artifact as a draft, drafted by the AI from a skill or a line of words (one call on the writing model). It
 * waits for the owner's approval on its page before customers get it. Used by the Artifacts page and the Assistant.
 */
export async function draftNewArtifact(db: Db, from: { skill: Skill } | { words: string }) {
  const skill = 'skill' in from ? from.skill : undefined
  const draft = await draftArtifact({ words: skill ? skillWords(skill) : 'words' in from ? from.words : '' })
  const key = await freeKey(db, draft.definition.artifact)
  const version = skill ? (await skillVersions(db, [skill.id])).get(skill.id)?.version : undefined
  const [row] = await db
    .insert(artifacts)
    .values({
      key,
      playbookId: skill?.id ?? null,
      skillVersion: version ?? null,
      draft: { ...draft.definition, artifact: key },
      draftNotes: { lines: draft.lines, answers: [], sources: draft.sources, question: draft.question },
    })
    .returning()
  if (!row) throw new Error('artifact insert failed')
  return row
}
