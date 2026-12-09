import { createFormHook, createFormHookContexts, useStore } from '@tanstack/react-form'
import type { ComponentProps, ReactNode } from 'react'
import { z } from 'zod'
import { MarkdownEditor } from '@/components/markdown-editor'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

/**
 * Forms are TanStack Form with the zod schemas the server validates with (from @harbor/shared), so the
 * browser checks exactly what the API checks. Fields below wire a shadcn Field to the form: label, hint,
 * and the error under the field once it has been left or the form submitted.
 *
 *   const form = useAppForm({ defaultValues, validators: { onChange: schema }, onSubmit: ({ value }) => … })
 *   <form.AppField name="email">{(f) => <f.TextField label="Email" type="email" />}</form.AppField>
 */
export const { fieldContext, formContext, useFieldContext, useFormContext } = createFormHookContexts()

// zod's built-in wording ("Too small: expected string to have >=1 characters") is for developers. Rules
// with their own message keep it; the rest read like this.
z.config({
  customError: (issue) => {
    if (issue.code === 'too_small' && issue.origin === 'string') {
      return Number(issue.minimum) <= 1 ? 'Fill this in' : `At least ${issue.minimum} characters`
    }
    if (issue.code === 'too_big' && issue.origin === 'string') return `At most ${issue.maximum} characters`
    if (issue.code === 'too_small' && issue.origin === 'number') return `Must be ${issue.minimum} or more`
    if (issue.code === 'too_big' && issue.origin === 'number') return `Must be ${issue.maximum} or less`
    if (issue.code === 'too_small' && issue.origin === 'array') return 'Add at least one'
    if (issue.code === 'invalid_format' && issue.format === 'email') return 'Enter a valid email address'
    if (issue.code === 'invalid_format' && issue.format === 'url')
      return 'Enter a full web address, starting with https://'
    if (issue.code === 'invalid_type' && issue.expected === 'number') return 'Enter a number'
    return undefined
  },
})

/** Errors show once a field was left or a submit was tried, not while someone is still typing. */
function useFieldError() {
  const field = useFieldContext<unknown>()
  const submitted = useStore(field.form.store, (s) => s.submissionAttempts > 0)
  const { errors, isBlurred, isValid } = field.state.meta
  const invalid = (isBlurred || submitted) && !isValid
  return { field, invalid, errors: errors as ({ message?: string } | undefined)[] }
}

type Common = { label: ReactNode; description?: ReactNode; className?: string }

function TextField({
  label,
  description,
  className,
  ...input
}: Common & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onBlur' | 'name' | 'id'>) {
  const { field, invalid, errors } = useFieldError()
  const value = field.state.value as string | number | undefined
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <Input
        id={field.name}
        name={field.name}
        value={value ?? ''}
        onBlur={field.handleBlur}
        onChange={(e) =>
          field.handleChange(
            input.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value,
          )
        }
        aria-invalid={invalid}
        {...input}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  )
}

/** A password, key or token, with a show/hide button. */
function PasswordField({
  label,
  description,
  className,
  ...input
}: Common & Omit<ComponentProps<typeof PasswordInput>, 'value' | 'onChange' | 'onBlur' | 'name' | 'id'>) {
  const { field, invalid, errors } = useFieldError()
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <PasswordInput
        id={field.name}
        name={field.name}
        value={(field.state.value as string | undefined) ?? ''}
        onBlur={field.handleBlur}
        onChange={(e) => field.handleChange(e.target.value)}
        aria-invalid={invalid}
        {...input}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  )
}

function TextareaField({
  label,
  description,
  className,
  ...textarea
}: Common & Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange' | 'onBlur' | 'name' | 'id'>) {
  const { field, invalid, errors } = useFieldError()
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <Textarea
        id={field.name}
        name={field.name}
        value={(field.state.value as string | undefined) ?? ''}
        onBlur={field.handleBlur}
        onChange={(e) => field.handleChange(e.target.value)}
        aria-invalid={invalid}
        {...textarea}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  )
}

/** A Markdown box (bold, italic, lists) for instructions the AI reads. */
function MarkdownField({
  label,
  description,
  className,
  placeholder,
  minRows,
  disabled,
}: Common & { placeholder?: string; minRows?: number; disabled?: boolean }) {
  const { field, invalid, errors } = useFieldError()
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <MarkdownEditor
        id={field.name}
        value={(field.state.value as string | undefined) ?? ''}
        onChange={(markdown) => field.handleChange(markdown)}
        onBlur={field.handleBlur}
        placeholder={placeholder}
        minRows={minRows}
        invalid={invalid}
        disabled={disabled}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  )
}

function SelectField({
  label,
  description,
  className,
  options,
  placeholder,
  disabled,
}: Common & { options: readonly { value: string; label: ReactNode }[]; placeholder?: string; disabled?: boolean }) {
  const { field, invalid, errors } = useFieldError()
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <Select
        name={field.name}
        value={(field.state.value as string | undefined) ?? ''}
        onValueChange={(value) => {
          field.handleChange(value)
          field.handleBlur()
        }}
        disabled={disabled}
      >
        <SelectTrigger id={field.name} aria-invalid={invalid} className="w-full">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  )
}

function SwitchField({ label, description, className, disabled }: Common & { disabled?: boolean }) {
  const { field, invalid, errors } = useFieldError()
  return (
    <Field orientation="horizontal" data-invalid={invalid} className={className}>
      <FieldContent>
        <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
        {description && <FieldDescription>{description}</FieldDescription>}
        {invalid && <FieldError errors={errors} />}
      </FieldContent>
      <Switch
        id={field.name}
        name={field.name}
        checked={Boolean(field.state.value)}
        onCheckedChange={(checked) => field.handleChange(checked)}
        disabled={disabled}
        aria-invalid={invalid}
      />
    </Field>
  )
}

/** Disabled while saving, with a spinner. */
function SubmitButton({ children, ...button }: Omit<ComponentProps<typeof Button>, 'type'>) {
  const form = useFormContext()
  const submitting = useStore(form.store, (s) => s.isSubmitting)
  return (
    <Button type="submit" disabled={submitting || button.disabled} {...button}>
      {submitting && <Spinner data-icon="inline-start" />}
      {children}
    </Button>
  )
}

/** What the server said when it refused the whole form (a wrong token, a taken name). */
function FormError({ error }: { error: Error | null | undefined }) {
  if (!error) return null
  return (
    <Alert variant="destructive">
      <AlertDescription>{error.message}</AlertDescription>
    </Alert>
  )
}

export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField, PasswordField, TextareaField, MarkdownField, SelectField, SwitchField },
  formComponents: { SubmitButton, FormError },
})

/**
 * Keeps the browser's own form submit from reloading the page and hands it to TanStack Form. A refused
 * save rejects here too; the mutation already shows it (FormError, toast), so it is not an uncaught error.
 */
export const submitWith = (form: { handleSubmit: () => Promise<unknown> }) => (e: { preventDefault: () => void }) => {
  e.preventDefault()
  form.handleSubmit().catch(() => {})
}
