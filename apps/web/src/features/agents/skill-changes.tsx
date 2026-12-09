import type { ChangeRequest, Playbook } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { askSkillChange, decideSkillChange, playbooksQuery, skillChangesQuery } from '@/lib/api'

/** The words before and after, line by line: removed lines struck through, added ones marked. */
function Diff({ before, after }: { before: string; after: string }) {
  const was = before.split('\n')
  const now = after.split('\n')
  return (
    <div className="overflow-hidden rounded-md border font-mono text-[12px] leading-relaxed">
      {was
        .filter((l) => !now.includes(l))
        .map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed lines
          <div key={`d${i}`} className="bg-destructive/8 px-2.5 py-0.5 text-destructive line-through">
            {l || ' '}
          </div>
        ))}
      {now
        .filter((l) => !was.includes(l))
        .map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed lines
          <div key={`a${i}`} className="bg-success/10 px-2.5 py-0.5 text-success-foreground">
            {l || ' '}
          </div>
        ))}
    </div>
  )
}

/**
 * Changes teammates asked for on this skill (Manifest's governance: a builder's change waits for approval). An owner
 * or admin sees what would change and approves it (the skill's next version) or sends it back.
 */
export function SkillChangesWaiting({ skill }: { skill: Playbook }) {
  const queryClient = useQueryClient()
  const { data: waiting = [] } = useQuery(skillChangesQuery(skill.id))
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) => decideSkillChange(id, approve),
    onSuccess: (_, v) => {
      toast.success(v.approve ? 'Approved. It’s the skill’s new version.' : 'Sent back')
      void queryClient.invalidateQueries({ queryKey: ['playbooks'] })
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!waiting.length) return null
  return (
    <section aria-label="Changes waiting for you" className="flex flex-col gap-3">
      {waiting.map((w: ChangeRequest) => (
        <div key={w.id} className="flex flex-col gap-2.5 rounded-[10px] border border-warning/40 bg-warning/5 p-3.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">Change waiting for you</span>
            <span className="rounded bg-warning/12 px-1.5 py-px text-[11.5px] font-medium text-warning-foreground">
              Asked by {w.requestedBy ?? 'a teammate'}
            </span>
            <span className="ms-auto text-xs text-muted-foreground">
              {formatDistanceToNowStrict(new Date(w.createdAt), { addSuffix: true })}
            </span>
          </div>
          {w.before.trigger !== w.after.trigger && <Diff before={w.before.trigger} after={w.after.trigger} />}
          <Diff before={w.before.instructions} after={w.after.instructions} />
          <div className="flex gap-2">
            <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: w.id, approve: true })}>
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: w.id, approve: false })}
            >
              Send back
            </Button>
          </div>
        </div>
      ))}
    </section>
  )
}

/** For a teammate who can't change skills: suggest new words, which wait for an owner or admin. */
export function AskSkillChange({ skill }: { skill: Playbook }) {
  const queryClient = useQueryClient()
  const [trigger, setTrigger] = useState(skill.trigger)
  const [instructions, setInstructions] = useState(skill.instructions)
  const { data: waiting = [] } = useQuery(skillChangesQuery(skill.id))
  const changed = trigger.trim() !== skill.trigger || instructions.trim() !== skill.instructions
  const ask = useMutation({
    mutationFn: () => askSkillChange(skill.id, { trigger: trigger.trim(), instructions: instructions.trim() }),
    onSuccess: () => {
      toast.success('Sent to the owner')
      void queryClient.invalidateQueries({ queryKey: skillChangesQuery(skill.id).queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <section aria-label="Suggest a change" className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="font-medium text-foreground">When</span>
        <Textarea value={trigger} onChange={(e) => setTrigger(e.target.value)} className="min-h-14" />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium text-foreground">What to do</span>
        <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} className="min-h-40" />
      </label>
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          disabled={!changed || trigger.trim().length < 3 || instructions.trim().length < 3 || ask.isPending}
          onClick={() => ask.mutate()}
        >
          Ask the owner
        </Button>
        <span className="text-xs text-muted-foreground">
          {waiting.length ? `${waiting.length} waiting for the owner` : 'An owner or admin approves it first.'}
        </span>
      </div>
    </section>
  )
}
