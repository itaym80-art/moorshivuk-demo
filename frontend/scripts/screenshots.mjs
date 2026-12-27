// Takes the README screenshots from a running demo. The password is read from the environment
// and never written anywhere:
//   $env:DEMO_PASSWORD = "..."; node scripts/screenshots.mjs [https://scentops-demo.onrender.com]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = process.argv[2] ?? 'https://scentops-demo.onrender.com'
const password = process.env.DEMO_PASSWORD
if (!password) throw new Error('Set DEMO_PASSWORD first')
const out = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url))
mkdirSync(out, { recursive: true })

const shots = [
  {
    phone: '0500000001',
    mobile: false,
    pages: [
      ['/ops', 'ops-home'],
      ['/ops/sites', 'ops-sites'],
      ['/ops/devices', 'ops-devices'],
      ['/ops/faults', 'ops-fault-report'],
      ['/ops/weekly', 'ops-weekly-plan'],
    ],
  },
  {
    phone: '0500000002',
    mobile: true,
    pages: [
      ['/field', 'tech-home'],
      ['/field/work-order', 'tech-work-order'],
    ],
  },
]

const browser = await chromium.launch()
for (const { phone, mobile, pages } of shots) {
  const context = await browser.newContext({
    baseURL: base,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 800 },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  await page.goto('/login', { timeout: 120_000 })
  await page.getByLabel('מספר טלפון').fill(phone)
  await page.getByLabel('סיסמה').fill(password)
  await page.getByRole('button', { name: 'כניסה' }).click()
  try {
    await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 60_000, waitUntil: 'commit' })
  } catch {
    const shown = (await page.locator('[role="alert"]').allInnerTexts()).join(' | ')
    throw new Error(`Sign-in did not go through for ${phone}. Page says: ${shown || '(nothing)'}. Check the password; after 5 wrong tries the account is locked for 15 minutes.`)
  }
  for (const [path, name] of pages) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(800)
    await page.screenshot({ path: `${out}${name}.png` })
    console.log('saved', name)
  }
  await context.close()
}
await browser.close()
