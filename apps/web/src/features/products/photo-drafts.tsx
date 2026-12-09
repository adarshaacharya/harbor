import type { PhotoProductDraft } from '@harbor/shared'
import { useQueryClient } from '@tanstack/react-query'
import { ImagePlus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { createProduct, draftProductsFromPhotos, productsQuery, uploadImage } from '@/lib/api'
import { shrinkImage } from '@/lib/shrink-image'

/** The most photos sorted in one go (the server's limit too). */
const MAX_PHOTOS = 30

/** A drafted product as the owner edits it: price and stock are theirs to fill in. */
type Row = PhotoProductDraft & { key: string; price: string; stock: string; sizesText: string }

type Stage = { kind: 'pick' } | { kind: 'busy'; text: string } | { kind: 'review' }

/**
 * Many products from phone photos: the owner picks photos (several of one product if they like), the shop's photo
 * model sorts them into products and writes names and descriptions, and the owner adds prices and stock before
 * saving. Nothing is saved until they do.
 */
export function PhotoDrafts({
  currency,
  onSaved,
  compact = false,
}: {
  currency: string
  onSaved: (count: number) => void
  /** A one-line button instead of the big drop area, once the shop already has products. */
  compact?: boolean
}) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [stage, setStage] = useState<Stage>({ kind: 'pick' })
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string>()
  const [tried, setTried] = useState(false)

  /** Drafts products from the photos; `keep` are drafts already on screen ("Add more photos"). */
  async function pick(files: File[], keep: Row[] = []) {
    if (files.length === 0) return
    setError(undefined)
    const chosen = files.slice(0, MAX_PHOTOS)
    try {
      const paths: string[] = []
      for (const [i, file] of chosen.entries()) {
        setStage({ kind: 'busy', text: `Uploading photo ${i + 1} of ${chosen.length}…` })
        paths.push((await uploadImage(await shrinkImage(file))).path)
      }
      setStage({ kind: 'busy', text: 'Reading your photos…' })
      const drafts = await draftProductsFromPhotos(paths)
      setRows([
        ...keep,
        ...drafts.map((d) => ({
          ...d,
          key: d.images[0] ?? d.name,
          price: '',
          stock: '',
          sizesText: d.sizes.join(', '),
        })),
      ])
      setStage({ kind: 'review' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the photos. Try again.')
      setStage({ kind: keep.length ? 'review' : 'pick' })
    }
  }

  const update = (key: string, change: Partial<Row>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)))
  const priced = (r: Row) => Number(r.price) > 0
  const missing = rows.filter((r) => !priced(r) || !r.name.trim()).length

  async function save() {
    setTried(true)
    if (missing > 0) return
    setStage({ kind: 'busy', text: `Saving ${rows.length} ${rows.length === 1 ? 'product' : 'products'}…` })
    try {
      for (const r of rows) {
        const sizes = r.sizesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        const stock = Math.max(0, Math.floor(Number(r.stock) || 0))
        await createProduct({
          name: r.name.trim(),
          description: r.description.trim() || undefined,
          category: r.category ?? undefined,
          currency,
          images: r.images.slice(0, 8),
          variants: (sizes.length ? sizes : ['Default']).map((label) => ({ label, price: Number(r.price), stock })),
        })
      }
      await queryClient.invalidateQueries({ queryKey: productsQuery.queryKey })
      onSaved(rows.length)
      setRows([])
      setTried(false)
      setStage({ kind: 'pick' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.')
      setStage({ kind: 'review' })
    }
  }

  if (stage.kind === 'busy') {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border px-4 py-6 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        {stage.text}
      </div>
    )
  }

  if (stage.kind === 'pick') {
    return (
      <div className="flex flex-col gap-3">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {compact ? (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex items-center gap-3 rounded-xl border px-3.5 py-3 text-start transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <ImagePlus className="size-4" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">Add more from photos</span>
              <span className="text-sm text-muted-foreground">Up to {MAX_PHOTOS} at once</span>
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-9 text-center transition-colors hover:border-primary/40 hover:bg-primary/[0.03] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ImagePlus className="size-5" />
            </span>
            <span className="mt-1 font-medium">Add from photos</span>
            <span className="max-w-xs text-sm text-pretty text-muted-foreground">
              Pick up to {MAX_PHOTOS} photos, a few of each product if you like. The AI writes the names; you add
              prices.
            </span>
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            void pick(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y rounded-xl border">
        {rows.map((r, i) => (
          <li key={r.key} className="flex gap-3 p-3">
            <div className="flex shrink-0 flex-col gap-1">
              <img src={r.images[0]} alt="" className="size-[4.5rem] rounded-lg bg-muted object-cover" />
              {r.images.length > 1 && (
                <span className="text-center text-xs text-muted-foreground">{r.images.length} photos</span>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex gap-2">
                <Input
                  value={r.name}
                  onChange={(e) => update(r.key, { name: e.target.value })}
                  aria-label="Name"
                  aria-invalid={tried && !r.name.trim()}
                  className="h-8"
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Leave this one out"
                  onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}
                >
                  <X />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1.2fr_1.4fr_1fr]">
                <div className="flex flex-col gap-1">
                  <label htmlFor={`draft-${i}-price`} className="text-xs text-muted-foreground">
                    Price
                  </label>
                  <InputGroup className="h-8" data-invalid={tried && !priced(r) ? true : undefined}>
                    <InputGroupAddon className="text-xs">{currency}</InputGroupAddon>
                    <InputGroupInput
                      id={`draft-${i}-price`}
                      inputMode="decimal"
                      value={r.price}
                      onChange={(e) => update(r.key, { price: e.target.value })}
                      aria-invalid={tried && !priced(r)}
                    />
                  </InputGroup>
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`draft-${i}-sizes`} className="text-xs text-muted-foreground">
                    Sizes (optional)
                  </label>
                  <Input
                    id={`draft-${i}-sizes`}
                    placeholder="M, L, XL"
                    value={r.sizesText}
                    onChange={(e) => update(r.key, { sizesText: e.target.value })}
                    className="h-8"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    {r.sizesText.trim() ? 'Stock per size' : 'Stock'}
                  </span>
                  <Input
                    inputMode="numeric"
                    value={r.stock}
                    onChange={(e) => update(r.key, { stock: e.target.value })}
                    className="h-8"
                  />
                </div>
              </div>
              {r.unsure.length > 0 && <p className="text-xs text-muted-foreground">Check: {r.unsure.join(', ')}</p>}
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={rows.length === 0}>
          Save {rows.length} {rows.length === 1 ? 'product' : 'products'}
        </Button>
        <Button variant="ghost" onClick={() => input.current?.click()}>
          Add more photos
        </Button>
        {tried && missing > 0 && (
          <span className="text-sm text-destructive">
            Add a price to {missing} {missing === 1 ? 'product' : 'products'}
          </span>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          void pick(files, rows)
        }}
      />
    </div>
  )
}
