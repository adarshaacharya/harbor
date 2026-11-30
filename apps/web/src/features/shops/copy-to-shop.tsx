import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { copyToShop, shopsQuery } from '@/lib/api'
import { useShopId } from '@/lib/shop'
import { useSwitchShop } from './use-switch-shop'

/**
 * "Copy to…" a skill or customer agent into another shop the person owns or runs, without a file: off (a skill) or a
 * draft (an agent) there until its tests pass. Nothing shows for someone with one shop.
 */
export function CopyToShop({ kind, id }: { kind: 'skill' | 'agent'; id: string }) {
  const current = useShopId()
  const { data } = useQuery(shopsQuery)
  const switchShop = useSwitchShop()
  const navigate = useNavigate()
  const others = (data?.shops ?? []).filter((s) => s.id !== current && (s.role === 'owner' || s.role === 'admin'))
  const copy = useMutation({
    mutationFn: (shopId: string) => copyToShop(kind, id, shopId),
    onSuccess: (copied, shopId) =>
      toast.success(`Copied to ${copied.shop}`, {
        description: kind === 'skill' ? 'Off there until its tests pass.' : 'A draft there until its tests pass.',
        action: {
          label: 'Open',
          onClick: () =>
            void switchShop(shopId, {
              open: () =>
                kind === 'skill'
                  ? navigate({ to: '/agents/skills/$skillId', params: { skillId: copied.id } })
                  : navigate({ to: '/agents/$agentId', params: { agentId: copied.id } }),
            }),
        },
      }),
    onError: (err) => toast.error(err.message),
  })
  if (!others.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" disabled={copy.isPending} className="max-md:hidden">
          {copy.isPending ? <Spinner /> : <Copy data-icon="inline-start" />}
          Copy to…
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {others.map((s) => (
          <DropdownMenuItem key={s.id} onSelect={() => copy.mutate(s.id)}>
            {s.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
