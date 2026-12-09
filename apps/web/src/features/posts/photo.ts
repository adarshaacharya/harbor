import { INSTAGRAM_RATIO } from '@harbor/shared'

/** Instagram's widest photo width; Facebook takes the same file. */
const MAX_WIDTH = 1440

/**
 * A photo ready for both apps: JPEG (all Instagram takes), at most 1,440 px wide, and cropped from the centre to a
 * shape Instagram accepts (4:5 tall to 1.91:1 wide). Files the browser can't draw are returned as they are.
 */
export async function postPhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file)
    const [min, max] = INSTAGRAM_RATIO
    const ratio = bitmap.width / bitmap.height
    const keep = Math.min(max, Math.max(min, ratio))
    // The part of the photo that fits the kept shape, centred.
    const cropW = ratio > keep ? bitmap.height * keep : bitmap.width
    const cropH = ratio > keep ? bitmap.height : bitmap.width / keep
    const scale = Math.min(1, MAX_WIDTH / cropW)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(cropW * scale)
    canvas.height = Math.round(cropH * scale)
    canvas
      .getContext('2d')
      ?.drawImage(
        bitmap,
        (bitmap.width - cropW) / 2,
        (bitmap.height - cropH) / 2,
        cropW,
        cropH,
        0,
        0,
        canvas.width,
        canvas.height,
      )
    bitmap.close()
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.88))
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file
  } catch {
    return file
  }
}
