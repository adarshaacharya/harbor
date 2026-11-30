import { expect, type Page, test } from '@playwright/test'

/**
 * The Posts section end to end on the sample data (packages/posts/scripts/demo.ts): the week and month calendar,
 * dragging an idea onto a time, the posts list and its filters, the composer's rewrite options, Insights with what
 * worked, and the accounts. AI answers are given by the test.
 */

const FINDINGS = {
  findings: [
    { text: 'Draping reels got 2× the likes of photo posts.', ask: 'Draft a draping reel for Friday 6 PM' },
    { text: 'Thursday 6 PM got 451 likes per post.', ask: 'Schedule the next post for Thursday 6 PM' },
  ],
}

async function answerAi(page: Page) {
  await page.route('**/api/posts/insights/findings*', (route) => route.fulfill({ json: FINDINGS }))
  await page.route('**/api/posts/rewrite', async (route) => {
    const body = route.request().postDataJSON() as { text: string; mode: string }
    await route.fulfill({ json: { text: `${body.mode === 'shorter' ? 'Short:' : 'New:'} ${body.text.slice(0, 20)}` } })
  })
}

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test.beforeEach(async ({ page }) => {
  await answerAi(page)
})

test('the calendar shows the week by hour, and the month', async ({ page }) => {
  await page.goto('/posts')
  await expect(page.getByRole('link', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('Your best times')).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'No date' })).toContainText('Draping reels got the most likes')
  // An hour slot of the week (data-slot is its date and hour; other UI pieces carry their own data-slot names).
  await expect(page.locator('[data-slot^="20"]').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('week.png') })

  await page.getByRole('button', { name: 'month', exact: true }).click()
  await expect(page).toHaveURL(/view=month/)
  await expect(page.getByText('Needs your OK').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('month.png') })
})

test('an idea dragged onto a time gets that time', async ({ page, request }) => {
  const nextMonday = new Date()
  nextMonday.setDate(nextMonday.getDate() + ((8 - nextMonday.getDay()) % 7 || 7))
  await page.goto(`/posts?date=${iso(nextMonday)}`)
  const idea = page.getByRole('button', { name: /Draping reels got the most likes/ })
  const slot = page.locator(`[data-slot="${iso(nextMonday)}T10"]`)
  await slot.scrollIntoViewIfNeeded()
  const from = await idea.boundingBox()
  const to = await slot.boundingBox()
  if (!from || !to) throw new Error('The idea or the slot isn’t on screen')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 4 })
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(page.getByText(/Moved to .* 10:00 AM/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('dragged.png') })

  const { posts } = (await (await request.get('/api/posts')).json()) as {
    posts: { caption: string; scheduledAt: string | null; status: string }[]
  }
  const moved = posts.find((p) => p.caption.startsWith('Draping reels got the most likes'))
  expect(moved?.status).toBe('draft')
  expect(new Date(moved?.scheduledAt ?? 0).getHours()).toBe(10)
})

test('posts are grouped by what they need, and an AI post opens to approve', async ({ page }) => {
  await page.goto('/posts?tab=posts')
  const waiting = page.getByRole('tab', { name: /Needs your OK/ })
  await expect(waiting).toHaveAttribute('aria-selected', 'true')
  await expect(waiting).toContainText('2')
  await expect(page.getByRole('tab', { name: /Failed/ })).toContainText('1')
  await page.screenshot({ path: test.info().outputPath('needs-ok.png') })

  await page.getByRole('button', { name: /Weekend offer: free delivery/ }).click()
  await expect(page.getByRole('button', { name: /^Approve/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('approve.png') })
  await page.keyboard.press('Escape')

  await page.getByRole('tab', { name: /Posted/ }).click()
  await expect(page.getByRole('list').getByRole('button').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('posted.png') })
})

test('rewrite options change the words, and Undo puts them back', async ({ page }) => {
  await page.goto('/posts?tab=posts&filter=drafts')
  await page.getByRole('button', { name: /Customers keep asking for kids/ }).click()
  const words = page.getByRole('textbox').filter({ hasText: /Customers keep asking/ })
  await expect(words).toBeVisible()
  await page.getByRole('button', { name: 'Shorter' }).click()
  await expect(page.getByRole('textbox').filter({ hasText: /^Short:/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('rewritten.png') })
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('textbox').filter({ hasText: /Customers keep asking/ })).toBeVisible()
})

