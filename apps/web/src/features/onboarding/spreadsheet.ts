import { MAX_IMPORT_PRODUCTS, readProducts as read } from '@omni/shared'

export type { SheetResult } from '@omni/shared'

/** Reads a products file for setup's "Add products". */
export const readProducts = (text: string) => read(text, MAX_IMPORT_PRODUCTS)

/** A sample sheet to fill in: setup's file import and the Google Sheets connector both read this layout. */
export const TEMPLATE_CSV = [
  'name,size,price,stock,sku,description,photo',
  'Cotton Kurta,M,2400,5,KUR-M,Handmade cotton kurta,https://example.com/kurta.jpg',
  'Cotton Kurta,L,2400,3,KUR-L,,',
  'Pashmina Shawl,,6500,2,,Pure pashmina,',
].join('\n')

/** Saves the sample sheet as products.csv. */
export function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: 'text/csv' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: 'products.csv' })
  a.click()
  URL.revokeObjectURL(url)
}
