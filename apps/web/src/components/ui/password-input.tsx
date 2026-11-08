import { Eye, EyeOff } from 'lucide-react'
import { type ComponentProps, useState } from 'react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'

/** A password or secret field with a show/hide button. Use it wherever a password, key or token is typed. */
export function PasswordInput({ className, disabled, ...props }: Omit<ComponentProps<typeof InputGroupInput>, 'type'>) {
  const [shown, setShown] = useState(false)
  return (
    // A little taller than other fields: long keys are easier to paste and check.
    <InputGroup className={cn('h-10', className)} data-disabled={disabled}>
      <InputGroupInput type={shown ? 'text' : 'password'} disabled={disabled} spellCheck={false} {...props} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-xs"
          disabled={disabled}
          aria-label={shown ? 'Hide' : 'Show'}
          aria-pressed={shown}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? <EyeOff /> : <Eye />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}
