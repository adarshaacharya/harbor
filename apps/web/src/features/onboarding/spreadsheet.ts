import { MAX_IMPORT_PRODUCTS, readProducts as read } from '@harbor/shared'

export type { SheetResult } from '@harbor/shared'

/** Reads a products file for setup's "Add products". */
export const readProducts = (text: string) => read(text, MAX_IMPORT_PRODUCTS)

/** A sample sheet to fill in: setup's file import and the Google Sheets connector both read this layout. */
export const TEMPLATE_CSV = [
  'name,size,price,stock,sku,description,photo',
  'Linen Shirt,M,35,5,LIN-M,Breathable linen shirt,https://example.com/shirt.jpg',
  'Linen Shirt,L,35,3,LIN-L,,',
  'Wool Scarf,,25,2,,Soft merino wool,',
].join('\n')

/** Saves the sample sheet as products.csv. */
export function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: 'text/csv' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: 'products.csv' })
  a.click()
  URL.revokeObjectURL(url)
}
