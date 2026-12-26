import { type Page, expect, test } from '@playwright/test'
import { SITES, login, pageAs, pickSite } from './fixtures.ts'

const [MALL, TOWER] = SITES

/** Saves the visit and returns the confirmation text, back on the field home. */
async function saveVisit(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'שמירת הביקור' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const text = await dialog.innerText()
  await dialog.getByRole('button').first().click()
  await expect(page).toHaveURL(/\/field$/)
  return text
}

test('work order → document a visit with an urgent fault → the manager sees it open → handled at the next visit → history', async ({
  page,
  browser,
}, testInfo) => {
  await login(page, 'tech')

  await test.step('build the work order', async () => {
    await page.getByRole('button', { name: 'סידור סדר העבודה להיום' }).click()
    await expect(page).toHaveURL(/\/field\/work-order$/)
    // Sites to add are grouped by city and show how many devices are due
    await expect(page.getByRole('heading', { name: /תל אביב/ })).toBeVisible()
    await expect(page.getByRole('button', { name: new RegExp(MALL) })).toContainText('3 מתוך 3 בתורם')
    await page.getByRole('button', { name: new RegExp(MALL) }).click()
    await page.getByRole('button', { name: new RegExp(TOWER) }).click()
    await page.getByRole('button', { name: 'שמירת סדר העבודה' }).click()
    await page.goto('/field')
    // The day at a glance: progress, the next site in full, and every stop
    await expect(page.getByText('תועדו 0 מתוך 2 אתרים')).toBeVisible()
    await expect(page.getByText('נותרו 2 אתרים · 5 מכשירים בתורם')).toBeVisible()
    await expect(page.getByText('האתר הבא', { exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: MALL })).toBeVisible()
    await expect(page.getByRole('link', { name: `תיעוד ביקור ב${TOWER}` })).toBeVisible()
    // What to take along for this site, and every ladder it needs
    await expect(page.getByText('לקחת: מפתח לחדר הדחסן')).toBeVisible()
    await expect(page.getByText('סולם: קטן, גדול')).toBeVisible()
  })

  await test.step('document the first stop: one device treated, one urgent fault', async () => {
    await page.getByText('תיעוד ביקור באתר זה').click()
    await expect(page.getByRole('heading', { name: `תיעוד ביקור - ${MALL}` })).toBeVisible()
    // Every device shows its own ladder and treatment frequency; never treated yet
    await expect(page.getByText('טרם טופל')).toHaveCount(3)
    await page.getByRole('button', { name: 'טופל', exact: true }).first().click()
    await page.getByLabel('מכשיר', { exact: true }).selectOption({ label: 'E2E-1-2 · קומה 2' })
    await page.getByLabel('חומרה', { exact: true }).selectOption({ label: 'דחופה' })
    await page.getByLabel('תיאור התקלה').fill('המכשיר דולף')
    await page.getByRole('button', { name: 'הוספת התקלה' }).click()
    const result = await saveVisit(page)
    expect(result).toContain('טופל מכשיר אחד')
    expect(result).toContain('דווחה תקלה אחת')
    expect(result).toContain(`האתר הבא: ${TOWER}`)
  })

  await test.step('the operations manager sees the open fault at the site', async () => {
    const ops = await pageAs(browser, testInfo, 'ops')
    await ops.goto('/ops/visit')
    await pickSite(ops, 'אתר', MALL)
    await expect(ops.getByText('תקלות פתוחות באתר (1)')).toBeVisible()
    await expect(ops.getByText('המכשיר דולף').locator('visible=true').first()).toBeVisible()
    await ops.context().close()
  })

  await test.step('the next visit to the site lists the open fault; mark it handled', async () => {
    await page.goto('/field/visit')
    await pickSite(page, 'אתר', MALL)
    await expect(page.getByText('תקלות פתוחות באתר (1)')).toBeVisible()
    // The device treated last visit is due again next round
    await expect(page.getByText('בסבב הבא')).toHaveCount(1)
    await page.getByPlaceholder('מה נעשה (רשות)').fill('הוחלף אטם')
    await page.getByRole('button', { name: 'טופלה', exact: true }).click()
    const result = await saveVisit(page)
    expect(result).toContain('תקלה אחת סומנה כטופלה')
  })

  await test.step('the manager no longer sees it as open', async () => {
    const ops = await pageAs(browser, testInfo, 'ops')
    await ops.goto('/ops/visit')
    await pickSite(ops, 'אתר', MALL)
    await expect(ops.getByRole('heading', { name: 'הגעה לאתר' })).toBeVisible()
    await expect(ops.getByText(/תקלות פתוחות באתר/)).toHaveCount(0)
    await ops.context().close()
  })

  await test.step('history shows the fault was handled, and where', async () => {
    await page.goto('/field/visits')
    await page.getByText('דווחה 1').locator('visible=true').first().click()
    await expect(page.getByText('תקלות שדווחו בביקור')).toBeVisible()
    await expect(page.getByText(/^טופלה \d{2}\.\d{2}\.\d{4}/)).toBeVisible()
    await expect(page.getByText('מה נעשה: הוחלף אטם')).toBeVisible()
    // The site's customer was to be e-mailed about the treatment (no mail account in tests)
    await expect(page.getByText('מייל ללקוחות')).toBeVisible()
    await expect(page.getByText('לא נשלח - חשבון המייל לא הוגדר')).toBeVisible()
    await expect(page.getByRole('button', { name: 'שליחה חוזרת' })).toHaveCount(0) // manager only
    await page.getByText('טופלה 1').locator('visible=true').first().click()
    await expect(page.getByText('תקלות שטופלו בביקור')).toBeVisible()
  })
})

