/** Background jobs: they run only in their own shop, within the shop's limits, and the owner hears when one ends. */
import { RequestContext } from '@mastra/core/request-context'
import { and, eq, getDb, notifications, sql } from '@omni/db'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { devShopId, inDevShop } from './shop.ts'

// Through the package entry first: the agents import each other.
const { getMastra } = await import('../src/index.ts')
const {
  JOB_AGENT_ID,
  JOB_MAX_STEPS,
  JOBS_PER_SHOP,
  JobShopGuard,
  jobEnded,
  jobReport,
  jobResult,
  jobSteps,
  jobStep,
  jobTitle,
  startJob,
} = await import('../src/agents/shop-job.ts')

const contextWith = (values: Record<string, unknown>) => {
  const rc = new RequestContext()
  for (const [k, v] of Object.entries(values)) rc.set(k, v)
  return rc
}

/** Runs the guard as Mastra would before a step; returns why it stopped, or null. */
function guard(requestContext: RequestContext) {
  let stopped: string | null = null
  new JobShopGuard().processInputStep({
    requestContext,
    abort: (reason?: string) => {
      stopped = reason ?? 'stopped'
      throw new Error(stopped)
    },
  } as never)
  return stopped
}

describe('the shop guard', () => {
  it('lets a step run in the job’s own shop', () =>
    inDevShop(async () => {
      const shopId = await devShopId()
      expect(guard(contextWith({ shopId }))).toBeNull()
    }))

  it('stops a job outside any shop, and in another shop', async () => {
    const shopId = await devShopId()
    expect(() => guard(contextWith({ shopId }))).toThrow(/lost its shop/)
    await inDevShop(async () => {
      expect(() => guard(contextWith({ shopId: '00000000-0000-0000-0000-000000000000' }))).toThrow(/lost its shop/)
      expect(() => guard(contextWith({}))).toThrow(/lost its shop/)
    })
  })
})

it('keeps the assistant’s memory notes out of a job’s reach', () =>
  inDevShop(async () => {
    const shopId = await devShopId()
    const out = new JobShopGuard().processInputStep({
      requestContext: contextWith({ shopId }),
      abort: () => {
        throw new Error('stopped')
      },
      tools: { queryShopData: {}, updateWorkingMemory: {} },
    } as never) as { tools?: Record<string, unknown> } | undefined
    expect(Object.keys(out?.tools ?? {})).toEqual(['queryShopData'])
  }))

describe('starting a job', () => {
  afterEach(() => vi.restoreAllMocks())
  const start = (requestContext = new RequestContext()) =>
    startJob({ primitiveId: JOB_AGENT_ID, requestContext } as never)

  it('leaves other delegations alone', async () => {
    expect(await startJob({ primitiveId: 'something-else', requestContext: new RequestContext() } as never)).toEqual({
      proceed: true,
    })
  })

  it('refuses outside a shop', async () => {
    expect((await start()).proceed).toBe(false)
  })

  it('gives the job its shop and step budget', () =>
    inDevShop(async () => {
      const requestContext = new RequestContext()
      const result = await start(requestContext)
      expect(result).toMatchObject({ proceed: true, modifiedMaxSteps: JOB_MAX_STEPS })
      expect(requestContext.get('shopId')).toBe(await devShopId())
    }))

  it(`refuses a job when the shop already runs ${JOBS_PER_SHOP}`, () =>
    inDevShop(async () => {
      const shopId = await devShopId()
      const manager = getMastra().backgroundTaskManager
      if (!manager) throw new Error('Background tasks are off')
      const running = { toolName: 'agent-shopJob', resourceId: `shop:${shopId}:agent:assistant` }
      vi.spyOn(manager, 'listTasks').mockResolvedValue({
        tasks: Array.from({ length: JOBS_PER_SHOP }, () => running),
        total: JOBS_PER_SHOP,
      } as never)
      const result = await start()
      expect(result.proceed).toBe(false)
      expect(result.rejectionReason).toMatch(/already running/)
    }))
})

it('tells the owner a job ended, with a link to its chat', () =>
  inDevShop(async () => {
    const db = getDb()
    const shopId = await devShopId()
    const { rows } = await db.execute<{ id: string }>(
      sql`select u.id from members m join users u on u.id = m.user_id where m.organization_id = ${shopId} limit 1`,
    )
    const userId = rows[0]?.id
    if (!userId) throw new Error('The dev shop needs a member')
    const memory = await getMastra().getAgentById('shop-assistant').getMemory()
    const threadId = `test-job-${Date.now()}`
    await memory?.createThread({
      threadId,
      resourceId: `shop:${shopId}:agent:assistant`,
      metadata: { kind: 'app', shopId, userId, agentKey: 'assistant', chatId: 'chat-123' },
    })
    try {
      await jobEnded({
        toolName: 'agent-shopJob',
        threadId,
        status: 'completed',
        args: { prompt: 'Check every product for missing sizes' },
        result: { text: '12 products have no sizes. Saved out/missing-sizes.csv.' },
      } as never)
      const [item] = await db
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.chatId, 'chat-123')))
      expect(item?.kind).toBe('job')
      expect(item?.body).toContain('Job done: Check every product')
      expect(item?.body).toContain('12 products have no sizes')
    } finally {
      await db.delete(notifications).where(eq(notifications.chatId, 'chat-123'))
      await memory?.deleteThread(threadId)
    }
  }))

describe('a job on its card', () => {
  it('is named by the first line of its handoff', () => {
    expect(jobTitle({ prompt: 'Products missing sizes\nGo through every active product…' })).toBe(
      'Products missing sizes',
    )
    expect(jobTitle({ prompt: 'Task: Review every product' })).toBe('Review every product')
    expect(jobTitle({})).toBe('Background job')
  })

  it('shows each tool the helper calls as a step', () => {
    const event = {
      type: 'background-task-output',
      payload: {
        toolCallId: 'call-1',
        payload: {
          type: 'tool-output',
          payload: { output: { type: 'tool-call', payload: { toolName: 'queryShopData' } } },
        },
      },
    }
    expect(jobStep(event)).toEqual({ toolCallId: 'call-1', tool: 'queryShopData' })
    expect(jobStep({ type: 'background-task-running', payload: {} })).toBeNull()
  })

  it('shows the result and report the helper gave report_job, not the narration before them', () => {
    const task = {
      result: {
        text: "I'll start by exploring the data.\n\nFound it. Saving the CSV.",
        subAgentToolResults: [
          { toolName: 'queryShopData', toolCallId: 'a' },
          {
            toolName: 'report_job',
            toolCallId: 'b',
            args: { result: '12 of 18 products have no sizes', report: 'Checked 18 active products…' },
          },
        ],
      },
    } as never
    expect(jobResult(task)).toBe('12 of 18 products have no sizes')
    expect(jobReport(task)).toBe('Checked 18 active products…')
    expect(jobSteps(task)).toBe(1)
  })

  it('falls back to what the helper wrote when it never reported', () => {
    const task = { result: { text: '**3 customers ordered twice**\nMore below.' } } as never
    expect(jobResult(task)).toBe('3 customers ordered twice')
  })
})
