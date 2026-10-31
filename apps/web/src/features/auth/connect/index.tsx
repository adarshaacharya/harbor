import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import { ArrowLeftRight, Bot, Check, PencilLine, Search, Store } from 'lucide-react'
import { useState } from 'react'
import { Logo } from '@/assets/logo'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { shopsQuery } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { cn } from '@/lib/utils'

type PublicClient = { client_name?: string; client_uri?: string; logo_uri?: string }

const publicClient = async (clientId: string) => {
  const res = await fetch(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`, {
    credentials: 'include',
  })
  return res.ok ? ((await res.json()) as PublicClient) : {}
}

/** Approve an AI app (Claude, ChatGPT…) for one shop: which shop, and whether it may make changes. */
export function ConnectApp() {
  const { client_id: clientId = '', scope = '' } = useSearch({ from: '/(auth)/connect' })
  const requested = scope.split(' ').filter(Boolean)
  const canAskWrite = requested.includes('shop:write')
  const { data: client, isPending: clientPending } = useQuery({
    queryKey: ['oauth-client', clientId],
    queryFn: () => publicClient(clientId),
    enabled: Boolean(clientId),
  })
  const { data: session } = authClient.useSession()
  const { data: shops } = useQuery(shopsQuery)
  const [shopId, setShopId] = useState<string>()
  const [write, setWrite] = useState(true)
  const chosen = shopId ?? shops?.current ?? shops?.shops[0]?.id
  const appName = client?.client_name || (client?.client_uri ? new URL(client.client_uri).hostname : 'This AI app')

  const decide = useMutation({
    mutationFn: async (accept: boolean) => {
      if (accept) {
        if (!chosen) throw new Error('Pick a shop')
        // The server ties the approval (and every token) to the active shop.
        const { error } = await authClient.organization.setActive({ organizationId: chosen })
        if (error) throw new Error(error.message ?? 'Could not pick that shop')
      }
      const scopes = requested.filter((s) => write || s !== 'shop:write')
      const { error } = await authClient.$fetch('/oauth2/consent', {
        method: 'POST',
        body: { accept, scope: accept ? scopes.join(' ') : undefined },
      })
      if (error) throw new Error(error.message ?? 'Something went wrong. Try connecting again.')
      // The auth client follows the redirect back to the app.
    },
  })

  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-6 bg-sidebar p-4">
      <div className="flex w-full max-w-md flex-col gap-6 rounded-2xl border bg-background p-6 shadow-sm sm:p-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center overflow-hidden rounded-xl border bg-muted text-foreground">
              {client?.logo_uri ? (
                <img src={client.logo_uri} alt="" className="size-full object-cover" />
              ) : (
                <Bot className="size-5" />
              )}
            </span>
            <ArrowLeftRight className="size-4 text-faint-foreground" />
            <Logo className="size-11 rounded-xl [&_svg]:size-5" />
          </div>
          <div className="flex flex-col gap-1">
            {clientPending && clientId ? (
              <Skeleton className="mx-auto h-6 w-56" />
            ) : (
              <h1 className="text-lg font-semibold tracking-tight text-balance">
                {appName} wants to work with your shop
              </h1>
            )}
            <p className="text-[13px] text-muted-foreground">
              Signed in as <span className="font-medium text-foreground">{session?.user.email}</span>. It will act as
              you, with your role.
            </p>
          </div>
        </div>

        {shops && shops.shops.length > 1 && (
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium">Shop</span>
            <RadioGroup value={chosen} onValueChange={setShopId} className="gap-2">
              {shops.shops.map((s) => (
                <Label
                  key={s.id}
                  htmlFor={`shop-${s.id}`}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 font-normal transition-colors hover:bg-muted/50',
                    chosen === s.id && 'border-primary/50 bg-primary/5',
                  )}
                >
                  <RadioGroupItem id={`shop-${s.id}`} value={s.id} />
                  <Store className="size-4 text-muted-foreground" />
                  <span className="flex-1 text-[13px] font-medium">{s.name}</span>
                  <span className="text-xs text-muted-foreground capitalize">{s.role}</span>
                </Label>
              ))}
            </RadioGroup>
          </div>
        )}
        {shops && shops.shops.length === 1 && (
          <div className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
            <Store className="size-4 text-muted-foreground" />
            <span className="text-[13px] font-medium">{shops.shops[0]?.name}</span>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">It will be able to</span>
          <ul className="flex flex-col gap-2 text-[13px]">
            <li className="flex items-start gap-2.5">
              <Search className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>Look up sales, orders, customers, chats and stock, and ask your operations agent</span>
            </li>
            {canAskWrite && (
              <li className="flex items-start gap-2.5">
                <PencilLine className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="flex flex-1 flex-col gap-0.5">
                  <span className={cn(!write && 'text-muted-foreground line-through')}>
                    Change stock, prices and orders, switch the AI, message customers
                  </span>
                  <span className="text-xs text-muted-foreground">
                    It shows a preview and needs your yes in the chat before each change.
                  </span>
                </span>
                <Switch checked={write} onCheckedChange={setWrite} aria-label="Allow changes" />
              </li>
            )}
          </ul>
        </div>

        {decide.error && <p className="text-[13px] text-destructive">{decide.error.message}</p>}

        <div className="flex flex-col gap-2">
          <Button disabled={decide.isPending || !chosen} onClick={() => decide.mutate(true)}>
            <Check data-icon="inline-start" />
            Allow
          </Button>
          <Button variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate(false)}>
            Cancel
          </Button>
        </div>
      </div>
      <p className="max-w-md text-center text-xs text-muted-foreground">
        You can disconnect it any time in Settings → Claude & ChatGPT. Only connect apps you trust.
      </p>
    </div>
  )
}
