import type { AllowRule } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { allowRulesQuery, removeAllowRule } from '@/lib/api'
import { SettingsBox } from '../components/content-section'

/** What each wider yes covers, in the owner's words: a permission's row title, or an owner change. */
const ACTION: Record<string, string> = {
  nudges: 'Follow-ups',
  orderChanges: 'Order changes',
  returns: 'Returns',
  customActions: 'Custom actions',
  'update-price': 'Price changes',
  'update-stock': 'Stock changes',
  'apply-changes': 'Bulk price and stock changes',
  'update-order': 'Order updates',
  'update-product-details': 'Product details',
  'create-product': 'New products',
  'update-shop-page': 'Shop page changes',
  'book-delivery': 'Booking deliveries',
  'return-received': 'Returns received',
  'message-customer': 'Messages to customers',
  'add-skill': 'New skills',
  'set-ai-replies': 'Turning AI replies on or off',
  'create-routine': 'New routines',
  'change-routine': 'Routine changes',
  'plan-changes': 'Plans of several changes',
  'undo-changes': 'Undoing changes',
  'schedule-post': 'Scheduling posts',
}

const what = (r: AllowRule) => ACTION[r.action] ?? r.action.replaceAll('-', ' ')
const where = (r: AllowRule) =>
  r.scope === 'chat' ? 'In one Ask chat' : r.scopeId === 'sales' ? 'Shop assistant' : `Agent: ${r.scopeId}`

/**
 * The wider yeses the owner gave from cards ("Always allow" until a date, or for one chat), so nothing goes ahead on
 * its own without being listed here. Money never appears: it always asks.
 */
export function AllowRules({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient()
  const { data = [] } = useQuery(allowRulesQuery)
  const remove = useMutation({
    mutationFn: removeAllowRule,
    onSuccess: () => {
      toast.success('It asks you again')
      void queryClient.invalidateQueries({ queryKey: allowRulesQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  if (data.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-foreground">Allowed for now</h3>
      <SettingsBox className="divide-y">
        {data.map((r) => (
          <div key={r.id} className="flex items-center gap-4 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium text-foreground">{what(r)}</span>
              <span className="text-xs text-muted-foreground">
                {where(r)} · until {format(new Date(r.until), 'd MMM, HH:mm')}
              </span>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={!canEdit || remove.isPending}
              onClick={() => remove.mutate(r.id)}
            >
              Ask again
            </Button>
          </div>
        ))}
      </SettingsBox>
    </div>
  )
}
