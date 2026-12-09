import { type Db, knowledgeSources, rebuildChunks } from '@harbor/db'
import { extractText, getDocumentProxy } from 'unpdf'

export const MAX_CONTENT_CHARS = 200_000

/** Something wrong with what the owner gave (a page, a file), said in words they can act on. */
export class SourceError extends Error {}

/** The text of a file the owner uploaded: a PDF's text layer, or the file as text. */
export async function fileText(file: File) {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer())).catch(() => {
      throw new SourceError('That PDF could not be opened')
    })
    const { text } = await extractText(pdf, { mergePages: true })
    if (!text.trim()) throw new SourceError('That PDF has no text in it (scanned pages are not read yet)')
    return text
  }
  return file.text()
}

/** Saves a knowledge entry and makes its passages searchable. */
export async function saveKnowledge(db: Db, values: typeof knowledgeSources.$inferInsert) {
  const content = (values.content ?? '').slice(0, MAX_CONTENT_CHARS)
  const [row] = await db
    .insert(knowledgeSources)
    .values({ ...values, content })
    .returning()
  if (!row) throw new Error('knowledge insert failed')
  await rebuildChunks(db, row.id, content, row.title)
  return row
}
