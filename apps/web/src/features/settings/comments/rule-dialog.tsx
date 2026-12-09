import { type CommentRule, type CommentRuleBody, commentRuleBody, fillCommentMessage, formatMoney } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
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
  meaning: r.meaning,
  replyMode: r.replyMode,
  route: r.route,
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
  meaning: 'ask the price or how to buy',
  replyMode: 'template',
  route: 'reply',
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

// The server's rules, plus a post when the rule watches one.
const ruleForm = z
  .object({ ...commentRuleBody.shape, scope: z.enum(['all', 'one']) })
  .refine((r) => r.route === 'team' || r.replyMode === 'ai' || r.message.trim().length > 0, {
    message: 'Write the message',
    path: ['message'],
  })
  .refine((r) => r.scope === 'all' || r.postId, { message: 'Pick a post', path: ['postId'] })

function RuleForm({ rule, onDone }: { rule: CommentRule | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { data: products = [] } = useQuery(productsQuery)
  const [keyword, setKeyword] = useState('')

  const save = useMutation({
    mutationFn: (body: CommentRuleBody) => saveCommentRule(body, rule?.id),
    onSuccess: () => {
      toast.success(rule ? 'Rule saved' : 'Rule created')
      void queryClient.invalidateQueries({ queryKey: commentRulesQuery.queryKey })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      ...(rule ? ruleBody(rule) : blank),
      scope: (rule?.postId ? 'one' : 'all') as 'all' | 'one',
    },
    validators: { onChange: ruleForm },
    onSubmit: ({ value: { scope, ...value } }) =>
      save.mutateAsync({
        ...value,
        keywords: keyword.trim() ? [...value.keywords, keyword.trim().toLowerCase()] : value.keywords,
        ...(scope === 'all' && { postId: null, postCaption: null, postImage: null }),
      }),
  })
  const values = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)

  const product = products.find((p) => p.id === values.productId)
  const sample = (() => {
    if (!product) return { name: 'Lucía', product: '{product}', price: '{price}', stock: '{stock}' }
    const prices = product.variants.map((v) => v.price)
    const stock = product.variants.reduce((n, v) => n + v.stock, 0)
    return {
      name: 'Lucía',
      product: product.name,
      price: prices.length ? formatMoney(Math.min(...prices), product.currency) : '',
      stock: stock > 0 ? `${stock} in stock` : 'out of stock',
    }
  })()

  function addKeyword(raw: string) {
    const k = raw.trim().toLowerCase()
    const keywords = form.getFieldValue('keywords')
    if (k && !keywords.includes(k)) form.setFieldValue('keywords', [...keywords, k].slice(0, 30))
    setKeyword('')
  }
  function onKeywordKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addKeyword(keyword)
    } else if (e.key === 'Backspace' && !keyword) {
      form.setFieldValue('keywords', (keywords) => keywords.slice(0, -1))
    }
  }

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>{rule ? 'Edit rule' : 'New comment rule'}</DialogTitle>
          <DialogDescription>
            Meta allows one private message per comment, within 7 days. When they reply, the chat continues in your
            inbox.
          </DialogDescription>
        </DialogHeader>

        <form.AppField name="name">{(field) => <field.TextField label="Name" maxLength={80} />}</form.AppField>

        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">Where</span>
          <ViewTabs
            label="Channel"
            value={values.channel ?? 'both'}
            onChange={(v) => {
              form.setFieldValue('channel', v === 'both' ? null : (v as 'instagram' | 'messenger'))
              if (v === 'both') form.setFieldValue('scope', 'all')
            }}
            tabs={[
              { value: 'both', label: 'Instagram and Facebook' },
              { value: 'instagram', label: 'Instagram' },
              { value: 'messenger', label: 'Facebook' },
            ]}
            className="self-start"
          />
          {values.channel && (
            <>
              <ViewTabs
                label="Posts"
                value={values.scope}
                onChange={(v) => form.setFieldValue('scope', v)}
                tabs={[
                  { value: 'all', label: 'All posts' },
                  { value: 'one', label: 'One post' },
                ]}
                className="self-start"
              />
              {values.scope === 'one' && (
                <form.Field name="postId">
                  {(field) => (
                    <>
                      <PostPicker
                        channel={values.channel ?? 'instagram'}
                        value={field.state.value}
                        onPick={(p) => {
                          field.handleChange(p.id)
                          form.setFieldValue('postCaption', p.caption || null)
                          form.setFieldValue('postImage', p.image)
                        }}
                      />
                      {submitted && !field.state.meta.isValid && <FieldError errors={field.state.meta.errors} />}
                    </>
                  )}
                </form.Field>
              )}
            </>
          )}
        </div>

        <Field>
          <FieldLabel htmlFor="cr-keyword">Comments that contain</FieldLabel>
          <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border px-2 py-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
            {values.keywords.map((k) => (
              <span key={k} className="flex items-center gap-1 rounded-full bg-muted py-0.5 ps-2.5 pe-1 text-xs">
                {k}
                <button
                  type="button"
                  aria-label={`Remove ${k}`}
                  onClick={() => form.setFieldValue('keywords', (keywords) => keywords.filter((x) => x !== k))}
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
              placeholder={values.keywords.length ? '' : 'Type a word and press Enter'}
              className="min-w-24 flex-1 bg-transparent text-sm outline-none"
            />
          </div>
          <FieldDescription className="flex flex-wrap items-center gap-1.5">
            {values.keywords.length || values.meaning
              ? 'Any of these words, anywhere in the comment.'
              : 'No words: every comment gets a DM.'}
            {SUGGESTED.filter((s) => !values.keywords.includes(s)).map((s) => (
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

        <form.Field name="meaning">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="cr-meaning">Or comments that</FieldLabel>
              <Input
                id="cr-meaning"
                value={field.state.value ?? ''}
                onChange={(e) => field.handleChange(e.target.value || null)}
                maxLength={200}
                placeholder="ask the price or how to buy"
              />
              <FieldDescription>In any words or language, typos too.</FieldDescription>
            </Field>
          )}
        </form.Field>

        <form.Field name="productId">
          {(field) => (
            <Field>
              <FieldLabel htmlFor="cr-product">Product in the post</FieldLabel>
              <Select
                value={field.state.value ?? NO_PRODUCT}
                onValueChange={(v) => field.handleChange(v === NO_PRODUCT ? null : v)}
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
          )}
        </form.Field>

        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-medium">When it matches</span>
          <ViewTabs
            label="When it matches"
            value={values.route}
            onChange={(v) => form.setFieldValue('route', v)}
            tabs={[
              { value: 'reply', label: 'Reply' },
              { value: 'ask', label: 'Ask me first' },
              { value: 'team', label: 'Send to team' },
            ]}
            className="self-start"
          />
          {values.route !== 'reply' && (
            <p className="text-xs text-muted-foreground">
              {values.route === 'ask'
                ? 'The reply waits on Today for you to edit and send.'
                : 'No reply. Your team sees the comment in the bell and the morning brief.'}
            </p>
          )}
        </div>

        {values.route !== 'team' && (
          <>
            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium">Private message</span>
              <ViewTabs
                label="Message"
                value={values.replyMode}
                onChange={(v) => form.setFieldValue('replyMode', v)}
                tabs={[
                  { value: 'template', label: 'Fixed message' },
                  { value: 'ai', label: 'Let the AI write it' },
                ]}
                className="self-start"
              />
              {values.replyMode === 'template' ? (
                <>
                  <form.Field name="message">
                    {(field) => {
                      const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                      return (
                        <Field data-invalid={invalid}>
                          <Textarea
                            aria-label="Private message"
                            className="min-h-24"
                            maxLength={1000}
                            value={field.state.value}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                            aria-invalid={invalid}
                          />
                          {invalid && <FieldError errors={field.state.meta.errors} />}
                        </Field>
                      )
                    }}
                  </form.Field>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    Insert:
                    {PLACEHOLDERS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() =>
                          form.setFieldValue('message', (m) => `${m}${m.endsWith(' ') || !m ? '' : ' '}${p}`)
                        }
                        className="rounded-full border px-2 py-0.5 font-mono text-[11px] hover:bg-accent hover:text-foreground"
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <p className="rounded-lg bg-muted px-3 py-2 text-[13px] whitespace-pre-wrap text-foreground">
                    {fillCommentMessage(values.message, sample) || ' '}
                  </p>
                </>
              ) : (
                <p className="rounded-lg bg-muted px-3 py-2.5 text-[13px] text-foreground">
                  The assistant reads the comment and answers it in a short DM, using the product above, your catalogue,
                  knowledge and AI settings, in the customer’s language.
                </p>
              )}
            </div>

            <form.Field name="publicReply">
              {(field) => (
                <>
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldLabel htmlFor="cr-public">Also reply publicly</FieldLabel>
                      <FieldDescription>Shows others you answered, and brings more comments.</FieldDescription>
                    </FieldContent>
                    <Switch
                      id="cr-public"
                      checked={field.state.value !== null}
                      onCheckedChange={(on) => field.handleChange(on ? 'Sent you a DM 📩' : null)}
                    />
                  </Field>
                  {field.state.value !== null && (
                    <Input
                      aria-label="Public reply"
                      maxLength={300}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                  )}
                </>
              )}
            </form.Field>
          </>
        )}

        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>{rule ? 'Save' : 'Create rule'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
