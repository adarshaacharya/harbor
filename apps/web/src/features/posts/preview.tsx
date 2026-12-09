import type { PostChannel } from '@harbor/shared'
import { Bookmark, Globe, Heart, MessageCircle, Send, Share2, ThumbsUp } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'

const initial = (name: string) => name.replace(/^@/, '').charAt(0).toUpperCase() || '·'

function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground',
        className,
      )}
    >
      {initial(name)}
    </span>
  )
}

/** Words as the app shows them: cut after a few lines with "more", hashtags in the link colour. */
function Words({ text, lines, className }: { text: string; lines: number; className?: string }) {
  const [open, setOpen] = useState(false)
  const long = text.split('\n').length > lines || text.length > lines * 60
  return (
    <p
      className={cn('whitespace-pre-wrap break-words', !open && long && 'line-clamp-[var(--lines)]', className)}
      style={{ '--lines': lines } as React.CSSProperties}
    >
      {text.split(/(#[\p{L}\p{N}_]+)/u).map((part, i) =>
        part.startsWith('#') ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string
          <span key={i} className="text-[#00376b] dark:text-[#e0f1ff]">
            {part}
          </span>
        ) : (
          part
        ),
      )}
      {!open && long && (
        <button type="button" onClick={() => setOpen(true)} className="ms-1 text-muted-foreground">
          more
        </button>
      )}
    </p>
  )
}

function InstagramPreview({ name, text, images }: { name: string; text: string; images: string[] }) {
  const [at, setAt] = useState(0)
  const shown = images[Math.min(at, images.length - 1)]
  const handle = name.replace(/^@/, '')
  return (
    <div className="overflow-hidden rounded-xl border bg-background text-[13px] text-foreground">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <Avatar name={handle} className="size-7 ring-2 ring-[#DD2A7B]/60 ring-offset-1 ring-offset-background" />
        <span className="font-semibold">{handle}</span>
      </div>
      <div className="relative aspect-[4/5] bg-muted">
        {shown ? (
          <img src={shown} alt="" className="size-full object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center text-xs text-muted-foreground">
            Instagram needs a photo
          </span>
        )}
        {images.length > 1 && (
          <>
            <span className="absolute end-2.5 top-2.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums">
              {Math.min(at, images.length - 1) + 1}/{images.length}
            </span>
            <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1">
              {images.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  aria-label={`Photo ${i + 1}`}
                  onClick={() => setAt(i)}
                  className={cn('size-1.5 rounded-full bg-white/60', i === at && 'bg-white')}
                />
              ))}
            </div>
          </>
        )}
      </div>
      <div className="flex items-center gap-3.5 px-3 pt-2.5 [&_svg]:size-[22px]">
        <Heart />
        <MessageCircle />
        <Send />
        <Bookmark className="ms-auto" />
      </div>
      <div className="px-3 pt-2 pb-3">
        {text ? (
          <Words text={text} lines={2} className="leading-snug" />
        ) : (
          <span className="text-muted-foreground">Your words show here</span>
        )}
      </div>
    </div>
  )
}

function FacebookPhotos({ images }: { images: string[] }) {
  if (!images.length) return null
  if (images.length === 1) return <img src={images[0]} alt="" className="max-h-[420px] w-full bg-muted object-cover" />
  const [first, ...rest] = images
  const side = rest.slice(0, 2)
  return (
    <div className="grid aspect-square grid-cols-2 gap-0.5 bg-background">
      <img
        src={first}
        alt=""
        className={cn('size-full object-cover', images.length === 2 ? 'row-span-1' : 'row-span-2')}
      />
      {side.map((src, i) => (
        <div key={src} className="relative">
          <img src={src} alt="" className="size-full object-cover" />
          {i === side.length - 1 && images.length > 3 && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-xl font-semibold text-white">
              +{images.length - 3}
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

function FacebookPreview({ name, text, images }: { name: string; text: string; images: string[] }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-background text-[13px] text-foreground">
      <div className="flex items-center gap-2.5 px-3 pt-3 pb-2">
        <Avatar name={name} className="size-9" />
        <div className="flex flex-col leading-tight">
          <span className="font-semibold">{name}</span>
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            Just now · <Globe className="size-3" />
          </span>
        </div>
      </div>
      {text ? (
        <Words text={text} lines={5} className="px-3 pb-2.5 leading-snug" />
      ) : (
        !images.length && <span className="block px-3 pb-2.5 text-muted-foreground">Your words show here</span>
      )}
      <FacebookPhotos images={images} />
      <div className="mx-3 flex justify-around border-t py-1.5 text-xs font-medium text-muted-foreground [&_svg]:size-4 [&>span]:flex [&>span]:items-center [&>span]:gap-1.5">
        <span>
          <ThumbsUp /> Like
        </span>
        <span>
          <MessageCircle /> Comment
        </span>
        <span>
          <Share2 /> Share
        </span>
      </div>
    </div>
  )
}

function TelegramPreview({ name, text, images }: { name: string; text: string; images: string[] }) {
  return (
    <div className="rounded-xl border bg-[#E6EBEE] p-3 text-[13px] text-foreground dark:bg-[#0E1621]">
      <div className="max-w-[92%] overflow-hidden rounded-xl bg-background shadow-xs">
        {images.length > 0 && (
          <div className={cn('grid gap-0.5', images.length > 1 && 'grid-cols-2')}>
            {images.slice(0, 4).map((src) => (
              <img key={src} src={src} alt="" className="max-h-[320px] w-full bg-muted object-cover" />
            ))}
          </div>
        )}
        <div className="px-3 pt-2 pb-1.5">
          <span className="font-semibold text-[#3A8BD4]">{name}</span>
          {text ? (
            <Words text={text} lines={8} className="leading-snug" />
          ) : (
            !images.length && <span className="block text-muted-foreground">Your words show here</span>
          )}
          <span className="block text-end text-[11px] text-muted-foreground">just now</span>
        </div>
      </div>
    </div>
  )
}

/** The post as it will look in each app, so the owner sees what goes out before it does. */
export function PostPreview({
  channel,
  name,
  text,
  images,
}: {
  channel: PostChannel
  name: string
  text: string
  images: string[]
}) {
  if (channel === 'instagram') return <InstagramPreview name={name} text={text} images={images} />
  if (channel === 'telegram') return <TelegramPreview name={name} text={text} images={images} />
  return <FacebookPreview name={name} text={text} images={images} />
}
