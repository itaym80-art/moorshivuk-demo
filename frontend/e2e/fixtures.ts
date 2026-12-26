import { type Browser, type Page, type TestInfo, expect } from '@playwright/test'

/** Test-only credentials seeded by backend/scripts/e2e_server.py (throwaway e2e database). */
export const PASSWORD = 'E2e-Test-Pass-1'

export const USERS = {
  ops: { phone: '0500000101', name: 'מנהל בדיקות', home: '/ops' },
  tech: { phone: '0500000102', name: 'טכנאי בדיקות', home: '/field' },
  producer: { phone: '0500000103', name: 'יצרן בדיקות', home: '/inventory' },
  marketing: { phone: '0500000104', name: 'שיווק בדיקות', home: '/marketing' },
} as const

export type UserKey = keyof typeof USERS

/** Seeded sites, in their geographic route order. */
export const SITES = ['קניון הבדיקות', 'מגדל הדוגמה', 'בית ספר ניסוי'] as const

export async function login(page: Page, user: UserKey): Promise<void> {
  const { phone, home } = USERS[user]
  await page.goto('/login')
  await page.getByLabel('מספר טלפון').fill(phone)
  await page.getByLabel('סיסמה').fill(PASSWORD)
  await page.getByRole('button', { name: 'כניסה' }).click()
  await expect(page).toHaveURL(new RegExp(`${home}$`))
}

/** A page signed in as `user` in a fresh browser context (for a second role in the same test). */
export async function pageAs(browser: Browser, testInfo: TestInfo, user: UserKey): Promise<Page> {
  const { baseURL, viewport, isMobile, hasTouch, locale, timezoneId } = testInfo.project.use
  const context = await browser.newContext({ baseURL, viewport, isMobile, hasTouch, locale, timezoneId, serviceWorkers: 'block' })
  const page = await context.newPage()
  await login(page, user)
  return page
}

/** The page must not scroll sideways (phone layouts in particular). */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow, 'page scrolls horizontally').toBeLessThanOrEqual(0)
}

/** Picks a site in a SiteCombobox by typing part of its name. */
export async function pickSite(page: Page, label: string, name: string): Promise<void> {
  const box = page.getByRole('combobox', { name: label })
  await box.click()
  await box.fill(name.split(' ')[0])
  await page.getByRole('option', { name }).click()
}
