import { expect, test } from '@playwright/test'
import { type UserKey, expectNoHorizontalScroll, login } from './fixtures.ts'

/** Every screen, per role: it renders its heading, in RTL, without sideways scrolling (phone and desktop). */
const SCREENS: Record<UserKey, { path: string; heading: string | RegExp }[]> = {
  ops: [
    { path: '/ops', heading: /שלום/ },
    { path: '/ops/sites', heading: 'ניהול אתרים' },
    { path: '/ops/devices', heading: 'ניהול מכשירים' },
    { path: '/ops/rounds', heading: /המלצ|סבב/ },
    { path: '/ops/rounds/new', heading: /סבב/ },
    { path: '/ops/visit', heading: 'תיעוד ביקור' },
    { path: '/ops/visits', heading: 'היסטוריית ביקורים' },
    { path: '/ops/faults', heading: 'תקלות' },
  ],
  tech: [
    { path: '/field', heading: /שלום|סדר העבודה/ },
    { path: '/field/work-order', heading: /סדר העבודה שלי/ },
    { path: '/field/visit', heading: 'תיעוד ביקור' },
    { path: '/field/fault', heading: /תקלה/ },
    { path: '/field/visits', heading: 'היסטוריית הביקורים שלי' },
  ],
  producer: [
    { path: '/inventory', heading: /שלום/ },
    { path: '/inventory/materials', heading: /חומר|מלאי/ },
  ],
  marketing: [
    { path: '/marketing', heading: /שלום/ },
    { path: '/marketing/contracts', heading: 'ניהול חוזים' },
  ],
}

for (const [user, screens] of Object.entries(SCREENS) as [UserKey, (typeof SCREENS)[UserKey]][]) {
  test(`${user} screens fit the viewport`, async ({ page }) => {
    await login(page, user)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    for (const screen of screens) {
      await test.step(screen.path, async () => {
        await page.goto(screen.path)
        await expect(page.getByRole('heading', { name: screen.heading }).first()).toBeVisible()
        await page.waitForLoadState('networkidle')
        await expectNoHorizontalScroll(page)
      })
    }
  })
}

test('tables become cards on a phone', async ({ page, isMobile }) => {
  await login(page, 'ops')
  await page.goto('/ops/sites')
  await expect(page.getByRole('heading', { level: 1, name: 'ניהול אתרים' })).toBeVisible()
  await expect(page.getByRole('table')).toBeVisible({ visible: !isMobile })
})
