import { type catalogSources, decryptSecret } from '@harbor/db'
import { MAX_SYNC_PRODUCTS, parseCsv, readProductRows, type SheetPreview } from '@harbor/shared'
import { ConnectorProblem } from '../errors.ts'
import { fetchSheetLink } from '../sheet-link.ts'
import { getSpreadsheet, readTab } from './api.ts'
import { googleAccessToken } from './auth.ts'

type Source = Pick<
  typeof catalogSources.$inferSelect,
  'id' | 'kind' | 'credentialsEncrypted' | 'externalId' | 'tab' | 'title'
>

/**
 * The products tab's rows: the saved tab, or the first one if it was renamed or none was chosen. A pasted link reads
 * the tab in the link.
 */
export async function readSourceRows(source: Source, pick?: { spreadsheetId: string; tab?: string }) {
  if (source.kind === 'sheet_link' && !pick) {
    const rows = parseCsv(await fetchSheetLink(decryptSecret(source.credentialsEncrypted)))
    return { title: source.title ?? 'Sheet', tabs: [], tab: '', rows }
  }
  const id = pick?.spreadsheetId ?? source.externalId
  if (!id) throw new ConnectorProblem('Pick a sheet first.')
  const token = await googleAccessToken(source)
  const sheet = await getSpreadsheet(token, id)
  const wanted = pick ? pick.tab : source.tab
  const tab = wanted && sheet.tabs.includes(wanted) ? wanted : sheet.tabs[0]
  if (!tab) throw new ConnectorProblem('The sheet has no tabs.')
  return { title: sheet.title, tabs: sheet.tabs, tab, rows: await readTab(token, id, tab) }
}

/** What a pasted link holds, before using it: nothing is saved. */
export async function previewSheetLink(link: string) {
  return toPreview({ title: 'Sheet', tabs: [], tab: '', rows: parseCsv(await fetchSheetLink(link)) })
}

/** What a picked sheet holds, before using it: nothing is saved. */
export async function previewGoogleSheet(source: Source, pick: { spreadsheetId: string; tab?: string }) {
  return toPreview(await readSourceRows(source, pick))
}

function toPreview({ title, tabs, tab, rows }: { title: string; tabs: string[]; tab: string; rows: string[][] }) {
  const read = readProductRows(rows, MAX_SYNC_PRODUCTS)
  return {
    title,
    tabs,
    tab,
    products: read.products.length,
    variants: read.products.reduce((n, p) => n + p.variants.length, 0),
    found: read.found,
    sample: read.products.slice(0, 5),
    skipped: read.skipped.slice(0, 20),
    error: read.error ?? null,
  } satisfies SheetPreview
}