test('Write with AI gives 3 versions to pick, and describes the photos', async ({ page }) => {
  await page.route('**/api/posts/write', async (route) => {
    const body = route.request().postDataJSON() as { images: string[] }
    await route.fulfill({
      json: {
        versions: [
          {
            angle: 'Straight to it',
            caption: 'Kids kurta sets are in, sizes 2 to 10. Message us to order.',
            captions: {},
          },
          { angle: 'A moment', caption: 'Dashain photos with the little ones? Kids kurta sets are in.', captions: {} },
          {
            angle: 'A question',
            caption: 'Which colour for your kid this Dashain? Kids kurta sets are in.',
            captions: {},
          },
        ],
        photoNotes: Object.fromEntries(
          body.images.map((src) => [
            src,
            { seen: 'Kids kurta set in maroon', alt: 'Maroon kids kurta set on a hanger.' },
          ]),
        ),
        photosUnread: false,
      },
    })
  })
  await page.goto('/posts?tab=posts&filter=drafts')
  await page.getByRole('button', { name: /Customer photo: Sita in the maroon saree/ }).click()
  await page.getByRole('button', { name: 'Write with AI' }).click()
  await page.getByRole('button', { name: 'Write', exact: true }).click()
  const versions = page.getByRole('list', { name: 'Versions' })
  await expect(versions.getByRole('listitem')).toHaveCount(3)
  await expect(versions).toContainText('A moment')
  await page.screenshot({ path: test.info().outputPath('versions.png') })

  await page.getByRole('button', { name: 'Use A moment' }).click()
  await expect(page.getByRole('textbox').filter({ hasText: /^Dashain photos with the little ones/ })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Describe photo' }).first()).toHaveValue(
    'Maroon kids kurta set on a hanger.',
  )
  await page.screenshot({ path: test.info().outputPath('version-used.png') })
})

test('insights show totals, charts and what worked, and a finding goes to the AI', async ({ page }) => {
  await page.goto('/posts?tab=insights')
  for (const label of ['Posts', 'Followers', 'Likes', 'Comments', 'Views', 'Sales from posts'])
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('figure', { name: /Likes per day/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Best times to post' })).toBeVisible()
  await expect(page.getByText('Draping reels got 2× the likes of photo posts.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('insights.png'), fullPage: true })

  await page.getByRole('button', { name: '30 days' }).click()
  await expect(page).toHaveURL(/range=30d/)
  await expect(page.getByRole('heading', { name: 'Top posts' })).toBeVisible()

  await page.getByRole('button', { name: 'Draft a draping reel for Friday 6 PM' }).click()
  await expect(page.getByRole('textbox').filter({ hasText: 'Draft a draping reel for Friday 6 PM' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('asked.png') })
})

test('accounts say which are ready and what to fix', async ({ page }) => {
  await page.goto('/posts?tab=accounts')
  await expect(page.getByText('Kurta House News')).toBeVisible()
  await expect(page.getByText('Ready').first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Set up the bot' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('accounts.png') })
})

test('a first comment is kept with the post', async ({ page }) => {
  await page.goto('/posts?tab=posts&filter=drafts')
  await page.getByRole('button', { name: /Customers keep asking for kids/ }).click()
  await page.getByRole('textbox', { name: 'First comment' }).fill('#kidswear #kurta')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved')).toBeVisible()
  const { posts } = (await page.request.get('/api/posts').then((r) => r.json())) as {
    posts: { id: string; caption: string; firstComment: string }[]
  }
  const saved = posts.find((p) => p.caption.startsWith('Customers keep asking for kids'))
  expect(saved?.firstComment).toBe('#kidswear #kurta')
  // Put back as the sample data had it.
  await page.getByRole('button', { name: /Customers keep asking for kids/ }).click()
  await page.getByRole('textbox', { name: 'First comment' }).fill('')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved').first()).toBeVisible()
})

test('a post can carry a video instead of photos', async ({ page }) => {
  // The start of an MP4 file (its "ftyp" box), enough for the upload to know it's a video.
  const mp4 = Buffer.from([
    0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f,
    0x32,
  ])
  await page.goto('/posts?tab=posts')
  await page.getByRole('button', { name: 'New post' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('textbox').first().fill('Draping in 30 seconds (video test)')
  await sheet.getByLabel('Add a video').setInputFiles({ name: 'draping.mp4', mimeType: 'video/mp4', buffer: mp4 })
  await expect(sheet.getByLabel('Post video')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Remove video' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved')).toBeVisible()
  const { posts } = (await page.request.get('/api/posts').then((r) => r.json())) as {
    posts: { id: string; caption: string; video: string | null; images: string[] }[]
  }
  const saved = posts.find((p) => p.caption === 'Draping in 30 seconds (video test)')
  expect(saved?.video).toMatch(/^\/uploads\/.+\.mp4$/)
  expect(saved?.images).toEqual([])
  if (saved) await page.request.delete(`/api/posts/${saved.id}`)
})

test('a photo from an earlier post can be used again', async ({ page }) => {
  await page.goto('/posts?tab=posts')
  await page.getByRole('button', { name: 'New post' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Earlier' }).click()
  await page
    .getByRole('list', { name: 'Earlier photos' })
    .getByRole('button', { name: 'Use this photo' })
    .first()
    .click()
  await expect(sheet.getByRole('button', { name: 'Cover photo' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('earlier-photos.png') })
})
