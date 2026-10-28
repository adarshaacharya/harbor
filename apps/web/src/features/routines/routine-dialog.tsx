import type { RoutineItem, RoutineTemplate } from '@omni/shared'
import { Sparkles } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { openAssistant } from '@/features/assistant/open'
import { RoutineForm } from './routine-form'

/** What the routine editor opens on: nothing (write your own), a template to adjust, or a routine to edit. */
export type RoutineDraft = { routine?: RoutineItem; template?: RoutineTemplate }

/** The routine editor in a dialog. */
export function RoutineDialog({ draft, onClose }: { draft: RoutineDraft | null; onClose: () => void }) {
  const routine = draft?.routine
  const template = draft?.template
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{routine ? 'Edit routine' : (template?.name ?? 'New routine')}</DialogTitle>
          <DialogDescription>
            {routine || template
              ? 'Change anything: when it runs, what it does, and when it tells you.'
              : 'A job the AI does on its own. Say in plain words what it should do, and when.'}
          </DialogDescription>
        </DialogHeader>
        {draft && !routine && !template && (
          <button
            type="button"
            onClick={() => {
              onClose()
              openAssistant('Every ')
            }}
            className="-mt-1 flex items-center gap-1.5 self-start text-xs font-medium text-ai hover:underline"
          >
            <Sparkles className="size-3.5" />
            Or just tell the assistant, e.g. “every Friday at 6pm, tell me what sold slowly”
          </button>
        )}
        {draft && (
          <RoutineForm
            key={routine?.id ?? template?.key ?? 'blank'}
            routine={routine}
            template={template}
            onDone={onClose}
            onCancel={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