test('a visit needs at least one treated device or a fault', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/visit')
  await pickSite(page, 'אתר', SITES[2])
  await page.getByRole('button', { name: 'שמירת הביקור' }).click()
  await expect(page.getByRole('alert')).toContainText('יש לסמן "טופל" לפחות במכשיר אחד')
})

test('a standalone fault report can name the device', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/fault')
  await pickSite(page, 'אתר', SITES[1])
  await page.getByRole('button', { name: /E2E-2-2/ }).click() // tap the device in the list
  await expect(page.getByLabel('מכשיר', { exact: true })).toHaveValue(/\d+/)
  await page.getByLabel('חומרה').selectOption({ label: 'נמוכה' })
  await page.getByLabel('תיאור התקלה').fill('מדבקה קרועה')
  await page.getByRole('button', { name: 'שליחת הדיווח' }).click()
  await expect(page.getByRole('dialog')).toContainText('התקלה דווחה בהצלחה')
})

test('select-all buttons: every site into the work order, every device treated', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/work-order')
  await page.getByRole('button', { name: 'הוספת כל האתרים' }).click()
  await expect(page.getByText('אין אתרים נוספים')).toBeVisible()
  await page.getByRole('button', { name: 'הסרת כולם' }).click()
  await expect(page.getByRole('button', { name: 'הוספת כל האתרים' })).toBeVisible()

  await page.goto('/field/visit')
  await pickSite(page, 'אתר', SITES[0])
  // Someone who never was there sees how to reach the site and get in, also on an unplanned visit
  await expect(page.getByRole('heading', { name: 'הגעה לאתר' })).toBeVisible()
  await expect(page.getByText('קוד לדלת: 1234#.', { exact: false })).toBeVisible()
  await expect(page.getByText('לקחת: מפתח לחדר הדחסן')).toBeVisible()
  // "Mark all" marks the devices due now; ones treated recently (e.g. by an earlier test) stay apart, folded away
  const shown = await page.getByRole('button', { name: 'טופל', exact: true }).count()
  expect(shown).toBeGreaterThan(1)
  await page.getByRole('button', { name: /^סימון כו?ל.* כטופלו$/ }).click()
  await expect(page.getByRole('button', { name: 'טופל', exact: true, pressed: true })).toHaveCount(shown)
  await page.getByRole('button', { name: 'ביטול הסימון' }).click()
  await expect(page.getByRole('button', { name: 'טופל', exact: true, pressed: true })).toHaveCount(0)
})

