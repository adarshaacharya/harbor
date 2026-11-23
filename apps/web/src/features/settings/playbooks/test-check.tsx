import { brokenBy, type TestChatRunSummary, triesNote } from '@omni/shared'
import { CircleX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/**
 * A skill edit that broke tests, before it's saved: which ones and what the AI said with the new words. The owner
 * keeps editing or saves anyway (a test can be out of date on purpose). Closing saves nothing.
 */
export function BrokenTests({
  run,
  saving,
  onSave,
  onBack,
}: {
  run: TestChatRunSummary
  saving: boolean
  onSave: () => void
  onBack: () => void
}) {
  const broke = brokenBy(run)
  return (
    <div className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>
          {broke.length} {broke.length === 1 ? 'test' : 'tests'} broke
        </DialogTitle>
        <DialogDescription>
          {broke.length === 1 ? 'It passed' : 'They passed'} before this change. Not saved yet.
        </DialogDescription>
      </DialogHeader>
      <ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-xl border">
        {broke.map((r) => (
          <li key={r.testId} className="flex gap-2.5 px-3.5 py-2.5 text-sm">
            <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium text-foreground">
                “{r.name}”
                {triesNote(r) && <span className="ms-2 text-xs font-normal text-muted-foreground">{triesNote(r)}</span>}
              </span>
              <span className="line-clamp-3 text-muted-foreground">
                {r.reply || 'The reply checks stopped the answer, so a person would take over.'}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onBack} disabled={saving}>
          Keep editing
        </Button>
        <Button type="button" variant="outline" onClick={onSave} disabled={saving}>
          Save anyway
        </Button>
      </DialogFooter>
    </div>
  )
}
