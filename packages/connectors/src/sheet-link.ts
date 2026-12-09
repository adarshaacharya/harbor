import { sheetCsvUrl } from '@harbor/shared'
import { ConnectorProblem } from './errors.ts'
import { fetchPublic } from './net.ts'

const MAX_SHEET_BYTES = 5 * 1024 * 1024
const NOT_SHARED = 'The sheet isn’t shared. In Google Sheets, choose Share → Anyone with the link → Viewer.'

/** Reads a pasted sheet link as CSV text (read-only: no Google sign-in), with errors that say what to change. */
export async function fetchSheetLink(link: string) {
  let csvUrl: string
  try {
    csvUrl = sheetCsvUrl(link)
  } catch {
    throw new ConnectorProblem('That is not a valid link.')
  }
  let got: Awaited<ReturnType<typeof fetchPublic>>
  try {
    got = await fetchPublic(csvUrl, MAX_SHEET_BYTES, 'text/csv,text/plain,*/*')
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    throw new ConnectorProblem(
      /timeout|aborted/i.test(message)
        ? 'The sheet took too long to answer. Try again.'
        : message || 'Could not open the link.',
    )
  }
  const { res, url, bytes } = got
  // A private Google sheet sends you to sign in instead of the data.
  const type = res.headers.get('content-type') ?? ''
  if (url.hostname === 'accounts.google.com' || (res.ok && /text\/html/.test(type)))
    throw new ConnectorProblem(NOT_SHARED)
  if (res.status === 404) throw new ConnectorProblem('No sheet at that link. Copy it again from the address bar.')
  if (res.status === 401 || res.status === 403) throw new ConnectorProblem(NOT_SHARED)
  if (!res.ok) throw new ConnectorProblem(`The sheet couldn’t be read (error ${res.status}). Try again later.`)
  if (!bytes) throw new ConnectorProblem('The sheet is too big (over 5 MB).')
  return new TextDecoder().decode(bytes)
}
