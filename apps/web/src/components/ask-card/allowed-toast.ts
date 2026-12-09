import type { AllowChoice } from '@harbor/shared'
import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { removeAllowRule } from '@/lib/api'

/** Says what a wider yes means, with Undo (the approved one stays approved; only the rule goes). */
export function toastAllowed(queryClient: QueryClient, done: string, choice: AllowChoice, ruleId: string) {
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['allow-rules'] })
  refresh()
  toast.success(done, {
    // Long enough to read and take back; it's also on AI permissions under "Allowed for now".
    duration: 10_000,
    description:
      choice.scope === 'chat'
        ? 'It won’t ask again in this chat for 2 hours.'
        : `It won’t ask for ${choice.days} days.`,
    action: {
      label: 'Undo',
      onClick: () =>
        void removeAllowRule(ruleId).then(
          () => {
            refresh()
            toast.success('It asks you again')
          },
          (err: Error) => toast.error(err.message),
        ),
    },
  })
}
