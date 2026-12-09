import {
  captionFor,
  captionLimit,
  hashtagCount,
  MAX_POST_PHOTOS,
  POST_RULES,
  type Post,
  type PostAccount,
  type PostBody,
  type PostChannel,
  type PostPhotoNote,
  type PostRewriteMode,
  postProblems,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addDays, format, isToday, isTomorrow, setHours, setMinutes, startOfDay } from 'date-fns'
import {
  Bot,
  CalendarClock,
  ExternalLink,
  Film,
  Heart,
  ImagePlus,
  Images,
  Loader2,
  MessageCircle,
  Package,
  PenLine,
  RotateCcw,
  TriangleAlert,
  X,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { FacebookIcon, InstagramIcon, PinterestIcon, TelegramIcon, ThreadsIcon, XIcon } from '@/assets/brand-icons'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  deletePost,
  type PostVersion,
  postsQuery,
  productsQuery,
  retryPost,
  rewritePost,
  savePost,
  uploadFile,
  uploadImage,
  writePost,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Giveaway } from './giveaway'
import { postPhoto } from './photo'
import { PostPreview } from './preview'

export const CHANNEL_ICON = {
  facebook: FacebookIcon,
  instagram: InstagramIcon,
  telegram: TelegramIcon,
  threads: ThreadsIcon,
  x: XIcon,
  pinterest: PinterestIcon,
} as const
export const CHANNEL_TINT = {
  facebook: 'text-[#0866FF]',
  instagram: 'text-[#DD2A7B]',
  telegram: 'text-[#26A5E4]',
  threads: 'text-foreground',
  x: 'text-foreground',
  pinterest: 'text-[#E60023]',
} as const

/** "Today 6:00 pm", "Tomorrow 11:00 am", "Thu 7 Nov, 6:00 pm". */
export function whenLabel(date: Date) {
  const time = format(date, 'h:mm a').toLowerCase()
  if (isToday(date)) return `Today ${time}`
  if (isTomorrow(date)) return `Tomorrow ${time}`
  return `${format(date, 'EEE d MMM')}, ${time}`
}

type Draft = {
  accountIds: string[]
  images: string[]
  /** What each photo shows and its alt text, from the AI or the owner. */
  photoNotes: Record<string, PostPhotoNote>
  products: { id: string; name: string }[]
  caption: string
  captions: Partial<Record<PostChannel, string>>
  firstComment: string
  /** One MP4 in place of photos. */
  video: string | null
  /** null: as soon as it's saved (or approved). */
  at: Date | null
}

const startOf = (post: Post | undefined, accounts: PostAccount[], day?: Date): Draft => ({
  accountIds: post?.accountIds ?? accounts.filter((a) => !a.problem).map((a) => a.accountId),
  images: post?.images ?? [],
  photoNotes: post?.photoNotes ?? {},
  products: post?.products ?? [],
  caption: post?.caption ?? '',
  captions: post?.captions ?? {},
  firstComment: post?.firstComment ?? '',
  video: post?.video ?? null,
  at: post?.scheduledAt
    ? new Date(post.scheduledAt)
    : day
      ? day.getHours() || day.getMinutes()
        ? day
        : setMinutes(setHours(day, 18), 0)
      : null,
})

/**
 * The composer, in a side sheet: where it goes, photos, the words (shared, or per app), when, and a live preview of
 * each app. Posts the AI wrote open here to approve; ones that went out show how they did.
 */
export function PostComposer({
  post,
  day,
  open,
  onClose,
}: {
  /** The post to open; none for a new one. */
  post?: Post
  /** A new post from the calendar: that day, 6 pm. */
  day?: Date
  open: boolean
  onClose: () => void
}) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 p-0 sm:max-w-[min(1000px,100vw)]">
        {open && (
          <Composer key={post?.id ?? `new-${day?.toISOString() ?? ''}`} post={post} day={day} onClose={onClose} />
        )}
      </SheetContent>
    </Sheet>
  )
}

