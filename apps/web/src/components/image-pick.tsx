import { MAX_UPLOAD_BYTES } from '@harbor/shared'
import { useMutation } from '@tanstack/react-query'
import { ImagePlus } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { uploadImage } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * One picture (a shop logo, a profile photo): click or drop an image, see it right away, change or remove it.
 * `upload` stores the file and returns its path; before sign-in it can just keep the file and return a preview.
 */
export function ImagePick({
  value,
  onChange,
  disabled,
  round,
  label = 'Upload',
  upload = async (file) => (await uploadImage(file)).path,
}: {
  value: string | null
  onChange: (path: string | null) => void
  disabled?: boolean
  round?: boolean
  label?: string
  upload?: (file: File) => Promise<string>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const store = useMutation({
    mutationFn: upload,
    onSuccess: onChange,
    onError: (err) => setProblem(err.message),
  })

  function take(file: File | undefined) {
    if (!file) return
    setProblem(null)
    if (!file.type.startsWith('image/')) return setProblem('Use a JPG, PNG or WebP image')
    if (file.size > MAX_UPLOAD_BYTES) return setProblem('Images can be up to 5 MB')
    store.mutate(file)
  }

  return (
    <div className="flex items-center gap-4">
      <button
        type="button"
        disabled={disabled || store.isPending}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          take(e.dataTransfer.files[0])
        }}
        aria-label={value ? 'Change picture' : label}
        className={cn(
          'relative flex size-18 shrink-0 items-center justify-center overflow-hidden border bg-muted/40 text-muted-foreground transition-colors',
          'hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
          round ? 'rounded-full' : 'rounded-2xl',
          !value && 'border-dashed',
          dragging && 'border-primary bg-primary/5 text-primary',
        )}
      >
        {value ? <img src={value} alt="" className="size-full object-cover" /> : <ImagePlus className="size-5" />}
        {store.isPending && (
          <span className="absolute inset-0 flex items-center justify-center bg-background/70">
            <Spinner />
          </span>
        )}
      </button>
      <div className="flex flex-col gap-1.5">
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || store.isPending}
            onClick={() => input.current?.click()}
          >
            {value ? 'Change' : label}
          </Button>
          {value && (
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onChange(null)}>
              Remove
            </Button>
          )}
        </div>
        <span className={cn('text-sm', problem ? 'text-destructive' : 'text-muted-foreground')}>
          {problem ?? 'Square works best. Up to 5 MB.'}
        </span>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          take(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </div>
  )
}
