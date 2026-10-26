import { type CommentRule, type CommentRuleBody, fillCommentMessage, formatMoney } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useState } from 'react'
import { toast } from 'sonner'
import { ViewTabs } from '@/components/data/view-tabs'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { commentRulesQuery, productsQuery, saveCommentRule, socialPostsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const SUGGESTED = ['price', 'pm', 'how much', 'details', 'kati', 'available']
const PLACEHOLDERS = ['{name}', '{product}', '{price}', '{stock}'] as const
const NO_PRODUCT = 'none'

export const ruleBody = (r: CommentRule): CommentRuleBody => ({
  name: r.name,
  channel: r.channel,
  postId: r.postId,
  postCaption: r.postCaption,
  postImage: r.postImage,
  keywords: r.keywords,
  replyMode: r.replyMode,
  message: r.message,
  productId: r.productId,
  publicReply: r.publicReply,
  enabled: r.enabled,
})

const blank: CommentRuleBody = {
  name: 'Price on comment',
  channel: null,
  postId: null,
  postCaption: null,
  postImage: null,
  keywords: ['price', 'pm', 'how much'],
  replyMode: 'template',
  message:
    'Hi {name}! {product} is {price} ({stock}). Which size would you like? Reply here and we’ll set it aside for you.',
  productId: null,
  publicReply: 'Sent you a DM 📩',
  enabled: true,
}

export function RuleDialog({
  rule,
  open,
  onOpenChange,
}: {
  rule: CommentRule | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        {open && <RuleForm key={rule?.id ?? 'new'} rule={rule} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function PostPicker({
  channel,
  value,
  onPick,
}: {
  channel: 'instagram' | 'messenger'
  value: string | null
  onPick: (post: { id: string; caption: string; image: string | null }) => void
}) {
  const { data, isPending } = useQuery(socialPostsQuery(channel))
  const [manual, setManual] = useState('')
  if (isPending) return <Spinner className="my-4" />
  if (!data?.posts.length) {
    return (
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">
          {data?.error ? `Could not load your posts: ${data.error}.` : 'No posts found.'} Paste the post ID instead.
        </span>
        <div className="flex gap-2">
          <Input
            placeholder="e.g. 17895695668004550"
            value={manual}
            onChange={(e) => setManual(e.target.value.trim())}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!manual}
            onClick={() => onPick({ id: manual, caption: '', image: null })}
          >
            Use
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
      {data.posts.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onPick({ id: p.id, caption: p.caption.slice(0, 120), image: p.image })}
          className={cn(
            'relative flex aspect-square flex-col overflow-hidden rounded-lg border text-start text-[11px]',
            value === p.id && 'ring-2 ring-primary',
          )}
        >
          {p.image ? (
            <img src={p.image} alt="" className="size-full object-cover" />
          ) : (
            <span className="line-clamp-5 p-2 text-muted-foreground">{p.caption || 'Post'}</span>
          )}
          {value === p.id && (
            <span className="absolute end-1 top-1 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <Check className="size-3" />
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

function RuleForm({ rule, onDone }: { rule: CommentRule | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { data: products = [] } = useQuery(productsQuery)
  const [form, setForm] = useState<CommentRuleBody>(rule ? ruleBody(rule) : blank)
  const [keyword, setKeyword] = useState('')
  const [scope, setScope] = useState<'all' | 'one'>(rule?.postId ? 'one' : 'all')
  const set = <K extends keyof CommentRuleBody>(key: K, value: CommentRuleBody[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const product = products.find((p) => p.id === form.productId)
  const sample = (() => {
    if (!product) return { name: 'Sita', product: '{product}', price: '{price}', stock: '{stock}' }
    const prices = product.variants.map((v) => v.price)
    const stock = product.variants.reduce((n, v) => n + v.stock, 0)
    return {
      name: 'Sita',
      product: product.name,
      price: prices.length ? formatMoney(Math.min(...prices), product.currency) : '',
      stock: stock > 0 ? `${stock} in stock` : 'out of stock',
    }
  })()

  function addKeyword(raw: string) {
    const k = raw.trim().toLowerCase()
    if (k && !form.keywords.includes(k)) set('keywords', [...form.keywords, k].slice(0, 30))
    setKeyword('')
  }
  function onKeywordKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addKeyword(keyword)
    } else if (e.key === 'Backspace' && !keyword) {
      set('keywords', form.keywords.slice(0, -1))
    }
  }

  const save = useMutation({
    mutationFn: () =>
      saveCommentRule(
        {
          ...form,
          keywords: keyword.trim() ? [...form.keywords, keyword.trim().toLowerCase()] : form.keywords,
          ...(scope === 'all' && { postId: null, postCaption: null, postImage: null }),
        },
        rule?.id,
      ),
    onSuccess: () => {
      toast.success(rule ? 'Rule saved' : 'Rule created')
      void queryClient.invalidateQueries({ queryKey: commentRulesQuery.queryKey })
      onDone()
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  const ready = form.name.trim() && (form.replyMode === 'ai' || form.message.trim()) && (scope === 'all' || form.postId)

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>{rule ? 'Edit rule' : 'New comment rule'}</DialogTitle>
        <DialogDescription>
          Meta allows one private message per comment, within 7 days. When they reply, the chat continues in your inbox.
        </DialogDescription>
      </DialogHeader>

      <Field>
        <FieldLabel htmlFor="cr-name">Name</FieldLabel>
        <Input id="cr-name" maxLength={80} value={form.name} onChange={(e) => set('name', e.target.value)} />
      </Field>

      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium">Where</span>
        <ViewTabs
          label="Channel"
          value={form.channel ?? 'both'}
          onChange={(v) => {
            set('channel', v === 'both' ? null : (v as 'instagram' | 'messenger'))
            if (v === 'both') setScope('all')
          }}
          tabs={[
            { value: 'both', label: 'Instagram and Facebook' },
            { value: 'instagram', label: 'Instagram' },
            { value: 'messenger', label: 'Facebook' },
          ]}
          className="self-start"
        />
        {form.channel && (
          <>
            <ViewTabs
              label="Posts"
              value={scope}
              onChange={setScope}
              tabs={[
                { value: 'all', label: 'All posts' },
                { value: 'one', label: 'One post' },
              ]}
              className="self-start"
            />
            {scope === 'one' && (
              <PostPicker
                channel={form.channel}
                value={form.postId}
                onPick={(p) =>
                  setForm((f) => ({ ...f, postId: p.id, postCaption: p.caption || null, postImage: p.image }))
                }
              />
            )}
          </>
        )}
      </div>

      <Field>
        <FieldLabel htmlFor="cr-keyword">Comments that contain</FieldLabel>
        <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border px-2 py-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
          {form.keywords.map((k) => (
            <span key={k} className="flex items-center gap-1 rounded-full bg-muted py-0.5 ps-2.5 pe-1 text-xs">
              {k}
              <button
                type="button"
                aria-label={`Remove ${k}`}
                onClick={() =>
                  set(
                    'keywords',
                    form.keywords.filter((x) => x !== k),
                  )
                }
                className="rounded-full p-0.5 hover:bg-background"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <input
            id="cr-keyword"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={onKeywordKey}
            onBlur={() => keyword && addKeyword(keyword)}
            placeholder={form.keywords.length ? '' : 'Type a word and press Enter'}
            className="min-w-24 flex-1 bg-transparent text-sm outline-none"
          />
        </div>
        <FieldDescription className="flex flex-wrap items-center gap-1.5">
          {form.keywords.length ? 'Any of these words, anywhere in the comment.' : 'No words: every comment gets a DM.'}
          {SUGGESTED.filter((s) => !form.keywords.includes(s)).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => addKeyword(s)}
              className="rounded-full border px-2 py-0.5 text-[11px] hover:bg-accent hover:text-foreground"
            >
              + {s}
            </button>
          ))}
        </FieldDescription>
      </Field>

      <Field>
        <FieldLabel htmlFor="cr-product">Product in the post</FieldLabel>
        <Select
          value={form.productId ?? NO_PRODUCT}
          onValueChange={(v) => set('productId', v === NO_PRODUCT ? null : v)}
        >
          <SelectTrigger id="cr-product" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_PRODUCT}>No product</SelectItem>
            {products
              .filter((p) => p.active)
              .map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <FieldDescription>Its live price and stock go into the message.</FieldDescription>
      </Field>

      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium">Private message</span>
        <ViewTabs
          label="Message"
          value={form.replyMode}
          onChange={(v) => set('replyMode', v)}
          tabs={[
            { value: 'template', label: 'Fixed message' },
            { value: 'ai', label: 'Let the AI write it' },
          ]}
          className="self-start"
        />
        {form.replyMode === 'template' ? (
          <>
            <Textarea
              aria-label="Private message"
              className="min-h-24"
              maxLength={1000}
              value={form.message}
              onChange={(e) => set('message', e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Insert:
              {PLACEHOLDERS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() =>
                    set('message', `${form.message}${form.message.endsWith(' ') || !form.message ? '' : ' '}${p}`)
                  }
                  className="rounded-full border px-2 py-0.5 font-mono text-[11px] hover:bg-accent hover:text-foreground"
                >
                  {p}
                </button>
              ))}
            </div>
            <p className="rounded-lg bg-muted px-3 py-2 text-[13px] whitespace-pre-wrap text-foreground">
              {fillCommentMessage(form.message, sample) || ' '}
            </p>
          </>
        ) : (
          <p className="rounded-lg bg-ai-soft px-3 py-2.5 text-[13px] text-foreground">
            The assistant reads the comment and answers it in a short DM, using the product above, your catalogue,
            knowledge and AI settings, in the customer’s language.
          </p>
        )}
      </div>

      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="cr-public">Also reply publicly</FieldLabel>
          <FieldDescription>Shows others you answered, and brings more comments.</FieldDescription>
        </FieldContent>
        <Switch
          id="cr-public"
          checked={form.publicReply !== null}
          onCheckedChange={(on) => set('publicReply', on ? 'Sent you a DM 📩' : null)}
        />
      </Field>
      {form.publicReply !== null && (
        <Input
          aria-label="Public reply"
          maxLength={300}
          value={form.publicReply}
          onChange={(e) => set('publicReply', e.target.value)}
        />
      )}

      {save.error && <p className="text-[13px] text-destructive">{save.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          {rule ? 'Save' : 'Create rule'}
        </Button>
      </DialogFooter>
    </form>
  )
}
