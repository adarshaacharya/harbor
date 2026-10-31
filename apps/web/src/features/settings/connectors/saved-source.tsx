import type { CatalogSourceItem } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { History, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { catalogSourceQuery, productsQuery, removeCatalogSource, switchCatalogSource } from '@/lib/api'
import { SettingsBox } from '../components/content-section'
import { useReplaceConfirm } from './replace-confirm'

/**
 * A source connected before and switched off when another took over: its keys are kept, so it's one click to use
 * again, or removed for good.
 */
export function SavedSource({
  source,
  name,
}: {
  source: CatalogSourceItem
  name: 'WooCommerce' | 'Shopify' | 'a sheet'
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const replace = useReplaceConfirm(name)
  const [removing, setRemoving] = useState(false)
  const label = name === 'a sheet' ? 'this sheet' : name
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: catalogSourceQuery.queryKey })
    void queryClient.invalidateQueries({ queryKey: productsQuery.queryKey })
  }
  const use = useMutation({
    mutationFn: () => switchCatalogSource(source.id),
    onSuccess: (next) => {
      queryClient.setQueryData(catalogSourceQuery.queryKey, next)
      done()
      toast.success(`Using ${label} again · syncing`)
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => removeCatalogSource(source.id),
    onSuccess: () => {
      done()
      toast.success('Removed')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <SettingsBox className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center">
      {replace.dialog}
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-muted text-muted-foreground">
        <History className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium text-foreground">Saved · not in use</span>
        <span className="truncate text-xs text-muted-foreground">
          {source.title ? `${source.title} · ` : ''}keys kept, products hidden
        </span>
      </span>
      {canEdit && (
        <div className="flex gap-2">
          <Button size="sm" disabled={use.isPending} onClick={() => replace.confirm(() => use.mutate())}>
            {use.isPending && <Spinner data-icon="inline-start" />}
            Use {label} again
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Remove" onClick={() => setRemoving(true)}>
            <Trash2 />
          </Button>
        </div>
      )}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its saved keys are deleted. Its hidden products stay here and can be edited. Nothing changes in the{' '}
              {name === 'a sheet' ? 'sheet' : 'store'}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={() => remove.mutate()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsBox>
  )
}

/** A store page with a saved connection: use it again, or connect with other keys instead. */
export function SavedOrNew({
  source,
  name,
  children,
}: {
  source: CatalogSourceItem
  name: 'WooCommerce' | 'Shopify' | 'a sheet'
  children: React.ReactNode
}) {
  const [fresh, setFresh] = useState(false)
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <SavedSource source={source} name={name} />
      {fresh ? (
        children
      ) : (
        <button
          type="button"
          onClick={() => setFresh(true)}
          className="w-fit text-xs text-muted-foreground hover:text-foreground"
        >
          {name === 'a sheet' ? 'Use a different sheet' : 'Connect with different keys'}
        </button>
      )}
    </div>
  )
}
