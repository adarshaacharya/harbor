import type { SkillTestCheck } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, CircleX } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { playbooksQuery, restorePlaybook, runSkillTests, testChatsQuery } from '@/lib/api'

/** A skill whose words just changed, for the owner to check against the shop's test chats. */
export type SkillToCheck = { id: string; name: string; tests: number }

/**
 * After a skill edit: asks whether to run the shop's test chats with it (they use the shop's AI, so never on their
 * own), then shows what broke, with Undo to put the words back.
 */
export function SkillTestDialog({ skill, onClose }: { skill: SkillToCheck | null; onClose: () => void }) {
  return (
    <Dialog open={skill !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {skill && <Check key={skill.id} skill={skill} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function Check({ skill, onClose }: { skill: SkillToCheck; onClose: () => void }) {
  const queryClient = useQueryClient()
  const run = useMutation({
    mutationFn: () => runSkillTests(skill.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: testChatsQuery.queryKey }),
  })
  const undo = useMutation({
    mutationFn: (versionId: string) => restorePlaybook(skill.id, versionId),
    onSuccess: () => {
      toast.success(`${skill.name} is back to how it was`)
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })

  if (run.data) return <Result skill={skill} result={run.data} undo={undo} onClose={onClose} />
  return (
    <>
      <DialogHeader>
        <DialogTitle>Check this change?</DialogTitle>
        <DialogDescription>
          Runs your {skill.tests} test {skill.tests === 1 ? 'chat' : 'chats'} with the new {skill.name}. Uses a little
          AI.
        </DialogDescription>
      </DialogHeader>
      {run.isPending && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Running tests…
        </p>
      )}
      {run.error && <p className="text-sm text-destructive">{run.error.message}</p>}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={run.isPending}>
          Not now
        </Button>
        <Button onClick={() => run.mutate()} disabled={run.isPending}>
          Run tests
        </Button>
      </DialogFooter>
    </>
  )
}

function Result({
  skill,
  result,
  undo,
  onClose,
}: {
  skill: SkillToCheck
  result: SkillTestCheck
  undo: { mutate: (versionId: string) => void; isPending: boolean }
  onClose: () => void
}) {
  // Broke: passed last time, fails now. A test that never passed isn't this edit's doing.
  const broke = result.results.filter((r) => !r.passed && r.was === true)
  const failing = result.results.filter((r) => !r.passed && r.was !== true)
  const fixed = result.results.filter((r) => r.passed && r.was === false)
  const { undoVersionId } = result
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {broke.length
            ? `${broke.length} ${broke.length === 1 ? 'test' : 'tests'} broke`
            : `${result.passed} of ${result.total} passed`}
        </DialogTitle>
        <DialogDescription>
          {broke.length
            ? `These passed before your edit to ${skill.name}.`
            : fixed.length
              ? `${fixed.length} now ${fixed.length === 1 ? 'passes' : 'pass'} that failed before.`
              : 'Nothing got worse.'}
        </DialogDescription>
      </DialogHeader>
      {[...broke, ...failing].length > 0 && (
        <ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-xl border">
          {[...broke, ...failing].map((r) => (
            <li key={r.testId} className="flex gap-2.5 px-3.5 py-2.5 text-sm">
              <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-foreground">{r.name}</span>
                <span className="line-clamp-2 text-muted-foreground">{r.reply || 'No reply'}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {!broke.length && !failing.length && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CircleCheck className="size-4 text-emerald-600" aria-hidden /> All tests pass.
        </p>
      )}
      <DialogFooter>
        {broke.length > 0 && undoVersionId && (
          <Button variant="outline" disabled={undo.isPending} onClick={() => undo.mutate(undoVersionId)}>
            Undo edit
          </Button>
        )}
        <Button onClick={onClose}>{broke.length ? 'Keep edit' : 'Done'}</Button>
      </DialogFooter>
    </>
  )
}
