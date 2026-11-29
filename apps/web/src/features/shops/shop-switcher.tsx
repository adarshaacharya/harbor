import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronsUpDown, Plus, Settings2 } from 'lucide-react'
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
import { ShopMark } from './shop-mark'
import { useSwitchShop } from './use-switch-shop'

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', agent: 'Agent' } as const

/**
 * The current shop; opens the list of shops to switch between or start one. In the desktop rail it's just the
 * shop's tile (like Twenty's workspace switcher); in the wide sidebar, tile and name; on phones, its name in the top bar.
 */
export function ShopSwitcher({ variant = 'bar' }: { variant?: 'bar' | 'rail' | 'sidebar' }) {
  const { data } = useQuery(shopsQuery)
  const shopId = useShopId()
  const switchShop = useSwitchShop()
  const shops = data?.shops ?? []
  const current = shops.find((s) => s.id === shopId)

  return (
    <DropdownMenu modal={false}>
      {variant === 'rail' ? (
        <DropdownMenuTrigger
          title={current?.name}
          aria-label={`Shop: ${current?.name ?? ''}`}
          className="mb-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {current && <ShopMark name={current.name} logo={current.logo} className="size-8 rounded-lg text-sm" />}
        </DropdownMenuTrigger>
      ) : variant === 'sidebar' ? (
        <DropdownMenuTrigger className="flex h-9 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-start transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-sidebar-accent">
          {current && <ShopMark name={current.name} logo={current.logo} className="size-5.5 rounded-md" />}
          <span className="flex-1 truncate text-[13px] font-semibold text-foreground">{current?.name ?? ''}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-faint-foreground" />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger className="-ms-1.5 flex h-8 max-w-full min-w-0 items-center gap-2 rounded-lg px-1.5 text-start transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-accent">
          <span className="truncate font-semibold text-foreground">{current?.name ?? ''}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-faint-foreground" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align="start"
        side={variant === 'rail' ? 'right' : 'bottom'}
        sideOffset={variant === 'rail' ? 8 : 4}
        className="w-64"
      >
        {current && (
          <>
            <DropdownMenuLabel className="truncate font-semibold text-foreground">{current.name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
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
        <DropdownMenuItem asChild>
          <Link to="/new-shop">
            <Plus />
            Create a shop
          </Link>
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
  )
}
