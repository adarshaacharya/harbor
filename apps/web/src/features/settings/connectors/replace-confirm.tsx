import type { CatalogSourceItem } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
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
import { catalogSourceQuery } from '@/lib/api'

const NAME: Record<CatalogSourceItem['kind'], string> = {
  google_sheets: 'your Google Sheet',
  sheet_link: 'your Google Sheet',
  woocommerce: 'WooCommerce',
  shopify: 'Shopify',
}

/**
 * A shop has one products source, so connecting another replaces it. When one is connected, `confirm(run)` asks
 * first; otherwise it runs straight away. Render `dialog` once.
 */
export function useReplaceConfirm(next: 'a sheet' | 'WooCommerce' | 'Shopify') {
  const { data } = useQuery(catalogSourceQuery)
  const current = data?.source
  const [pending, setPending] = useState<(() => void) | null>(null)
  const sameKind =
    current &&
    (next === 'a sheet'
      ? current.kind === 'google_sheets' || current.kind === 'sheet_link'
      : NAME[current.kind] === next)
  const confirm = (run: () => void) => (current && !sameKind ? setPending(() => run) : run())
  const name = current ? NAME[current.kind] : ''
  const dialog = (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Replace {name.replace(/^your /, '')} with {next === 'a sheet' ? 'this sheet' : next}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {name.charAt(0).toUpperCase() + name.slice(1)} stays saved, so you can switch back in one click. Its
            products are hidden until then; products and stock come from {next === 'a sheet' ? 'the sheet' : next}.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep {name.replace(/^your /, '')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              pending?.()
              setPending(null)
            }}
          >
            Replace
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  return { confirm, dialog }
}
