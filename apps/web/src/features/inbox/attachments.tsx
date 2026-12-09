import { type Attachment, attachmentLabel } from '@harbor/shared'
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, ImageOff, Reply } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

const isVisual = (a: Attachment) => (a.type === 'image' || a.type === 'sticker') && a.url && !a.card && !a.post

/** Photos, voice notes, videos and files on a message, above its text. */
export function MessageAttachments({ attachments, align }: { attachments: Attachment[]; align: 'start' | 'end' }) {
  const [open, setOpen] = useState<number | null>(null)
  const images = attachments.filter(isVisual)
  const cards = attachments.filter((a) => a.card && a.url)
  const shared = attachments.filter((a) => a.post)
  const reactions = attachments.filter((a) => a.reaction)
  const others = attachments.filter((a) => !isVisual(a) && !(a.card && a.url) && !a.post && !a.reaction)
  if (attachments.length === 0) return null

  return (
    <div
      className={cn('flex max-w-[85%] flex-col gap-1 sm:max-w-[75%]', align === 'end' ? 'items-end' : 'items-start')}
    >
      {images.length > 0 && (
        <div
          className={cn('grid gap-1 overflow-hidden rounded-2xl', images.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}
        >
          {images.map((a, i) => (
            <button
              key={a.url}
              type="button"
              onClick={() => setOpen(i)}
              aria-label={`Open photo ${i + 1} of ${images.length}`}
              className={cn(
                'block overflow-hidden bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring',
                a.type === 'sticker' && 'bg-transparent',
                // With three photos the first spans the row, like WhatsApp albums.
                images.length === 3 && i === 0 && 'col-span-2',
              )}
            >
              <img
                src={a.url}
                alt=""
                loading="lazy"
                className={cn(
                  'object-cover transition-opacity hover:opacity-90',
                  images.length === 1 ? 'max-h-80 w-auto max-w-full sm:max-w-72' : 'aspect-square w-full sm:w-36',
                  images.length === 3 && i === 0 && 'aspect-[2/1] sm:w-full',
                  a.type === 'sticker' && 'size-32 object-contain',
                )}
              />
            </button>
          ))}
        </div>
      )}
      {cards.length > 0 && <ProductCards cards={cards} />}
      {shared.map((a, i) => (
        <SharedPostCard key={a.url ?? a.post?.link ?? i} attachment={a} />
      ))}
      {reactions.map((a) => (
        <ReactionLine key={a.reaction?.to} attachment={a} />
      ))}
      {others.map((a, i) => (
        <OtherFile key={a.url ?? a.mediaId ?? i} attachment={a} />
      ))}
      {open !== null && <PhotoViewer images={images.map((a) => a.url ?? '')} index={open} onIndex={setOpen} />}
    </div>
  )
}

/** Product cards the AI sent: photo, name, price, what's in stock, why it picked it, and the button the customer saw. */
function ProductCards({ cards }: { cards: Attachment[] }) {
  return (
    <div className="flex max-w-full gap-2 overflow-x-auto pb-1">
      {cards.map(({ url, card }) =>
        card ? (
          <div key={url} className="flex w-44 shrink-0 flex-col overflow-hidden rounded-2xl border bg-card">
            <img src={url} alt="" loading="lazy" className="aspect-square w-full bg-muted object-cover" />
            <div className="flex flex-col gap-0.5 px-3 pt-2 pb-1">
              <span className="line-clamp-2 text-sm font-medium">{card.title}</span>
              <span className="text-xs text-muted-foreground">
                {[card.price, card.stock].filter(Boolean).join(' · ')}
              </span>
              {card.why && (
                <span className="mt-1 rounded-md bg-muted px-1.5 py-1 text-xs text-foreground">{card.why}</span>
              )}
            </div>
            {card.link ? (
              <a
                href={card.link}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1 border-t py-2 text-sm font-medium text-primary hover:bg-muted"
              >
                <ExternalLink className="size-3.5" />
                {card.button}
              </a>
            ) : (
              <span className="flex items-center justify-center gap-1 border-t py-2 text-sm font-medium text-primary">
                <Reply className="size-3.5" />
                {card.button}
              </span>
            )}
          </div>
        ) : null,
      )}
    </div>
  )
}

/** A post or reel the customer shared or linked to: its picture, caption, and what the shop posted it for. */
function SharedPostCard({ attachment: a }: { attachment: Attachment }) {
  const post = a.post ?? {}
  const video = a.url && (a.type === 'reel' || a.mimeType?.startsWith('video/'))
  const products = post.products?.map((p) => p.name).join(', ')
  return (
    <div className="flex w-60 flex-col overflow-hidden rounded-2xl border bg-card">
      {a.url &&
        (video ? (
          // biome-ignore lint/a11y/useMediaCaption: a customer's shared reel comes without captions
          <video controls preload="metadata" src={a.url} className="max-h-80 w-full bg-black" />
        ) : (
          <img src={a.url} alt="" loading="lazy" className="max-h-72 w-full bg-muted object-cover" />
        ))}
      <div className="flex flex-col gap-1 px-3 py-2">
        <span className="text-xs text-muted-foreground">
          {post.ours
            ? `Your ${a.type === 'reel' ? 'reel' : 'post'}`
            : a.type === 'reel'
              ? 'Shared reel'
              : 'Shared post'}
          {products ? ` · ${products}` : ''}
        </span>
        {post.caption && <span className="line-clamp-3 text-sm">{post.caption}</span>}
        {post.link && (
          <a
            href={post.link}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <ExternalLink className="size-3" />
            Open
          </a>
        )}
      </div>
    </div>
  )
}

/** A customer's reaction: the emoji, and the message it is on. */
function ReactionLine({ attachment: a }: { attachment: Attachment }) {
  const removed = a.reaction?.removed
  return (
    <span className="flex max-w-full items-center gap-2 text-xs text-muted-foreground">
      <span className={cn('text-2xl leading-none', removed && 'opacity-40')}>{a.emoji}</span>
      {a.reaction?.text && <span className="min-w-0 truncate">on “{a.reaction.text}”</span>}
      {removed && <span className="shrink-0">· Taken back</span>}
    </span>
  )
}

function OtherFile({ attachment: a }: { attachment: Attachment }) {
  const label = attachmentLabel(a.type)
  if (!a.url && a.emoji) return <span className="text-5xl leading-none">{a.emoji}</span>
  if (!a.url) {
    return (
      <span className="flex items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground">
        <ImageOff className="size-3.5" />
        {label} could not be downloaded. It is still on the customer's phone.
      </span>
    )
  }
  if (a.type === 'audio') {
    return (
      <span className="flex max-w-72 flex-col gap-1">
        {/* biome-ignore lint/a11y/useMediaCaption: the transcript below, when there is one, is the caption */}
        <audio controls preload="none" src={a.url} aria-label={label} className="h-10 w-64 max-w-full" />
        {a.transcript && <span className="px-1 text-xs text-muted-foreground italic">“{a.transcript}”</span>}
      </span>
    )
  }
  if (a.type === 'video') {
    return (
      <span className="flex max-w-72 flex-col gap-1">
        {/* biome-ignore lint/a11y/useMediaCaption: customers' videos come without captions; what the AI saw is below */}
        <video
          controls
          preload="metadata"
          src={a.url}
          aria-label={label}
          className="max-h-80 max-w-72 rounded-2xl bg-black"
        />
        {a.video && <span className="px-1 text-xs text-muted-foreground italic">AI saw: {a.video.seen}</span>}
      </span>
    )
  }
  const ext = a.url.split('.').pop()?.toUpperCase()
  const file = (
    <a
      href={a.url}
      target="_blank"
      rel="noopener noreferrer"
      download={a.name}
      className="flex max-w-72 items-center gap-2.5 rounded-xl border bg-background px-3 py-2 text-sm transition-colors hover:bg-accent"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <FileText className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{a.name ?? label}</span>
        <span className="text-xs text-muted-foreground">{ext === 'BIN' ? 'File' : ext}</span>
      </span>
      <Download className="ms-auto size-3.5 shrink-0 text-muted-foreground" />
    </a>
  )
  // What the AI read in a PDF, so the team knows without opening it.
  if (!a.document) return file
  return (
    <span className="flex max-w-72 flex-col gap-1">
      {file}
      <span className="px-1 text-xs text-muted-foreground">{a.document.caption}</span>
    </span>
  )
}

function PhotoViewer({
  images,
  index,
  onIndex,
}: {
  images: string[]
  index: number
  onIndex: (i: number | null) => void
}) {
  const step = (by: number) => onIndex((index + by + images.length) % images.length)
  const many = images.length > 1
  return (
    <Dialog open onOpenChange={(o) => !o && onIndex(null)}>
      <DialogContent
        className="max-w-[min(92vw,1100px)] gap-0 border-0 bg-transparent p-0 shadow-none sm:max-w-[min(92vw,1100px)]"
        onKeyDown={(e) => {
          if (!many) return
          if (e.key === 'ArrowRight') step(1)
          if (e.key === 'ArrowLeft') step(-1)
        }}
      >
        <DialogTitle className="sr-only">
          Photo {index + 1} of {images.length}
        </DialogTitle>
        <DialogDescription className="sr-only">Use the arrow keys to see the other photos.</DialogDescription>
        <img src={images[index]} alt="" className="mx-auto max-h-[85vh] max-w-full rounded-lg object-contain" />
        {many && (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              onClick={() => step(-1)}
              className="absolute start-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-background/90 shadow-md"
            >
              <ChevronLeft className="size-4 rtl:rotate-180" />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              onClick={() => step(1)}
              className="absolute end-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-background/90 shadow-md"
            >
              <ChevronRight className="size-4 rtl:rotate-180" />
            </button>
            <span className="absolute inset-x-0 -bottom-8 text-center text-xs text-white/80 tabular-nums">
              {index + 1} / {images.length}
            </span>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
