import { expect, test } from '@playwright/test'

/**
 * The comment inbox (Buffer's, Sprout's): comments on the shop's posts with what the rules did, and a teammate's own
 * public reply or hide. Meta isn't reachable in tests, so the list and the two actions are mocked; the real
 * endpoints are checked for refusing an unknown comment.
 */
test('a comment can be replied to and hidden from Posts', async ({ page }) => {
  const comment = {
    id: '11111111-1111-4111-8111-111111111111',
    channel: 'instagram',
    postId: 'p1',
    fromName: 'Asha',
    text: 'scam!! dont buy',
    ruleName: null,
    dmStatus: 'skipped',
    dmError: null,
    conversationId: null,
    hidden: false,
    reply: null as string | null,
    createdAt: new Date().toISOString(),
  }
  const done: string[] = []
  await page.route('**/api/comments', (route) => route.fulfill({ json: [comment] }))
  await page.route(`**/api/comments/${comment.id}/reply`, (route) => {
    comment.reply = (route.request().postDataJSON() as { text: string }).text
    done.push('reply')
    return route.fulfill({ json: { ok: true } })
  })
  await page.route(`**/api/comments/${comment.id}/hide`, (route) => {
    comment.hidden = (route.request().postDataJSON() as { hidden: boolean }).hidden
    done.push('hide')
    return route.fulfill({ json: { ok: true } })
  })

  await page.goto('/posts?tab=comments')
  await expect(page.getByText('scam!! dont buy')).toBeVisible()
  await page.getByRole('button', { name: 'Reply', exact: true }).click()
  await page.getByLabel('Reply to Asha').fill('Sorry to hear that, please DM us your order number.')
  await page.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(page.getByText('You: Sorry to hear that, please DM us your order number.')).toBeVisible()
  await page.getByRole('button', { name: 'Hide' }).click()
  await expect(page.getByRole('button', { name: 'Show' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('comment-inbox.png') })
  expect(done).toEqual(['reply', 'hide'])

  await page.unrouteAll()
  const unknown = await page.request.post(`/api/comments/${comment.id}/hide`, { data: { hidden: true } })
  expect(unknown.status()).toBe(400)
})
