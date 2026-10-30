import { ConnectorProblem } from '../errors.ts'

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets'

/** A tab name as an A1 range, quoted so names with spaces or quotes work. */
const range = (tab: string, cells = '') => `'${tab.replace(/'/g, "''")}'${cells ? `!${cells}` : ''}`

/** 0 → A, 26 → AA. */
export const columnLetter = (index: number): string =>
  index < 26 ? String.fromCharCode(65 + index) : columnLetter(Math.floor(index / 26) - 1) + columnLetter(index % 26)

async function call<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers },
    signal: AbortSignal.timeout(30_000),
  })
  if (res.status === 404 || res.status === 403) {
    throw new ConnectorProblem('The sheet was deleted, or this app can no longer open it. Pick the sheet again.')
  }
  if (res.status === 429) throw new ConnectorProblem('Google is busy right now. It will try again soon.')
  if (!res.ok) throw new Error(`Google Sheets ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return (await res.json()) as T
}

/** The spreadsheet's title and its tabs, in order. */
export async function getSpreadsheet(token: string, id: string) {
  const data = await call<{ properties: { title: string }; sheets: { properties: { title: string } }[] }>(
    token,
    `${encodeURIComponent(id)}?fields=properties.title,sheets.properties.title`,
  )
  return { title: data.properties.title, tabs: data.sheets.map((s) => s.properties.title) }
}

/** Every filled cell of a tab, as text the way the sheet shows it ("Rs 2,400"). */
export async function readTab(token: string, id: string, tab: string) {
  const data = await call<{ values?: string[][] }>(
    token,
    `${encodeURIComponent(id)}/values/${encodeURIComponent(range(tab))}?valueRenderOption=FORMATTED_VALUE`,
  )
  return data.values ?? []
}

/** Writes cells, e.g. [{ cells: 'D5', values: [[3]] }], as if typed (numbers stay numbers). */
export async function writeCells(
  token: string,
  id: string,
  tab: string,
  data: { cells: string; values: unknown[][] }[],
) {
  if (data.length === 0) return
  await call(token, `${encodeURIComponent(id)}/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: data.map((d) => ({ range: range(tab, d.cells), values: d.values })),
    }),
  })
}

export async function appendRows(token: string, id: string, tab: string, rows: unknown[][]) {
  await call(
    token,
    `${encodeURIComponent(id)}/values/${encodeURIComponent(range(tab, 'A1'))}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: rows }) },
  )
}

export async function addTab(token: string, id: string, title: string) {
  await call(token, `${encodeURIComponent(id)}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] }),
  })
}
