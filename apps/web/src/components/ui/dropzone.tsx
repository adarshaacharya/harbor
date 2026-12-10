import { FileUp } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { type Accept, ErrorCode, type FileRejection, useDropzone } from 'react-dropzone'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

export type { Accept }

/** The owner's words for why a file was turned away. */
function why(rejection: FileRejection | undefined, accept: Accept) {
  const code = rejection?.errors[0]?.code
  if (code === ErrorCode.FileTooLarge) return 'That file is too big'
  if (code === ErrorCode.TooManyFiles) return 'One file at a time'
  const first = Object.values(accept).flat()[0]
  return first ? `That’s not a ${first} file` : 'That file can’t be used here'
}

/**
 * Any area a file can be dropped on, as a shortcut: no click, no picker. While a file is held over it, `overlay` covers
 * it. A file of the wrong kind goes to `onReject` with the owner's words.
 */
export function DropArea({
  accept,
  maxBytes,
  onFile,
  onReject,
  overlay,
  children,
  className,
}: {
  accept: Accept
  maxBytes?: number
  onFile: (file: File) => void
  onReject: (problem: string) => void
  overlay: ReactNode
  children: ReactNode
  className?: string
}) {
  const { getRootProps, isDragActive } = useDropzone({
    accept,
    maxSize: maxBytes,
    multiple: false,
    noClick: true,
    noKeyboard: true,
    onDrop: ([file], rejected) => (file ? onFile(file) : onReject(why(rejected[0], accept))),
  })
  return (
    <div {...getRootProps({ className: cn('relative', className) })}>
      {children}
      {isDragActive && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-xl border-[1.5px] border-dashed border-foreground/30 bg-background/85 text-[13px]">
          <span className="font-medium text-foreground">{overlay}</span>
        </div>
      )}
    </div>
  )
}

/**
 * A box to drop one file on, or click to choose it (react-dropzone). It only hands the file over; whatever reads it
 * shows what's in it before anything is added.
 */
export function Dropzone({
  accept,
  maxBytes,
  onFile,
  busy,
  label,
  title,
  hint,
  className,
}: {
  /** Types and their extensions, e.g. `{ 'application/zip': ['.zip'] }`. */
  accept: Accept
  maxBytes?: number
  onFile: (file: File) => void
  /** Reading the file: the box waits. */
  busy?: boolean
  /** The file input's name, e.g. "Skill file". */
  label: string
  title: ReactNode
  hint?: ReactNode
  className?: string
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const { getRootProps, getInputProps, isDragActive, isDragReject } = useDropzone({
    accept,
    maxSize: maxBytes,
    multiple: false,
    disabled: busy,
    onDrop: ([file], rejected) => {
      if (!file) return setProblem(why(rejected[0], accept))
      setProblem(null)
      onFile(file)
    },
  })
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div
        {...getRootProps({
          'aria-busy': busy,
          className: cn(
            'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[10px] border-[1.5px] border-dashed px-6 py-10 text-center transition-colors outline-none',
            'hover:border-foreground/25 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring',
            isDragActive && 'border-foreground/40 bg-accent/60',
            isDragReject && 'border-destructive/60 bg-destructive/5',
            busy && 'pointer-events-none opacity-70',
          ),
        })}
      >
        <input {...getInputProps({ 'aria-label': label })} />
        <span className="flex size-9 items-center justify-center rounded-[10px] border bg-background text-muted-foreground">
          {busy ? <Spinner /> : <FileUp className="size-4" />}
        </span>
        <span className="font-medium text-foreground">
          {busy ? 'Reading…' : isDragReject ? why(undefined, accept) : isDragActive ? 'Drop it here' : title}
        </span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}