test('without a connection the visit is kept on the phone and sent when the connection returns', async ({ page, context }) => {
  await login(page, 'tech')
  await page.goto('/field/visit')
  await pickSite(page, 'אתר', SITES[2])
  await expect(page.getByRole('button', { name: 'טופל', exact: true })).toHaveCount(1)

  await context.setOffline(true) // e.g. an underground car park
  await page.getByRole('button', { name: 'טופל', exact: true }).click()
  await page.getByRole('button', { name: 'שמירת הביקור' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('הביקור נשמר בטלפון ויישלח אוטומטית')
  await dialog.getByRole('button').first().click()
  await expect(page).toHaveURL(/\/field$/)
  // (The "no connection" line follows the browser's offline event, which emulation does not
  // always fire - the report waiting on the phone is what matters)
  await expect(page.getByText('ביקור אחד שמור בטלפון וממתין לשליחה')).toBeVisible()

  await context.setOffline(false)
  // Sent on the browser's "online" event, or at the latest by the 30-second retry
  await expect(page.getByText('ביקור אחד שמור בטלפון וממתין לשליחה')).toHaveCount(0, { timeout: 40_000 })
  await page.goto('/field/visits')
  await expect(page.getByText(SITES[2]).locator('visible=true').first()).toBeVisible()
})

test('the work order can be arranged in the route order, or the route reversed', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/work-order')
  const order = () => page.getByRole('button', { name: /^גרירת / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!.replace('גרירת ', '')))
  await expect(page.getByRole('button', { name: /^הוספת כל / }).first()).toBeVisible() // the sites to add loaded
  // Remove whatever an earlier test planned, then add the sites out of order
  if (await page.getByRole('button', { name: 'הסרת כולם' }).isVisible()) await page.getByRole('button', { name: 'הסרת כולם' }).click()
  for (const site of [SITES[2], SITES[0], SITES[1]]) {
    const add = page.getByRole('button', { name: new RegExp(site) }).filter({ hasNotText: 'גרירת' })
    if (await add.count()) await add.first().click()
  }
  const planned = await order()
  expect(planned.length).toBeGreaterThan(1)

  await page.getByRole('button', { name: 'לפי סדר המסלול', exact: true }).click()
  const forward = await order()
  expect(forward).toEqual([...SITES].filter((s) => planned.includes(s)))

  await page.getByRole('button', { name: 'סדר הפוך', exact: true }).click()
  expect(await order()).toEqual([...forward].reverse())
})

test('a whole fixed route is added to the work order in one tap', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/work-order')
  await expect(page.getByRole('button', { name: /^הוספת כל / }).first()).toBeVisible()
  if (await page.getByRole('button', { name: 'הסרת כולם' }).isVisible()) await page.getByRole('button', { name: 'הסרת כולם' }).click()
  // The second test site is on the Netanya / Petah Tikva / Kiryat Ono route
  await page.getByRole('button', { name: 'הוספת מסלול נתניה, פתח תקווה וגבעת הדמו לפי הסדר' }).click()
  await expect(page.getByRole('button', { name: `גרירת ${SITES[1]}` })).toBeVisible()
  await expect(page.getByRole('button', { name: /^גרירת / })).toHaveCount(1)
})

test('a fault report marks what the fault is in, from a list the technician manages', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/fault')
  await pickSite(page, 'אתר', SITES[2])
  await page.getByRole('button', { name: 'עריכת הרשימה' }).click()
  await page.getByLabel('שם האפשרות החדשה').fill('משאבה')
  await page.getByRole('button', { name: 'הוספה', exact: true }).click()
  await page.getByLabel('שם האפשרות החדשה').fill('זמני') // typed while the first is still being saved
  await page.getByRole('button', { name: 'הוספה', exact: true }).click()
  await expect(page.getByRole('button', { name: 'הסרת משאבה מהרשימה' })).toBeVisible()
  await page.getByRole('button', { name: 'הסרת זמני מהרשימה' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'הסרה' }).click()
  await expect(page.getByRole('button', { name: 'הסרת זמני מהרשימה' })).toHaveCount(0)
  await page.getByRole('button', { name: 'סיום עריכת הרשימה' }).click()

  // A new option is marked right away
  await expect(page.getByRole('button', { name: 'משאבה', pressed: true })).toBeVisible()
  await page.getByLabel('חומרה').selectOption({ label: 'נמוכה' })
  await page.getByLabel('תיאור התקלה').fill('לא שואבת')
  await page.getByRole('button', { name: 'שליחת הדיווח' }).click()
  await expect(page.getByRole('dialog')).toContainText('התקלה דווחה בהצלחה')
  await page.getByRole('dialog').getByRole('button').first().click()

  await page.goto('/field/visit')
  await pickSite(page, 'אתר', SITES[2])
  await expect(page.getByText('משאבה ·').first()).toBeAttached() // in the site's fault history (collapsed on a phone)
})

test('the work order search box also opens the list of sites to add', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/work-order')
  await expect(page.getByRole('button', { name: /^הוספת כל / }).first()).toBeVisible()
  if (await page.getByRole('button', { name: 'הסרת כולם' }).isVisible()) await page.getByRole('button', { name: 'הסרת כולם' }).click()
  // (Sites documented earlier today are not offered again)
  const box = page.getByRole('combobox', { name: 'חיפוש או בחירת אתר להוספה' })
  await box.click()
  const options = page.getByRole('listbox').getByRole('option')
  await expect(options.first()).toBeVisible()
  const offered = await options.count()
  const first = (await options.first().locator('span').first().textContent())!
  await options.first().click()
  await expect(page.getByRole('button', { name: `גרירת ${first}` })).toBeVisible()
  await box.click()
  await expect(options).toHaveCount(offered - 1) // an added site leaves the list
})

