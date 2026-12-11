import type { WorkspaceSettings } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, ExternalLink, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { deleteSalePage, salePagesQuery } from '@/lib/api'

// Shop pages are served by the API server, like the website chat.
const serverOrigin = () => (import.meta.env.DEV ? 'http://localhost:3000' : window.location.origin)

/**
 * Sale pages the Operations agent made (chosen products, a code, an end date). Made and changed through Ask; removed
 * here. Their visits and orders are in Reports›Links.
 */
export function SalePages({ settings, canEdit }: { settings: WorkspaceSettings; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const { data: pages = [] } = useQuery(salePagesQuery)
  const remove = useMutation({
    mutationFn: deleteSalePage,
    onSuccess: () => {
      toast.success('Sale page removed')
      void queryClient.invalidateQueries({ queryKey: salePagesQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
  const now = Date.now()

  return (
    <section aria-labelledby="sale-pages" className="flex flex-col gap-2 pt-4">
      <h3 id="sale-pages" className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        Sale pages
      </h3>
      {pages.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border text-[13px]">
          {pages.map((s) => {
            const url = `${serverOrigin()}/s/${settings.slug}/sale/${s.slug}`
            const ended = s.endsAt && new Date(s.endsAt).getTime() < now
            return (
              <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{s.title}</span>
                  {(ended || s.code) && (
                    <span className="text-xs text-muted-foreground">
                      {[ended && 'Ended', s.code && `Code ${s.code}`].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Copy link to ${s.title}`}
                  onClick={() => navigator.clipboard.writeText(url).then(() => toast.success('Link copied'))}
                >
                  <Copy />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Open ${s.title}`} asChild>
                  <a href={url} target="_blank" rel="noreferrer">
                    <ExternalLink />
                  </a>
                </Button>
                {canEdit && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${s.title}`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(s.id)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Ask for one: “make a weekend sale page with the new arrivals and code WEEKEND10”.
      </p>
    </section>
  )
}
