import type { WorkspaceSettings } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Copy, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { updateWorkspace, workspaceQuery } from '@/lib/api'

// Shop pages are served by the API server, like the website chat.
const serverOrigin = () => (import.meta.env.DEV ? 'http://localhost:3000' : window.location.origin)

const copy = (text: string, label: string) =>
  navigator.clipboard.writeText(text).then(() => toast.success(`${label} copied`))

/**
 * The public shop page: one switch, its link for an Instagram or Facebook bio, and the feeds for Google and
 * ChatGPT. What's on it (intro, featured, hidden) the owner asks the Operations agent for.
 */
export function ShopPageCard({ settings, canEdit }: { settings: WorkspaceSettings; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const page = settings.shopPage
  const link = settings.slug ? `${serverOrigin()}/s/${settings.slug}` : null
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateWorkspace({ shopPage: { ...page, enabled } }),
    onSuccess: (next) => {
      queryClient.setQueryData(workspaceQuery.queryKey, next)
      toast.success(next.shopPage.enabled ? 'Shop page is on' : 'Shop page is off')
    },
    onError: (err) => toast.error(err.message),
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : page.enabled

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="shop-page" className="text-sm">
            Shop page
          </Label>
          <span className="text-xs text-muted-foreground">
            Your products on one page; every button opens a chat. For shops without a website.
          </span>
        </div>
        <Switch
          id="shop-page"
          checked={enabled}
          disabled={!canEdit || toggle.isPending || !link}
          onCheckedChange={(on) => toggle.mutate(on)}
        />
      </div>
      {enabled && link && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2.5 py-1.5 text-xs">{link}</code>
            <Button size="sm" variant="outline" onClick={() => copy(link, 'Link')}>
              <Copy data-icon="inline-start" />
              Copy
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={link} target="_blank" rel="noreferrer">
                <ExternalLink data-icon="inline-start" />
                Open
              </a>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            To change what’s on it, ask in Ask: “put the new kurtas first”, “hide sale items”. For Google free listings,
            add{' '}
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => copy(`${link}/feed/google.tsv`, 'Google feed link')}
            >
              this feed link
            </button>{' '}
            in Merchant Center.
          </p>
        </>
      )}
    </section>
  )
}
