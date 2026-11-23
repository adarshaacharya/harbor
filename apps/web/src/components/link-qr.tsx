import { Download } from 'lucide-react'
import { renderSVG } from 'uqr'
import { Button } from '@/components/ui/button'
import { DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/** A link as a QR code for a flyer, a shop counter or a parcel, with a PNG to download. Goes in a dialog. */
export function LinkQr({ name, url }: { name: string; url: string }) {
  const svg = renderSVG(url, { border: 2, pixelSize: 12 })
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  // A PNG prints and shares anywhere; drawn from the SVG at a size that stays sharp on paper.
  const download = () => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = 1024
      canvas.height = 1024
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(img, 0, 0, 1024, 1024)
      const a = document.createElement('a')
      a.href = canvas.toDataURL('image/png')
      a.download = `${name.replace(/[^\w-]+/g, '-').toLowerCase()}-qr.png`
      a.click()
    }
    img.src = src
  }
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <DialogHeader>
        <DialogTitle className="text-[15px]">{name}</DialogTitle>
      </DialogHeader>
      <img src={src} alt={`QR code for ${name}`} className="mx-auto aspect-square w-56 [image-rendering:pixelated]" />
      <DialogFooter>
        <Button size="sm" onClick={download}>
          <Download data-icon="inline-start" />
          Download
        </Button>
      </DialogFooter>
    </div>
  )
}