function Composer({ post, day, onClose }: { post?: Post; day?: Date; onClose: () => void }) {
  const queryClient = useQueryClient()
  const { data } = useQuery(postsQuery)
  const accounts = data?.accounts ?? []
  const [draft, setDraft] = useState<Draft>(() => startOf(post, accounts, day))
  const [tab, setTab] = useState<'all' | PostChannel>('all')
  const [tried, setTried] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))

  const status = post?.status
  const readOnly = status === 'posted' || status === 'publishing'
  const chosen = accounts.filter((a) => draft.accountIds.includes(a.accountId))
  const channels = [...new Set(chosen.map((a) => a.channel))]
  const problems = [
    ...postProblems(draft, channels),
    ...chosen.flatMap((a) => (a.problem ? [`${a.name}: ${a.problem}`] : [])),
  ]
  const [previewOn, setPreviewOn] = useState<string | undefined>()
  const previewAccount = chosen.find((a) => a.accountId === previewOn) ?? chosen[0]

  const refresh = () => queryClient.invalidateQueries({ queryKey: postsQuery.queryKey })
  const body = (action: PostBody['action']): PostBody => ({
    caption: draft.caption,
    captions: Object.fromEntries(
      Object.entries(draft.captions).filter(([c, v]) => v?.trim() && channels.includes(c as PostChannel)),
    ),
    // Only Facebook and Instagram take one.
    firstComment: channels.some((c) => c !== 'telegram') ? draft.firstComment.trim() : '',
    images: draft.images,
    video: draft.video,
    photoNotes: Object.fromEntries(Object.entries(draft.photoNotes).filter(([src]) => draft.images.includes(src))),
    accountIds: draft.accountIds,
    productIds: draft.products.map((p) => p.id),
    scheduledAt: draft.at?.toISOString() ?? null,
    action,
  })
  const save = useMutation({
    mutationFn: (action: PostBody['action']) => savePost(body(action), post?.id),
    onSuccess: async (saved, action) => {
      await refresh()
      toast.success(
        action === 'draft'
          ? 'Draft saved'
          : saved.scheduledAt && new Date(saved.scheduledAt).getTime() > Date.now() + 60_000
            ? `Scheduled for ${whenLabel(new Date(saved.scheduledAt))}`
            : 'Posting now',
      )
      onClose()
    },
  })
  const remove = useMutation({
    mutationFn: () => deletePost(post?.id ?? ''),
    onSuccess: async () => {
      await refresh()
      toast.success(status === 'approval' ? 'Discarded' : 'Deleted')
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })
  const retry = useMutation({
    mutationFn: () => retryPost(post?.id ?? ''),
    onSuccess: async () => {
      await refresh()
      toast.success('Trying again')
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })

  const submit = (action: PostBody['action']) => {
    setTried(true)
    if (action !== 'draft' && problems.length) return
    save.mutate(action)
  }
  const later = draft.at && draft.at.getTime() > Date.now() + 60_000
  const title = !post ? 'New post' : status === 'approval' ? 'Review post' : readOnly ? 'Post' : 'Edit post'

  return (
    <div className="flex h-full min-h-0 flex-col text-[13px]">
      <div className="flex items-start gap-3 border-b px-5 py-3.5 pe-12">
        <div className="flex min-w-0 flex-col gap-0.5">
          <SheetTitle className="text-base">{title}</SheetTitle>
          <SheetDescription className="flex items-center gap-1.5 text-[13px]">
            {post?.source === 'ai' && post.note ? (
              <>
                <Bot className="size-3.5 shrink-0 text-ai" />
                <span className="truncate">{post.note}</span>
              </>
            ) : readOnly && post?.scheduledAt ? (
              `Posted ${whenLabel(new Date(post.scheduledAt))}`
            ) : (
              'Facebook, Instagram and Telegram'
            )}
          </SheetDescription>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_380px] md:overflow-hidden">
        <div className="flex min-w-0 flex-col gap-5 px-5 py-4 md:overflow-y-auto">
          {status === 'failed' && <Failures post={post as Post} accounts={accounts} />}
          {readOnly ? (
            <>
              <Results post={post as Post} accounts={accounts} />
              <Giveaway post={post as Post} />
            </>
          ) : (
            <>
              <Accounts accounts={accounts} picked={draft.accountIds} onChange={(accountIds) => set({ accountIds })} />
              <Photos
                images={draft.images}
                video={draft.video}
                onVideo={(video) => set({ video })}
                notes={draft.photoNotes}
                onAlt={(src, alt) =>
                  set({ photoNotes: { ...draft.photoNotes, [src]: { seen: draft.photoNotes[src]?.seen ?? '', alt } } })
                }
                products={draft.products}
                onImages={(images) => set({ images })}
                onProducts={(products, photos) =>
                  set({ products, ...(photos && !draft.images.length && !draft.video ? { images: photos } : {}) })
                }
              />
              <Words draft={draft} channels={channels} tab={tab} onTab={setTab} onChange={set} />
            </>
          )}
        </div>

        <aside className="flex flex-col gap-3 border-t bg-muted/40 px-5 py-4 md:overflow-y-auto md:border-t-0 md:border-s">
          {chosen.length > 1 && (
            <fieldset aria-label="Preview" className="flex self-start rounded-lg bg-muted p-0.5 text-xs">
              {chosen.map((a) => {
                const Icon = CHANNEL_ICON[a.channel]
                const on = previewAccount?.accountId === a.accountId
                return (
                  <button
                    key={a.accountId}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPreviewOn(a.accountId)}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground',
                      on && 'bg-background text-foreground shadow-xs',
                    )}
                  >
                    <Icon className={cn('size-3.5', on && CHANNEL_TINT[a.channel])} />
                    {POST_RULES[a.channel].label}
                  </button>
                )
              })}
            </fieldset>
          )}
          {previewAccount ? (
            <PostPreview
              channel={previewAccount.channel}
              name={previewAccount.name}
              text={captionFor(draft, previewAccount.channel)}
              images={draft.images}
            />
          ) : (
            <p className="py-10 text-center text-muted-foreground">Pick where to post to see it here.</p>
          )}
        </aside>
      </div>

      {!readOnly && (tried || post) && problems.length > 0 && (
        <ul className="flex flex-col gap-1 border-t px-5 py-2.5 text-xs text-destructive">
          {problems.map((p) => (
            <li key={p} className="flex items-center gap-1.5">
              <TriangleAlert className="size-3.5 shrink-0" />
              {p}
            </li>
          ))}
        </ul>
      )}
      {save.error && <p className="border-t px-5 py-2.5 text-xs text-destructive">{save.error.message}</p>}

      <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
        {post && status !== 'publishing' && (
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {status === 'approval' ? 'Discard' : 'Delete'}
          </Button>
        )}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {readOnly ? (
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          ) : (
            <>
              {status === 'failed' && (
                <Button variant="outline" disabled={retry.isPending} onClick={() => retry.mutate()}>
                  <RotateCcw data-icon="inline-start" />
                  Try again
                </Button>
              )}
              {status !== 'approval' && (
                <Button variant="outline" disabled={save.isPending} onClick={() => submit('draft')}>
                  Save draft
                </Button>
              )}
              <WhenPicker at={draft.at} onChange={(at) => set({ at })} />
              <Button disabled={save.isPending} onClick={() => submit(later ? 'schedule' : 'now')}>
                {save.isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}
                {status === 'approval' ? (later ? 'Approve' : 'Approve and post') : later ? 'Schedule' : 'Post now'}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function Section({ label, aside, children }: { label: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

function Accounts({
  accounts,
  picked,
  onChange,
}: {
  accounts: PostAccount[]
  picked: string[]
  onChange: (ids: string[]) => void
}) {
  if (!accounts.length) {
    return (
      <Section label="Post to">
        <p className="text-muted-foreground">
          Connect your Facebook Page or Instagram in{' '}
          <a href="/settings/channels" className="text-foreground underline underline-offset-2">
            Settings → Channels
          </a>
          , or make your Telegram bot an admin of your channel.
        </p>
      </Section>
    )
  }
  return (
    <Section label="Post to">
      <div className="flex flex-wrap gap-2">
        {accounts.map((a) => {
          const Icon = CHANNEL_ICON[a.channel]
          const on = picked.includes(a.accountId)
          const chip = (
            <button
              key={a.accountId}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? picked.filter((id) => id !== a.accountId) : [...picked, a.accountId])}
              className={cn(
                'flex h-8 items-center gap-2 rounded-full border px-3 text-[13px] transition-colors',
                on
                  ? 'border-foreground/25 bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
                a.problem && 'border-dashed',
              )}
            >
              <Icon className={cn('size-4', on ? CHANNEL_TINT[a.channel] : 'opacity-60')} />
              {a.name}
              {a.problem && <TriangleAlert className="size-3.5 text-warning" />}
            </button>
          )
          return a.problem ? (
            <Tooltip key={a.accountId}>
              <TooltipTrigger asChild>{chip}</TooltipTrigger>
              <TooltipContent>{a.problem}</TooltipContent>
            </Tooltip>
          ) : (
            <span key={a.accountId}>{chip}</span>
          )
        })}
      </div>
    </Section>
  )
}

function Photos({
  images,
  video,
  onVideo,
  notes,
  onAlt,
  products,
  onImages,
  onProducts,
}: {
  images: string[]
  video: string | null
  onVideo: (video: string | null) => void
  notes: Record<string, PostPhotoNote>
  onAlt: (src: string, alt: string) => void
  products: { id: string; name: string }[]
  onImages: (images: string[]) => void
  onProducts: (products: { id: string; name: string }[], photos?: string[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const videoInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(0)
  const addVideo = async (file: File | undefined) => {
    if (!file) return
    setUploading(1)
    try {
      const saved = await uploadFile(file)
      if (saved.kind !== 'video' || !saved.path.endsWith('.mp4')) throw new Error('Pick an MP4 video')
      onVideo(saved.path)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Couldn’t add that video')
    } finally {
      setUploading(0)
    }
  }
  const add = async (files: FileList | null) => {
    const list = [...(files ?? [])].slice(0, MAX_POST_PHOTOS - images.length)
    if (!list.length) return
    setUploading(list.length)
    const added: string[] = []
    try {
      for (const file of list) added.push((await uploadImage(await postPhoto(file))).path)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Couldn’t add that photo')
    } finally {
      setUploading(0)
      onImages([...images, ...added])
    }
  }
  return (
    <Section label={video ? 'Video' : 'Photos'} aside={<ProductPicker products={products} onChange={onProducts} />}>
      <div className="flex flex-wrap items-start gap-2">
        {video && (
          <div className="group relative h-40 w-28 overflow-hidden rounded-lg border bg-black">
            {/* biome-ignore lint/a11y/useMediaCaption: the shop's own clip, previewed muted */}
            <video src={video} muted playsInline controls className="size-full object-cover" aria-label="Post video" />
            <button
              type="button"
              aria-label="Remove video"
              onClick={() => onVideo(null)}
              className="absolute end-1 top-1 flex size-5 items-center justify-center rounded-full bg-black/60 text-white"
            >
              <X className="size-3" />
            </button>
          </div>
        )}
        {images.map((src, i) => (
          <div key={src} className="flex w-28 flex-col gap-1">
            <div className="group relative size-28 overflow-hidden rounded-lg border bg-muted">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={i === 0 ? 'Cover photo' : 'Make it the cover'}
                    onClick={() => onImages([src, ...images.filter((s) => s !== src)])}
                    className="size-full"
                  >
                    <img src={src} alt="" className="size-full object-cover" />
                  </button>
                </TooltipTrigger>
                <TooltipContent>{i === 0 ? 'Cover: shown first' : 'Make it the cover'}</TooltipContent>
              </Tooltip>
              {i === 0 && images.length > 1 && (
                <span className="pointer-events-none absolute start-1 bottom-1 rounded bg-black/60 px-1 text-[10px] font-medium text-white">
                  Cover
                </span>
              )}
              <button
                type="button"
                aria-label="Remove photo"
                onClick={() => onImages(images.filter((s) => s !== src))}
                className="absolute end-1 top-1 hidden size-5 items-center justify-center rounded-full bg-black/60 text-white group-hover:flex focus-visible:flex"
              >
                <X className="size-3" />
              </button>
            </div>
            <Textarea
              aria-label="Describe photo"
              placeholder="Describe photo"
              value={notes[src]?.alt ?? ''}
              onChange={(e) => onAlt(src, e.target.value)}
              maxLength={1000}
              rows={3}
              className="min-h-0 resize-none px-2 py-1.5 text-xs leading-snug md:text-xs"
            />
          </div>
        ))}
        {Array.from({ length: uploading }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders while uploading
          <div key={i} className="flex size-28 items-center justify-center rounded-lg border bg-muted">
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          </div>
        ))}
        {!video && images.length + uploading < MAX_POST_PHOTOS && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex size-28 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          >
            <ImagePlus className="size-5" />
            Add
          </button>
        )}
        {!video && images.length + uploading < MAX_POST_PHOTOS && (
          <EarlierPhotos used={images} onPick={(src) => onImages([...images, src].slice(0, MAX_POST_PHOTOS))} />
        )}
        {!video && !images.length && !uploading && (
          <button
            type="button"
            onClick={() => videoInput.current?.click()}
            className="flex size-28 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          >
            <Film className="size-5" />
            Video
          </button>
        )}
        <input
          ref={videoInput}
          type="file"
          accept="video/mp4"
          aria-label="Add a video"
          hidden
          onChange={(e) => {
            void addVideo(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void add(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {products.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Shows</span>
          {products.map((p) => (
            <span key={p.id} className="flex items-center gap-1 rounded-md bg-muted py-0.5 ps-2 pe-1">
              {p.name}
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                onClick={() => onProducts(products.filter((x) => x.id !== p.id))}
                className="rounded text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </Section>
  )
}

/** Photos from the shop's earlier posts, to use again without uploading them (Postiz's media library). */
function EarlierPhotos({ used, onPick }: { used: string[]; onPick: (src: string) => void }) {
  const [open, setOpen] = useState(false)
  const { data } = useQuery(postsQuery)
  const photos = [...new Set((data?.posts ?? []).flatMap((p) => p.images))]
    .filter((src) => !used.includes(src))
    .slice(0, 30)
  if (!photos.length) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex size-28 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
        >
          <Images className="size-5" />
          Earlier
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <ul aria-label="Earlier photos" className="grid max-h-72 grid-cols-4 gap-1.5 overflow-y-auto">
          {photos.map((src) => (
            <li key={src}>
              <button
                type="button"
                aria-label="Use this photo"
                onClick={() => {
                  onPick(src)
                  setOpen(false)
                }}
                className="aspect-square w-full overflow-hidden rounded-md border hover:ring-2 hover:ring-ring"
              >
                <img src={src} alt="" loading="lazy" className="size-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/** Products the post shows: their prices are what the words may state, and their photos fill an empty post. */
function ProductPicker({
  products,
  onChange,
}: {
  products: { id: string; name: string }[]
  onChange: (products: { id: string; name: string }[], photos?: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const { data: catalogue = [] } = useQuery({ ...productsQuery, enabled: open })
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="text-muted-foreground">
          <Package data-icon="inline-start" />
          Products
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        <Command>
          <CommandInput placeholder="Find a product" />
          <CommandList>
            <CommandEmpty>No product found.</CommandEmpty>
            {catalogue
              .filter((p) => p.active)
              .map((p) => {
                const on = products.some((x) => x.id === p.id)
                return (
                  <CommandItem
                    key={p.id}
                    value={p.name}
                    onSelect={() =>
                      onChange(
                        on ? products.filter((x) => x.id !== p.id) : [...products, { id: p.id, name: p.name }],
                        on ? undefined : p.images.slice(0, 3),
                      )
                    }
                    className="gap-2.5"
                  >
                    {p.images[0] ? (
                      <img src={p.images[0]} alt="" className="size-7 rounded object-cover" />
                    ) : (
                      <span className="size-7 rounded bg-muted" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {on && <span className="text-xs text-muted-foreground">Added</span>}
                  </CommandItem>
                )
              })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function Words({
  draft,
  channels,
  tab,
  onTab,
  onChange,
}: {
  draft: Draft
  channels: PostChannel[]
  tab: 'all' | PostChannel
  onTab: (tab: 'all' | PostChannel) => void
  onChange: (patch: Partial<Draft>) => void
}) {
  const current = tab !== 'all' && channels.includes(tab) ? tab : 'all'
  const value = current === 'all' ? draft.caption : (draft.captions[current] ?? '')
  const shown = current === 'all' ? draft.caption : captionFor(draft, current)
  const target: PostChannel =
    current === 'all' ? (channels.includes('instagram') ? 'instagram' : (channels[0] ?? 'facebook')) : current
  const rule = POST_RULES[target]
  const limit = captionLimit(target, draft.images.length > 0)
  return (
    <Section label="Words" aside={<WriteWithAi draft={draft} channels={channels} onChange={onChange} />}>
      {channels.length > 1 && (
        <div className="flex gap-4 border-b text-xs">
          {(['all', ...channels] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onTab(t)}
              className={cn(
                '-mb-px border-b-2 border-transparent pb-1.5 text-muted-foreground hover:text-foreground',
                current === t && 'border-foreground text-foreground',
              )}
            >
              {t === 'all' ? 'Both' : POST_RULES[t].label}
              {t !== 'all' && draft.captions[t]?.trim() && <span className="ms-1 text-muted-foreground">·</span>}
            </button>
          ))}
        </div>
      )}
      <Textarea
        value={value}
        onChange={(e) =>
          current === 'all'
            ? onChange({ caption: e.target.value })
            : onChange({ captions: { ...draft.captions, [current]: e.target.value } })
        }
        placeholder={
          current === 'all'
            ? 'What’s new? Or pick products and let the AI write it.'
            : `Same as both. Type to give ${POST_RULES[current].label} its own words.`
        }
        className="min-h-40 resize-y text-[13px] leading-relaxed"
      />
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 text-xs text-muted-foreground tabular-nums">
        {value.trim() && (
          <Rewrite
            text={value}
            channel={target}
            hasPhotos={draft.images.length > 0}
            tooLong={Boolean(limit && shown.length > limit)}
            onText={(text) =>
              current === 'all'
                ? onChange({ caption: text })
                : onChange({ captions: { ...draft.captions, [current]: text } })
            }
          />
        )}
        <span className="flex-1" />
        {rule.maxHashtags && hashtagCount(shown) > 0 && <span>{hashtagCount(shown)} hashtags</span>}
        {limit && (
          <span className={cn(shown.length > limit && 'text-destructive')}>
            {shown.length.toLocaleString()} / {limit.toLocaleString()}
          </span>
        )}
      </div>
      {channels.some((c) => c !== 'telegram') && (
        <Input
          aria-label="First comment"
          value={draft.firstComment}
          maxLength={2200}
          onChange={(e) => onChange({ firstComment: e.target.value })}
          placeholder="First comment, posted under it (optional)"
          className="h-8 text-[13px]"
        />
      )}
    </Section>
  )
}

const REWRITES: { mode: PostRewriteMode; label: string }[] = [
  { mode: 'shorter', label: 'Shorter' },
  { mode: 'longer', label: 'Longer' },
  { mode: 'casual', label: 'More casual' },
  { mode: 'formal', label: 'More formal' },
  { mode: 'again', label: 'Try again' },
]

/**
 * Changes the words without changing what they say (same language, no new prices); Shorten to fit shows when they're
 * over the app's limit. The last words can be put back.
 */
function Rewrite({
  text,
  channel,
  hasPhotos,
  tooLong,
  onText,
}: {
  text: string
  channel: PostChannel
  hasPhotos: boolean
  tooLong: boolean
  onText: (text: string) => void
}) {
  const [before, setBefore] = useState<string | null>(null)
  const rewrite = useMutation({
    mutationFn: (mode: PostRewriteMode) => rewritePost({ text, channel, mode, hasPhotos }),
    onSuccess: (out) => {
      setBefore(text)
      onText(out.text)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Couldn’t change the words'),
  })
  const busy = rewrite.isPending ? rewrite.variables : undefined
  const chip = (mode: PostRewriteMode, label: string, className?: string) => (
    <button
      key={mode}
      type="button"
      disabled={rewrite.isPending}
      onClick={() => rewrite.mutate(mode)}
      className={cn(
        'flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground disabled:opacity-60',
        className,
      )}
    >
      {busy === mode && <Loader2 className="size-3 animate-spin" />}
      {label}
    </button>
  )
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {tooLong && chip('fit', 'Shorten to fit', 'border-destructive/40 text-destructive hover:text-destructive')}
      {REWRITES.map((r) => chip(r.mode, r.label))}
      {before !== null && !rewrite.isPending && (
        <button
          type="button"
          onClick={() => {
            onText(before)
            setBefore(null)
          }}
          className="h-6 px-1 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Undo
        </button>
      )}
    </span>
  )
}

function WriteWithAi({
  draft,
  channels,
  onChange,
}: {
  draft: Draft
  channels: PostChannel[]
  onChange: (patch: Partial<Draft>) => void
}) {
  const [open, setOpen] = useState(false)
  const [idea, setIdea] = useState('')
  const write = useMutation({
    mutationFn: () =>
      writePost({
        productIds: draft.products.map((p) => p.id),
        channels: channels.length ? channels : ['instagram', 'facebook'],
        images: draft.images,
        photoNotes: draft.photoNotes,
        ...(idea.trim() ? { idea: idea.trim() } : {}),
      }),
    // What the photos show is kept for the next try; alt text the owner typed meanwhile stays theirs.
    onSuccess: (out) =>
      onChange({
        photoNotes: Object.fromEntries(
          Object.entries(out.photoNotes).map(([src, note]) => [
            src,
            { seen: note.seen, alt: draft.photoNotes[src]?.alt || note.alt },
          ]),
        ),
      }),
  })
  const use = (v: PostVersion) => {
    onChange({ caption: v.caption, captions: v.captions })
    setOpen(false)
    write.reset()
  }
  const from = [
    draft.images.length && !write.data?.photosUnread
      ? `${Math.min(draft.images.length, 4)} photo${draft.images.length > 1 ? 's' : ''}`
      : '',
    ...draft.products.map((p) => p.name),
  ].filter(Boolean)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="text-ai hover:text-ai">
          <PenLine data-icon="inline-start" />
          Write with AI
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-[28rem] max-w-[calc(100vw-2rem)] flex-col gap-3">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            write.mutate()
          }}
        >
          <Input
            autoFocus
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            maxLength={500}
            aria-label="What to say"
            placeholder={
              draft.images.length || draft.products.length ? 'Anything to say? (optional)' : 'What’s it about?'
            }
          />
          <Button type="submit" size="sm" variant={write.data ? 'outline' : 'default'} disabled={write.isPending}>
            {write.isPending ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <PenLine data-icon="inline-start" />
            )}
            {write.data ? 'Write again' : 'Write'}
          </Button>
        </form>
        {write.error ? (
          <p className="text-xs text-destructive">{write.error.message}</p>
        ) : write.data?.photosUnread ? (
          <p className="text-xs text-muted-foreground">Couldn’t read the photos, so it’s written without them.</p>
        ) : (
          !write.data &&
          !from.length && (
            <p className="text-xs text-muted-foreground">Add a photo or pick products, so it’s about them.</p>
          )
        )}
        {write.isPending && !write.data && (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-16 rounded-lg" />
            <Skeleton className="h-16 rounded-lg" />
            <Skeleton className="h-16 rounded-lg" />
          </div>
        )}
        {write.data && (
          <ul aria-label="Versions" className={cn('flex flex-col gap-2', write.isPending && 'opacity-50')}>
            {write.data.versions.map((v, i) => (
              <li key={v.caption} className="flex items-start gap-3 rounded-lg border px-3 py-2.5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[11px] font-medium text-ai">{v.angle}</span>
                  <p className="line-clamp-4 whitespace-pre-line text-[13px] leading-snug">{v.caption}</p>
                </div>
                <Button
                  size="xs"
                  variant={i === 0 ? 'default' : 'outline'}
                  aria-label={`Use ${v.angle}`}
                  onClick={() => use(v)}
                >
                  Use
                </Button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

const QUICK = [
  { label: 'Today 6 pm', at: () => setMinutes(setHours(new Date(), 18), 0) },
  { label: 'Tomorrow 11 am', at: () => setMinutes(setHours(addDays(new Date(), 1), 11), 0) },
  { label: 'Tomorrow 6 pm', at: () => setMinutes(setHours(addDays(new Date(), 1), 18), 0) },
]

/** When it goes out: now, or a day and time. */
function WhenPicker({ at, onChange }: { at: Date | null; onChange: (at: Date | null) => void }) {
  const [open, setOpen] = useState(false)
  const future = at && at.getTime() > Date.now() + 60_000 ? at : null
  const time = future ? format(future, 'HH:mm') : '18:00'
  const pickDay = (day: Date | undefined) => {
    if (!day) return
    const [h = 18, m = 0] = time.split(':').map(Number)
    onChange(setMinutes(setHours(day, h), m))
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline">
          <CalendarClock data-icon="inline-start" />
          {future ? whenLabel(future) : 'Now'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-0">
        <div className="flex flex-col gap-1 border-b p-2">
          <button
            type="button"
            onClick={() => {
              onChange(null)
              setOpen(false)
            }}
            className={cn('rounded-md px-2.5 py-1.5 text-start text-[13px] hover:bg-accent', !future && 'font-medium')}
          >
            Now
          </button>
          {QUICK.filter((q) => q.at().getTime() > Date.now()).map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => {
                onChange(q.at())
                setOpen(false)
              }}
              className="rounded-md px-2.5 py-1.5 text-start text-[13px] hover:bg-accent"
            >
              {q.label}
            </button>
          ))}
        </div>
        <Calendar
          mode="single"
          selected={future ?? undefined}
          onSelect={pickDay}
          disabled={{ before: startOfDay(new Date()) }}
        />
        <div className="flex items-center gap-2 border-t p-2">
          <Input
            type="time"
            value={time}
            onChange={(e) => {
              const [h = 18, m = 0] = e.target.value.split(':').map(Number)
              onChange(setMinutes(setHours(future ?? new Date(), h), m))
            }}
            className="h-8 w-28"
          />
          <Button size="sm" className="ms-auto" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** What went wrong on each account, in Meta's words. */
function Failures({ post, accounts }: { post: Post; accounts: PostAccount[] }) {
  const failed = post.results.filter((r) => r.error && !r.externalId)
  if (!failed.length) return null
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-3">
      <span className="font-medium">Didn’t go out</span>
      {failed.map((r) => (
        <span key={r.accountId} className="text-muted-foreground">
          {accounts.find((a) => a.accountId === r.accountId)?.name ?? POST_RULES[r.channel].label}: {r.error}
        </span>
      ))}
      <span className="text-xs text-muted-foreground">
        Fix it and try again; accounts it reached won’t get it twice.
      </span>
    </div>
  )
}

/** A post that went out: each account with its likes and comments and a link to it. */
function Results({ post, accounts }: { post: Post; accounts: PostAccount[] }) {
  return (
    <Section label="How it did">
      <ul className="flex flex-col divide-y rounded-lg border">
        {post.results.map((r) => {
          const Icon = CHANNEL_ICON[r.channel]
          return (
            <li key={r.accountId} className="flex items-center gap-3 px-3.5 py-3">
              <Icon className={cn('size-4', CHANNEL_TINT[r.channel])} />
              <span className="min-w-0 flex-1 truncate">
                {accounts.find((a) => a.accountId === r.accountId)?.name ?? POST_RULES[r.channel].label}
              </span>
              {r.commentError && r.externalId && (
                <span className="truncate text-xs text-warning-foreground" title={r.commentError}>
                  First comment didn’t post
                </span>
              )}
              {r.error && !r.externalId ? (
                <span className="text-destructive">{r.error}</span>
              ) : (
                <span className="flex items-center gap-3 text-muted-foreground tabular-nums">
                  <span className="flex items-center gap-1">
                    <Heart className="size-3.5" />
                    {r.stats?.likes ?? '–'}
                  </span>
                  <span className="flex items-center gap-1">
                    <MessageCircle className="size-3.5" />
                    {r.stats?.comments ?? '–'}
                  </span>
                </span>
              )}
              {r.url && (
                <Button variant="ghost" size="icon-sm" asChild>
                  <a href={r.url} target="_blank" rel="noreferrer" aria-label="Open the post">
                    <ExternalLink />
                  </a>
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-muted-foreground">Results update every few hours.</p>
    </Section>
  )
}
