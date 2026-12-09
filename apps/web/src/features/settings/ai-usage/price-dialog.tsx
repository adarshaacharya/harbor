import type { AiUsageModel } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'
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
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { saveModelPrice } from '@/lib/api'

const amount = z
  .string()
  .trim()
  .refine((v) => v !== '' && Number(v) >= 0 && Number(v) <= 10_000, 'Enter a price in US dollars, like 0.15')
const priceForm = z.object({ input: amount, output: amount })

/**
 * The owner's own price for a model, per million tokens: for a model the price list doesn't know (a local or
 * custom one), or one their provider charges differently. It applies to past calls too.
 */
export function PriceDialog({ model, onClose }: { model: AiUsageModel | null; onClose: () => void }) {
  return (
    <Dialog open={model !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">{model && <PriceForm model={model} onDone={onClose} />}</DialogContent>
    </Dialog>
  )
}

function PriceForm({ model, onDone }: { model: AiUsageModel; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: saveModelPrice,
    onSuccess: (_, body) => {
      toast.success(body.price ? 'Price saved' : 'Using the price list again')
      void queryClient.invalidateQueries({ queryKey: ['ai-usage'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      input: model.price ? String(model.price.input) : '',
      output: model.price ? String(model.price.output) : '',
    },
    validators: { onChange: priceForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        provider: model.provider,
        model: model.model,
        price: { input: Number(value.input), output: Number(value.output) },
      }),
  })
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>Price for {model.model}</DialogTitle>
          <DialogDescription>
            {model.unpriced > 0 && !model.price
              ? 'The price list doesn’t know this model. '
              : 'Your price replaces the price list’s. '}
            Copy it from your provider’s pricing page; it applies to past calls too.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {(['input', 'output'] as const).map((side) => (
            <form.Field key={side} name={side}>
              {(field) => {
                const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                return (
                  <Field data-invalid={invalid}>
                    <FieldLabel htmlFor={`price-${side}`}>{side === 'input' ? 'Input' : 'Output'}</FieldLabel>
                    <InputGroup>
                      <InputGroupAddon>
                        <InputGroupText>$</InputGroupText>
                      </InputGroupAddon>
                      <InputGroupInput
                        id={`price-${side}`}
                        inputMode="decimal"
                        placeholder={side === 'input' ? '0.15' : '0.60'}
                        aria-invalid={invalid}
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value.replace(/[^0-9.]/g, ''))}
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupText>/ 1M</InputGroupText>
                      </InputGroupAddon>
                    </InputGroup>
                    {invalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )
              }}
            </form.Field>
          ))}
        </div>
        <form.FormError error={save.error} />
        <DialogFooter className="gap-2">
          {model.price && (
            <Button
              type="button"
              variant="ghost"
              className="sm:me-auto"
              disabled={save.isPending}
              onClick={() => save.mutate({ provider: model.provider, model: model.model, price: null })}
            >
              Use the price list
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>Save</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
