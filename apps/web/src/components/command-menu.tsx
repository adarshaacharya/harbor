import { formatMoney } from '@harbor/shared'
import { useHotkey } from '@tanstack/react-hotkeys'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ArrowRight, BookOpen, Package, ShoppingBag, User } from 'lucide-react'
import React from 'react'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { useSearch } from '@/context/search-provider'
import { useAbility } from '@/hooks/use-ability'
import { contactsQuery, ordersTableQuery, productsTableQuery } from '@/lib/api'
import { appHotkeys } from '@/lib/hotkeys'
import { DOCS_URL } from '@/lib/links'
import { sidebarData } from './layout/data/sidebar-data'
import { ScrollArea } from './ui/scroll-area'

/** How many of each kind show while typing; the page itself has the rest. */
const FIRST = 4

/**
 * ⌘K: what's typed is looked up in orders, products and customers (the same searches their tables use), with the
 * first few of each on top and the pages below.
 */
export function CommandMenu() {
  const navigate = useNavigate()
  const { open, setOpen } = useSearch()
  const ability = useAbility()
  const [typed, setTyped] = React.useState('')
  const search = React.useDeferredValue(typed.trim())
  const on = open && search.length >= 2
  const table = { page: 1, perPage: FIRST, search }
  const orders = useQuery({ ...ordersTableQuery(table), enabled: on, refetchInterval: false })
  const products = useQuery({ ...productsTableQuery(table), enabled: on })
  const customers = useQuery({ ...contactsQuery({ table }), enabled: on })

  const go = (to: () => unknown) => {
    setOpen(false)
    setTyped('')
    to()
  }
  // cmdk filters by each item's value, so a result carries what was typed to stay listed.
  const match = (label: string) => `${search} ${label}`

  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Search orders, products, customers…" value={typed} onValueChange={setTyped} />
      <CommandList>
        <ScrollArea type="hover" className="h-72 pe-1">
          <CommandEmpty>{on ? 'Nothing found.' : 'No page by that name.'}</CommandEmpty>
          {on && !!orders.data?.rows.length && (
            <CommandGroup heading="Orders">
              {orders.data.rows.map((o) => (
                <CommandItem
                  key={o.id}
                  value={match(`order ${o.number} ${o.customerName ?? ''}`)}
                  onSelect={() => go(() => navigate({ to: '/orders', search: { status: 'all', order: o.number } }))}
                >
                  <ShoppingBag />
                  <span className="flex-1 truncate">
                    #{o.number}
                    {o.customerName ? ` · ${o.customerName}` : ''}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">{formatMoney(o.total, o.currency)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {on && !!products.data?.rows.length && (
            <CommandGroup heading="Products">
              {products.data.rows.map((p) => (
                <CommandItem
                  key={p.id}
                  value={match(`product ${p.name}`)}
                  onSelect={() => go(() => navigate({ to: '/products/$productId', params: { productId: p.id } }))}
                >
                  <Package />
                  <span className="truncate">{p.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {on && !!customers.data?.items.length && (
            <CommandGroup heading="Customers">
              {customers.data.items.map((c) => (
                <CommandItem
                  key={c.id}
                  value={match(`customer ${c.name ?? ''} ${c.phone ?? ''} ${c.email ?? ''}`)}
                  onSelect={() => go(() => navigate({ to: '/customers', search: { segment: 'all', customer: c.id } }))}
                >
                  <User />
                  <span className="flex-1 truncate">{c.name ?? c.phone ?? c.email ?? 'Customer'}</span>
                  {c.name && c.phone && <span className="text-xs text-muted-foreground">{c.phone}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {on && <CommandSeparator />}
          {sidebarData.navGroups.map((group) => (
            <CommandGroup key={group.title || 'main'} heading={group.title || 'Pages'}>
              {group.items.map((navItem, i) => {
                if ('can' in navItem && navItem.can && !ability.can(...navItem.can)) return null
                if (!navItem.url) return null
                return (
                  <CommandItem
                    key={`${navItem.url}-${i}`}
                    value={navItem.title}
                    onSelect={() => go(() => navigate({ to: navItem.url }))}
                  >
                    <div className="flex size-4 items-center justify-center">
                      <ArrowRight className="size-2 text-muted-foreground/80" />
                    </div>
                    {navItem.title}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          ))}
          <CommandGroup heading="Help">
            <CommandItem
              value="Help docs guide how to"
              onSelect={() => go(() => window.open(DOCS_URL, '_blank', 'noreferrer'))}
            >
              <BookOpen className="text-muted-foreground" />
              Help & docs
            </CommandItem>
          </CommandGroup>
        </ScrollArea>
      </CommandList>
      <CloseOnKey onClose={() => setOpen(false)} />
    </CommandDialog>
  )
}

/** ⌘K again closes the menu; it sits inside the dialog, where the opening shortcut is paused. */
function CloseOnKey({ onClose }: { onClose: () => void }) {
  useHotkey(appHotkeys['search.open'], onClose)
  return null
}
