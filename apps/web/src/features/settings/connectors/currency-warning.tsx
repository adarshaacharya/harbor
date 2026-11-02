import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAbility } from '@/hooks/use-ability'
import { catalogSourceQuery, updateWorkspace, workspaceQuery } from '@/lib/api'

/**
 * The store sells in another currency than the shop's, so a reply could mix them ("USD 2,400 + NPR 200"). One line
 * with the fix: use the store's currency for the shop, or change the store's.
 */
export function CurrencyWarning({ store }: { store: string }) {
  const queryClient = useQueryClient()
  const { data } = useQuery(catalogSourceQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const mismatch = data?.currencyMismatch
  const switchCurrency = useMutation({
    mutationFn: (currency: string) => updateWorkspace({ currency }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: catalogSourceQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: workspaceQuery.queryKey })
      toast.success('Shop currency changed')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!mismatch) return null
  return (
    <div className="flex flex-col gap-2.5 rounded-[10px] bg-warning/12 px-3.5 py-3 text-[13px] text-warning-foreground sm:flex-row sm:items-center">
      <TriangleAlert className="size-4 shrink-0 max-sm:hidden" />
      <span className="flex-1 text-pretty">
        Your store sells in {mismatch.catalogue}, but your shop is set to {mismatch.shop}. Customers could see both.
      </span>
      {canEdit && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0 bg-background"
          disabled={switchCurrency.isPending}
          onClick={() => switchCurrency.mutate(mismatch.catalogue)}
        >
          Use {mismatch.catalogue} for the shop
        </Button>
      )}
      <span className="shrink-0 text-xs text-muted-foreground">or change it in {store}</span>
    </div>
  )
}
