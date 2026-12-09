import type { ShopSiteRead } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { knowledgeQuery, readShopSite } from '@/lib/api'
import { optional } from './shop'

const STORE = { shopify: 'Shopify', woocommerce: 'WooCommerce' } as const

/**
 * "Your website" at setup (Manifest's "try it on your store"): paste the link, and the shop's useful pages (delivery,
 * returns, payment, about, contact) become the AI's knowledge. A Shopify or WooCommerce store is pointed to
 * Connectors, so its products sync from the site. The name it finds fills an empty shop name.
 */
export function SiteReader({ onName }: { onName: (name: string) => void }) {
  const queryClient = useQueryClient()
  const [url, setUrl] = useState('')
  const read = useMutation({
    mutationFn: () => readShopSite(url.trim()),
    onSuccess: (r: ShopSiteRead) => {
      if (r.name) onName(r.name)
      void queryClient.invalidateQueries({ queryKey: knowledgeQuery.queryKey })
    },
  })
  const r = read.data
  return (
    <Field>
      <FieldLabel htmlFor="shop-site">{optional('Your website')}</FieldLabel>
      <div className="flex gap-2">
        <Input
          id="shop-site"
          value={url}
          inputMode="url"
          placeholder="yourshop.com"
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (url.trim().length >= 4) read.mutate()
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={url.trim().length < 4 || read.isPending}
          onClick={() => read.mutate()}
        >
          {read.isPending && <Spinner data-icon="inline-start" />}
          {read.isPending ? 'Reading…' : 'Read it'}
        </Button>
      </div>
      {read.error && <p className="text-[13px] text-destructive">{read.error.message}</p>}
      {r ? (
        <ul aria-label="What it found" className="flex flex-col gap-1 text-[13px]">
          <li className="flex items-center gap-2">
            <Check className="size-3.5 text-success-foreground" />
            {r.read} pages read{r.kept.length ? `, ${r.kept.length} kept for the AI` : ''}
          </li>
          {r.kept.map((k) => (
            <li key={k.url} className="ps-5 text-muted-foreground">
              {k.title}
            </li>
          ))}
          {r.platform && (
            <li className="flex items-center gap-2">
              <Check className="size-3.5 text-success-foreground" />A {STORE[r.platform]} store: connect it in
              Connectors after setup, so products come from it
            </li>
          )}
        </ul>
      ) : (
        <FieldDescription>Its delivery, returns and payment pages become what the AI knows.</FieldDescription>
      )}
    </Field>
  )
}