test('a fault found in a visit and handled on the spot is not left open', async ({ page }) => {
  await login(page, 'tech')
  await page.goto('/field/visit')
  await pickSite(page, 'אתר', TOWER)
  await page.getByRole('button', { name: 'טופל', exact: true }).first().click()

  await page.getByLabel('תיאור התקלה').fill('נורה מהבהבת')
  await page.getByLabel('טופלה במקום').check()
  await page.getByLabel('מה נעשה בתקלה', { exact: true }).fill('הוחלפה נורה')
  await page.getByRole('button', { name: 'הוספת התקלה' }).click()
  await expect(page.getByText('טופלה במקום · הוחלפה נורה')).toBeVisible()
  // The next one is reported only: it stays open
  await expect(page.getByLabel('טופלה במקום')).not.toBeChecked()
  await page.getByLabel('תיאור התקלה').fill('חסר מכסה')
  await page.getByRole('button', { name: 'הוספת תקלה נוספת' }).click()
  await expect(page.getByText('תישאר פתוחה עד שתטופל')).toBeVisible()
  await saveVisit(page)

  await page.goto('/field/visit')
  await pickSite(page, 'אתר', TOWER)
  await expect(page.getByText(/תקלות פתוחות באתר/)).toBeVisible()
  const open = page.getByRole('listitem').filter({ hasText: 'חסר מכסה' }).filter({ has: page.getByRole('button', { name: 'טופלה' }) })
  await expect(open).toHaveCount(1)
  await expect(page.getByRole('listitem').filter({ hasText: 'נורה מהבהבת' }).filter({ has: page.getByRole('button', { name: 'טופלה' }) })).toHaveCount(0)
})

test('a fixed route is arranged by hand from the work order: drag, arrows, take off and add', async ({ page }) => {
  // Seed: the center route is SITES[0] then SITES[2]; SITES[1] is on the Sharon route
  await login(page, 'tech')
  const routeRows = page.locator('li').filter({ has: page.getByRole('button', { name: /^גרירת / }) })
  const open = async () => {
    await page.goto('/field/work-order')
    await page.getByRole('button', { name: 'עריכת מסלולים' }).click()
  }
  const save = async () => {
    // Right after a drop, dnd-kit swallows the next click (so it does not land on the dragged
    // item); a person never clicks that fast, a test can - so click until the save goes through
    const saved = page.getByText('המסלול נשמר.')
    await expect(saved).toBeHidden({ timeout: 10_000 }) // the previous save's message is gone
    await expect(async () => {
      if (!(await saved.isVisible())) await page.getByRole('button', { name: 'שמירת המסלול' }).click({ timeout: 1_000 })
      await expect(saved).toBeVisible({ timeout: 1_000 })
    }).toPass()
  }

  // Drag the second site onto the first with the mouse
  await open()
  await expect(routeRows).toHaveText([new RegExp(SITES[0]), new RegExp(SITES[2])])
  const from = (await page.getByRole('button', { name: `גרירת ${SITES[2]}` }).boundingBox())!
  const to = (await page.getByRole('button', { name: `גרירת ${SITES[0]}` }).boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2, from.y - 10, { steps: 5 })
  await page.mouse.move(to.x + to.width / 2, to.y + 2, { steps: 10 })
  await page.mouse.up()
  await save()
  await expect(routeRows).toHaveText([new RegExp(SITES[2]), new RegExp(SITES[0])])

  // Back with the arrows
  await open()
  await page.getByRole('button', { name: `הזזת ${SITES[2]} למטה` }).click()
  await save()
  await expect(routeRows).toHaveText([new RegExp(SITES[0]), new RegExp(SITES[2])])

  // Take one off, then add it back at the end
  await page.getByRole('button', { name: `הוצאת ${SITES[2]} מהמסלול` }).click()
  await save()
  await expect(routeRows).toHaveText([new RegExp(SITES[0])])
  await page.getByRole('combobox', { name: 'הוספת אתר למסלול' }).fill(SITES[2])
  await page.getByRole('option', { name: new RegExp(SITES[2]) }).click()
  await save()
  await expect(routeRows).toHaveText([new RegExp(SITES[0]), new RegExp(SITES[2])])
  await page.getByRole('button', { name: 'חזרה' }).click()
  await expect(page.getByRole('button', { name: 'עריכת מסלולים' })).toBeVisible()
})
