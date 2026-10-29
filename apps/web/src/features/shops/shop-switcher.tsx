import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronsUpDown, Plus, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { shopsQuery } from '@/lib/api'
import { useShopId } from '@/lib/shop'
import { cn } from '@/lib/utils'
import { CreateShopForm } from './create-shop-form'
import { useSwitchShop } from './use-switch-shop'

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', agent: 'Agent' } as const

/** A square with the shop's first letter, so shops are told apart at a glance. */
function ShopMark({ name, logo, className }: { name: string; logo?: string | null; className?: string }) {
  if (logo) return <img src={logo} alt="" className={cn('size-5 shrink-0 rounded-[5px] object-cover', className)} />
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-primary/12 text-[11px] font-semibold text-primary uppercase',
        className,
      )}
    >
      {name.trim().charAt(0) || '·'}
    </span>
  )
}

/** The current shop's name at the top of every page; opens the list of shops to switch between or start one. */
export function ShopSwitcher() {
  const { data } = useQuery(shopsQuery)
  const shopId = useShopId()
  const switchShop = useSwitchShop()
  const [creating, setCreating] = useState(false)
  const shops = data?.shops ?? []
  const current = shops.find((s) => s.id === shopId)

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger className="-ms-1.5 flex h-8 min-w-0 items-center gap-2 rounded-lg px-1.5 text-start transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-accent">
          {current && <ShopMark name={current.name} logo={current.logo} className="max-md:hidden" />}
          <span className="truncate font-semibold text-foreground md:font-medium">{current?.name ?? ''}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-faint-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Your shops</DropdownMenuLabel>
          <DropdownMenuGroup>
            {shops.map((shop) => (
              <DropdownMenuItem
                key={shop.id}
                onClick={() => shop.id !== shopId && void switchShop(shop.id)}
                className="gap-2.5"
              >
                <ShopMark name={shop.name} logo={shop.logo} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{shop.name}</span>
                  <span className="text-xs text-muted-foreground">{ROLE_LABEL[shop.role]}</span>
                </span>
                {shop.id === shopId && <Check className="text-primary" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setCreating(true)}>
            <Plus />
            Create a shop
          </DropdownMenuItem>
          {current && current.role !== 'agent' && (
            <DropdownMenuItem asChild>
              <Link to="/settings/shop">
                <Settings2 />
                Shop settings
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create a shop</DialogTitle>
            <DialogDescription>
              A separate shop with its own channels, customers, products, orders, AI and team. You will be its owner.
            </DialogDescription>
          </DialogHeader>
          <CreateShopForm
            onCancel={() => setCreating(false)}
            onCreated={(id) => {
              setCreating(false)
              void switchShop(id)
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
