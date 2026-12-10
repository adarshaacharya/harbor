import { MAX_PRODUCT_IMAGES, MAX_UPLOAD_BYTES, UPLOAD_TYPES } from '@harbor/shared'
import { ImagePlus, Star, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Spinner } from '@/components/ui/spinner'
import { uploadImage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ProductThumb } from './product-thumb'

/** Product photos: a large cover and smaller extras. Uploads as soon as files are picked. */
export function PhotoPicker({
  name,
  value,
  onChange,
}: {
  name: string
  value: string[]
  onChange: (images: string[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(0)
  const [cover, ...rest] = value
  const full = value.length >= MAX_PRODUCT_IMAGES

  async function add(files: FileList | null) {
    if (!files) return
    const picked = [...files].slice(0, MAX_PRODUCT_IMAGES - value.length)
    const added: string[] = []
    setUploading(picked.length)
    for (const file of picked) {
      if (!UPLOAD_TYPES.includes(file.type as (typeof UPLOAD_TYPES)[number])) {
        toast.error(`${file.name}: use a JPG, PNG, WebP or GIF image`)
      } else if (file.size > MAX_UPLOAD_BYTES) {
        toast.error(`${file.name} is over 5 MB`)
      } else {
        try {
          added.push((await uploadImage(file)).path)
        } catch (err) {
          toast.error(`${file.name}: ${err instanceof Error ? err.message : 'upload failed'}`)
        }
      }
      setUploading((n) => n - 1)
    }
    if (added.length) onChange([...value, ...added])
    if (input.current) input.current.value = ''
  }

  const remove = (path: string) => onChange(value.filter((p) => p !== path))
  const makeCover = (path: string) => onChange([path, ...value.filter((p) => p !== path)])

  return (
    <div className="flex flex-col gap-2">
      <span className="font-medium text-foreground">Photos</span>
      {/* Empty on a phone, a short strip, so the name is still in view. */}
      <div className={cn('group relative aspect-square', !cover && 'max-md:aspect-[3/1]')}>
        {cover ? (
          <>
            <ProductThumb name={name} src={cover} className="size-full rounded-[10px]" />
            <button
              type="button"
              onClick={() => remove(cover)}
              aria-label="Remove cover photo"
              className="absolute end-2 top-2 flex size-7 items-center justify-center rounded-md bg-background/90 text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            >
              <X className="size-3.5" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex size-full flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-input text-muted-foreground transition-colors hover:bg-accent"
          >
            {uploading ? <Spinner /> : <ImagePlus className="size-5" />}
            <span className="text-xs">Add a cover photo</span>
          </button>
        )}
        {cover && (
          <span className="absolute start-2 bottom-2 rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            cover photo
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {rest.map((path) => (
          <div key={path} className="group relative aspect-square">
            <ProductThumb name={name} src={path} className="size-full rounded-lg" />
            <div className="absolute inset-0 flex items-start justify-between p-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => makeCover(path)}
                aria-label="Use as cover photo"
                className="flex size-6 items-center justify-center rounded bg-background/90 text-muted-foreground"
              >
                <Star className="size-3" />
              </button>
              <button
                type="button"
                onClick={() => remove(path)}
                aria-label="Remove photo"
                className="flex size-6 items-center justify-center rounded bg-background/90 text-muted-foreground"
              >
                <X className="size-3" />
              </button>
            </div>
          </div>
        ))}
        {cover && !full && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            aria-label="Add photos"
            className={cn(
              'flex aspect-square items-center justify-center rounded-lg border border-dashed border-input text-muted-foreground transition-colors hover:bg-accent',
            )}
          >
            {uploading ? <Spinner /> : <ImagePlus className="size-4" />}
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept={UPLOAD_TYPES.join(',')}
        multiple
        hidden
        onChange={(e) => void add(e.target.files)}
      />
      <span className="text-xs text-muted-foreground">
        The first photo is the cover. JPG, PNG or WebP, up to 5 MB each.
      </span>
    </div>
  )
}
