import { createMarketReport, getDb, getMarketReportRow, requireShopId, updateMarketReport } from '@harbor/db'
import { log } from '@harbor/log'
import type { MarketBrief } from '@harbor/shared'
import { getMastra } from '../index.ts'
import { reportTrace } from './workflow.ts'

/**
 * Starts a market trends report in the current shop and returns it at once; the run goes on in the background and
 * saves its progress on the report. `askFirst`: the owner started it, so the plan waits for their OK. A routine's
 * run goes straight on.
 */
export async function startMarketReport(input: {
  question: string
  askFirst: boolean
  startedBy?: string | null
  routineId?: string | null
}) {
  const db = getDb()
  const shopId = requireShopId()
  const report = await createMarketReport(db, input)
  const traceId = reportTrace(report.id)
  await updateMarketReport(db, report.id, { traceId })
  const run = await getMastra().getWorkflow('marketTrends').createRun({ runId: report.id, resourceId: shopId })
  // Not awaited: research takes minutes. Each step records its own failure on the report.
  run
    .start({ inputData: { reportId: report.id, shopId }, tracingOptions: { traceId } })
    .catch((err) => log.warn(`[trends] run ${report.id} stopped: ${err instanceof Error ? err.message : err}`))
  return report
}

/** The owner's answer to the plan: go (with their edits, if any) or don't. Returns false if nothing was waiting. */
export async function answerMarketPlan(reportId: string, approved: boolean, brief?: MarketBrief) {
  const report = await getMarketReportRow(getDb(), reportId)
  if (report?.status !== 'waiting') return false
  const wf = getMastra().getWorkflow('marketTrends')
  const run = await wf.createRun({ runId: reportId })
  run
    .resume({
      step: 'approve',
      resumeData: { approved, brief },
      tracingOptions: { traceId: report.traceId ?? reportTrace(reportId) },
    })
    .catch((err) => log.warn(`[trends] resume ${reportId} failed: ${err instanceof Error ? err.message : err}`))
  return true
}
