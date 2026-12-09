import type { CatalogSourceItem } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, History, KeyRound, MoreHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { SecretValue } from '@/components/secret-value'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { catalogSourceQuery, productsQuery, removeCatalogSource, switchCatalogSource } from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'
import { useReplaceConfirm } from './replace-confirm'

/**
 * A source connected before and switched off when another took over: its keys are kept, so it's one click to use
 * again, or removed for good.
 */
export function SavedSource({
  source,
  name,
  details,
}: {
  source: CatalogSourceItem
  name: 'WooCommerce' | 'Shopify' | 'a sheet'
  /** The saved address and keys, opened from Details inside the card. */
  details?: React.ReactNode
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const replace = useReplaceConfirm(name)
  const [removing, setRemoving] = useState(false)
  const [open, setOpen] = useState(false)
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
    <SettingsBox className="divide-y">
      {replace.dialog}
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-muted text-muted-foreground">
          <History className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium text-foreground">{source.title ?? 'Saved connection'}</span>
          <span className="text-xs text-muted-foreground">Saved · not in use</span>
        </span>
        {canEdit && (
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={use.isPending}
              onClick={() => replace.confirm(() => use.mutate())}
            >
              {use.isPending && <Spinner data-icon="inline-start" />}
              Use again
            </Button>
            {details && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
              >
                Details
                <ChevronDown data-icon="inline-end" className={cn('transition-transform', open && 'rotate-180')} />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" className="size-7" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onClick={() => setRemoving(true)}>
                  <Trash2 />
                  Remove
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      {details && open && <div className="divide-y">{details}</div>}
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

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 px-4 py-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 break-all text-foreground">{children}</span>
    </div>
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
  const store = source.kind === 'woocommerce' || source.kind === 'shopify'
  const token = source.keyHint?.startsWith('shp')
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <SavedSource
        source={source}
        name={name}
        details={
          store && (
            <>
              <Detail label="Store">{source.spreadsheetId}</Detail>
              <Detail label={source.kind === 'shopify' ? (token ? 'Admin API token' : 'Client ID') : 'Consumer key'}>
                <SecretValue
                  secret={{ name: 'store.key', id: source.id }}
                  hint={source.keyHint?.slice(-4)}
                  label={source.kind === 'shopify' ? 'key' : 'consumer key'}
                />
              </Detail>
              {!token && (
                <Detail label={source.kind === 'shopify' ? 'Client secret' : 'Consumer secret'}>
                  <SecretValue
                    secret={{ name: 'store.secret', id: source.id }}
                    label={source.kind === 'shopify' ? 'client secret' : 'consumer secret'}
                  />
                </Detail>
              )}
            </>
          )
        }
      />
      {fresh ? (
        children
      ) : (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setFresh(true)}>
          <KeyRound data-icon="inline-start" />
          {name === 'a sheet' ? 'Use a different sheet' : 'Connect with different keys'}
        </Button>
      )}
    </div>
  )
}
