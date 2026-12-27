import { expect, test } from '@playwright/test'
import { SITES, login, pickSite } from './fixtures.ts'

test.beforeEach(async ({ page }) => {
  await login(page, 'ops')
})

test('sites are listed in the geographic route order, with every ladder the site needs', async ({ page }) => {
  await page.goto('/ops/sites')
  const names = page.getByRole('table').getByRole('row').locator('td:first-child')
  await expect(names).toHaveText(SITES.map((s) => new RegExp(s)))
  await expect(page.getByRole('table').getByRole('row', { name: new RegExp(SITES[0]) })).toContainText('קטן, גדול')
})

test('the site picker filters as you type and also opens the full list', async ({ page }) => {
  await page.goto('/ops/devices')
  const box = page.getByRole('combobox', { name: 'אתר:' })
  await box.click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(SITES.length + 1) // + "כל האתרים"
  await box.fill('מגדל')
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText([/כל האתרים/, new RegExp(SITES[1])])
  await page.getByRole('option', { name: SITES[1] }).click()
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(3) // header + 2 devices
})

test('add a device with a treatment frequency, then edit it', async ({ page }) => {
  await page.goto('/ops/devices')
  await page.getByRole('button', { name: 'הוספת מכשיר חדש' }).click()
  await page.getByLabel('מספר סידורי').fill('E2E-NEW-1')
  await pickSite(page, 'אתר משויך', SITES[2])
  await page.getByLabel('תדירות טיפול').selectOption({ label: 'כל 2 סבבים' })
  await page.getByLabel('מיקום באתר').fill('לובי')
  await page.getByRole('button', { name: 'שמירה' }).click()
  await expect(page.getByText('המכשיר נוסף בהצלחה.')).toBeVisible()

  const row = page.getByRole('row', { name: /E2E-NEW-1/ })
  await expect(row).toContainText('כל 2 סבבים')
  await expect(row).toContainText('טרם טופל')

  await row.getByRole('button', { name: 'עריכה' }).click()
  await expect(page.getByRole('heading', { name: 'עריכת מכשיר E2E-NEW-1' })).toBeVisible()
  // The scent starts as the one the device actually uses (its site's)
  await expect(page.getByLabel('ריח')).toHaveValue(/\d+/)
  await expect(page.getByLabel('ריח').locator('option:checked')).toHaveText('לבנדר')
  await page.getByLabel('תדירות טיפול').selectOption({ label: 'כל 3 סבבים' })
  await page.getByRole('button', { name: 'שמירה' }).click()
  await expect(page.getByText('פרטי המכשיר עודכנו.')).toBeVisible()
  await expect(page.getByRole('row', { name: /E2E-NEW-1/ })).toContainText('כל 3 סבבים')
})

test('a duplicate serial number is refused with a Hebrew message', async ({ page }) => {
  await page.goto('/ops/devices')
  await page.getByRole('button', { name: 'הוספת מכשיר חדש' }).click()
  await page.getByLabel('מספר סידורי').fill('E2E-1-1')
  await page.getByRole('button', { name: 'שמירה' }).click()
  await expect(page.getByRole('alert')).toContainText('כבר קיים מכשיר עם המספר הסידורי')
})

test('sites have a separate city column and can be filtered by city', async ({ page }) => {
  await page.goto('/ops/sites')
  await page.getByLabel('עיר:').selectOption('חולון')
  const rows = page.getByRole('table').getByRole('row')
  await expect(rows).toHaveCount(2) // header + 1
  await expect(rows.nth(1)).toContainText(SITES[2])
  await expect(rows.nth(1)).toContainText('רחוב הניסוי 9')
  // The contact is one tap from a call
  await expect(rows.nth(1).getByRole('link', { name: '0501234567' })).toHaveAttribute('href', 'tel:0501234567')
})

test('a new round selects all sites in one click and lists the special equipment to load', async ({ page }) => {
  await page.goto('/ops/rounds/new')
  await page.getByRole('button', { name: 'סימון כל האתרים' }).click()
  await expect(page.getByText(`נבחרו ${SITES.length} אתרים`)).toBeVisible()
  await expect(page.getByText('ציוד מיוחד להעמסה')).toBeVisible()
  await expect(page.getByText(`${SITES[0]}:`)).toBeVisible()
  await expect(page.getByText('מפתח לחדר הדחסן')).toBeVisible()
})

test('a round starts from the devices due, and approving it plans the technician route', async ({ page }) => {
  await page.goto('/ops/rounds/new')
  // A new site (its devices never treated) is not chosen by itself - the manager adds it
  const newSites = page.locator('label').filter({ hasText: 'חדש - טרם טופל' })
  await expect(page.getByText(/^(נבחרו \d+ אתרים.*|לא נבחרו אתרים)$/)).toBeVisible()
  for (const box of await newSites.getByRole('checkbox').all()) await expect(box).not.toBeChecked()
  await page.getByRole('button', { name: 'סימון כל האתרים' }).click()
  await expect(page.getByText(`נבחרו ${SITES.length} אתרים`)).toBeVisible()
  await page.getByText('המכשירים שבתורם, לפי אתר').click()
  await expect(page.getByText(/^E2E-\d+-\d+$/).first()).toBeVisible() // a device due now

  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
  await page.getByLabel('תאריך').fill(tomorrow)
  await expect(page.getByLabel('טכנאי')).toHaveValue(/\d+/) // the only technician is preselected
  await page.getByRole('button', { name: 'יצירת המלצת העמסה' }).click()
  await expect(page.getByRole('dialog')).toContainText('ייכנסו לסדר העבודה של טכנאי בדיקות')
  await page.getByRole('dialog').getByRole('button').first().click()

  await expect(page).toHaveURL(/\/ops\/rounds$/)
  await page.getByRole('button', { name: /סבב #/ }).first().click()
  await expect(page.locator('dl')).toContainText('טכנאי: טכנאי בדיקות')
  await page.getByRole('button', { name: 'אישור כמומלץ' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'אישור הטעינה' }).click()
  await expect(page.getByText(`${SITES.length} אתרים נוספו לסדר העבודה של טכנאי בדיקות`)).toBeVisible()
})

test('the sites search box also opens the full list of sites', async ({ page }) => {
  await page.goto('/ops/sites')
  const box = page.getByRole('combobox', { name: 'חיפוש לפי שם, כתובת או עיר' })
  await box.click()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(SITES.length)
  await page.getByRole('option', { name: SITES[1] }).click()
  await expect(box).toHaveValue(SITES[1])
  const rows = page.getByRole('table').getByRole('row')
  await expect(rows).toHaveCount(2) // header + the chosen site
  await expect(rows.nth(1)).toContainText(SITES[1])
})

test('a pending round can be edited (sites recalculate the load) and deleted', async ({ page }) => {
  // A date after every other test's round, so this round is listed last
  const later = new Date(Date.now() + 20 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
  await page.goto('/ops/rounds/new')
  await page.getByLabel('תאריך').fill(later)
  await page.getByRole('button', { name: 'סימון כל האתרים' }).click()
  await expect(page.getByText(`נבחרו ${SITES.length} אתרים`)).toBeVisible()
  await page.getByRole('button', { name: 'יצירת המלצת העמסה' }).click()
  await page.getByRole('dialog').getByRole('button').first().click()
  await expect(page).toHaveURL(/\/ops\/rounds$/)

  const card = page.getByRole('button', { name: /סבב #/ }).filter({ hasText: `${SITES.length} אתרים` }).last()
  await card.click()
  await page.getByRole('button', { name: 'עריכת סבב' }).click()
  await expect(page.getByRole('heading', { name: /עריכת סבב #/ })).toBeVisible()
  await expect(page.getByText(`נבחרו ${SITES.length} אתרים`)).toBeVisible()
  await page.locator('label').filter({ hasText: SITES[0] }).getByRole('checkbox').uncheck()
  await expect(page.getByText(`נבחרו ${SITES.length - 1} אתרים`)).toBeVisible()
  await page.getByLabel('הערות').fill('לבדוק את המשאבה')
  await page.getByRole('button', { name: 'שמירת השינויים' }).click()
  await expect(page.getByRole('dialog')).toContainText('הסבב עודכן')
  await page.getByRole('dialog').getByRole('button').first().click()

  await page.getByRole('button', { name: /סבב #/ }).filter({ hasText: `${SITES.length - 1} אתרים` }).last().click()
  await expect(page.locator('dl')).toContainText('לבדוק את המשאבה')
  await expect(page.locator('dl')).not.toContainText(SITES[0])
  const pendingBefore = await page.getByRole('button', { name: /סבב #/ }).count()
  await page.getByRole('button', { name: 'מחיקה' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'מחיקה' }).click()
  await expect(page.getByText('הסבב נמחק.')).toBeVisible()
  await expect(page.getByRole('button', { name: /סבב #/ })).toHaveCount(pendingBefore - 1)
})

test('the operations manager documents a visit like a technician, from the home screen', async ({ page }) => {
  await page.goto('/ops')
  await expect(page.getByText('תקלות דחופות')).toHaveCount(0) // no urgent-fault view any more
  await page.getByRole('link', { name: /תיעוד ביקור באתר/ }).click()
  await expect(page).toHaveURL(/\/ops\/visit$/)
  await pickSite(page, 'אתר', SITES[2])
  await page.getByRole('button', { name: 'טופל', exact: true }).first().click()
  await page.getByRole('button', { name: 'שמירת הביקור' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('טופל מכשיר אחד')
  await dialog.getByRole('button').first().click()
  await expect(page).toHaveURL(/\/ops$/)
  await page.goto('/ops/visits')
  await expect(page.getByText('מנהל בדיקות').locator('visible=true').first()).toBeVisible()
  // The history filters to the manager's own visits too, not only the technicians'
  await page.getByLabel('מתעד:').selectOption({ label: 'מנהל בדיקות' })
  await expect(page.getByText(SITES[2]).locator('visible=true').first()).toBeVisible()
  await expect(page.getByText('טכנאי בדיקות').locator('visible=true')).toHaveCount(0)
})

test('a site takes an "other" scent typed in', async ({ page }) => {
  await page.goto('/ops/sites')
  await page.getByRole('row', { name: new RegExp(SITES[1]) }).getByRole('button', { name: 'עריכה' }).click()
  await expect(page.getByLabel('מסלול')).toHaveCount(0) // not on the form any more
  await page.getByRole('combobox', { name: /^ריח/ }).selectOption({ label: 'אחר (הקלדה חופשית)' })
  await page.getByRole('button', { name: 'שמירת השינויים' }).click()
  await expect(page.getByText('יש להקליד את שם הריח.')).toBeVisible()

  await page.getByLabel('שם הריח').fill('יסמין בדיקה')
  await page.getByRole('button', { name: 'שמירת השינויים' }).click()
  await expect(page.getByText('האתר עודכן בהצלחה.')).toBeVisible()

  await page.getByRole('row', { name: new RegExp(SITES[1]) }).getByRole('button', { name: 'עריכה' }).click()
  await expect(page.getByRole('combobox', { name: /^ריח/ }).locator('option:checked')).toHaveText('יסמין בדיקה')
})

test('a site contact has a role, and a second contact can be added', async ({ page }) => {
  await page.goto('/ops/sites')
  await page.getByRole('row', { name: new RegExp(SITES[0]) }).getByRole('button', { name: 'עריכה' }).click()
  await page.getByLabel('שם איש קשר', { exact: true }).fill('דנה בדיקה')
  await page.getByLabel('תפקיד איש קשר', { exact: true }).selectOption('מנהל תחזוקה')
  await page.getByLabel('שם איש קשר נוסף', { exact: true }).fill('שני בדיקה')
  await page.getByLabel('טלפון איש קשר נוסף', { exact: true }).fill('052-7654321')
  await page.getByLabel('תפקיד איש קשר נוסף', { exact: true }).selectOption({ label: 'אחר' })
  await page.getByLabel('תפקיד אחר - איש קשר נוסף').fill('אחראי משמרת')
  await page.getByRole('button', { name: 'שמירת השינויים' }).click()
  await expect(page.getByText('האתר עודכן בהצלחה.')).toBeVisible()

  const row = page.getByRole('row', { name: new RegExp(SITES[0]) })
  await expect(row).toContainText('דנה בדיקה (מנהל תחזוקה)')
  await expect(row.getByRole('link', { name: 'שני בדיקה (אחראי משמרת)' })).toHaveAttribute('href', 'tel:0527654321')

  await row.getByRole('button', { name: 'עריכה' }).click()
  await expect(page.getByLabel('תפקיד אחר - איש קשר נוסף')).toHaveValue('אחראי משמרת')
})

test('the monthly report of what was not treated: months, never-treated devices, Excel', async ({ page }) => {
  await page.goto('/ops')
  // Inside the visit history, as a second tab
  await page.getByRole('link', { name: /היסטוריית ביקורים/ }).click()
  await page.getByRole('link', { name: 'מה לא טופל בחודש' }).click()
  await expect(page).toHaveURL(/\/ops\/untreated$/)
  await expect(page.getByRole('link', { name: 'מה לא טופל בחודש' })).toHaveAttribute('aria-current', 'page')
  // The seed's devices were never treated: nothing is late, they are listed apart
  await expect(page.getByText(/כל המכשירים שהגיע תורם ב.* טופלו\./)).toBeVisible()
  await expect(page.getByRole('button', { name: 'חודש הבא' })).toBeDisabled()
  await page.getByText(/מכשירים שטרם טופלו מעולם \(\d+\)/).click()
  await expect(page.getByText(SITES[0]).locator('visible=true').first()).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'ייצוא לאקסל' }).click()
  expect((await download).suggestedFilename()).toMatch(/^לא-טופלו-\d{4}-\d{2}\.xlsx$/)

  await page.getByRole('button', { name: 'חודש קודם' }).click()
  await expect(page).toHaveURL(/month=\d{4}-\d{2}/)
  await expect(page.getByText(/החודש עוד לא נגמר/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'חודש הבא' })).toBeEnabled()
})

test('the manager reports a visit on an earlier day, then corrects its date and devices', async ({ page }) => {
  const day = (back: number) => {
    const d = new Date(Date.now() - back * 86_400_000)
    return {
      iso: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d),
      shown: new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d),
    }
  }
  await page.goto('/ops/visit')
  await pickSite(page, 'אתר', SITES[1])
  await page.getByLabel('תאריך הביקור').fill(day(3).iso)
  await expect(page.getByText(`הביקור יתועד ל-${day(3).shown}`)).toBeVisible()
  await page.getByRole('button', { name: 'טופל', exact: true }).first().click()
  await page.getByRole('button', { name: 'שמירת הביקור' }).click()
  await page.getByRole('dialog').getByRole('button').first().click()

  await page.goto('/ops/visits')
  const row = page.getByRole('row').filter({ hasText: SITES[1] }).filter({ hasText: day(3).shown })
  await row.getByText(day(3).shown).click()
  await page.getByRole('button', { name: 'עריכה' }).click()
  await page.getByLabel('תאריך הביקור').fill(day(4).iso)
  // The device treated in the visit is marked (whichever it is: the form offers the due ones first)
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1)
  await page.getByRole('checkbox', { checked: false }).first().check() // a device treated and not marked
  await page.getByLabel('הערות לביקור').fill('דווח באיחור')
  await page.getByRole('button', { name: 'שמירה' }).click()
  await expect(page.getByText('הביקור עודכן')).toBeVisible()
  const moved = page.getByRole('row').filter({ hasText: SITES[1] }).filter({ hasText: day(4).shown })
  await expect(moved).toContainText('דווח באיחור')
  await expect(moved.getByRole('cell').nth(4)).toHaveText('2')
})

test('a customer reports a fault: the manager opens it, it is flagged until marked handled', async ({ page }) => {
  const description = `הלקוח התקשר: אין ריח ${Date.now()}`
  await page.goto('/ops')
  await page.getByRole('link', { name: /תקלות פתוחות/ }).click()
  await expect(page).toHaveURL(/\/ops\/faults\?status=open$/)
  await expect(page.getByLabel('סטטוס:')).toHaveValue('open')

  await page.getByRole('button', { name: 'פתיחת תקלה' }).click()
  const site = page.getByRole('combobox', { name: /^אתר(?!:)/ }) // the form's, not the filter's ("אתר:")
  await site.click()
  await site.fill(SITES[0].split(' ')[0])
  await page.getByRole('option', { name: SITES[0] }).click()
  await page.getByLabel('חומרה', { exact: true }).selectOption({ label: 'דחופה' })
  await page.getByLabel('תיאור התקלה').fill(description)
  await page.getByRole('button', { name: 'פתיחת התקלה' }).click()
  await expect(page.getByText('התקלה נפתחה')).toBeVisible()
  const card = page.getByRole('listitem').filter({ hasText: description })
  await expect(card).toContainText('דיווח לקוח')
  await expect(card).toContainText('נפתחה היום')

  // The weekly plan flags the site
  await page.goto('/ops/weekly')
  await expect(page.getByText(/תקלה פתוחה|תקלות פתוחות/).first()).toBeVisible()

  // Handled by phone: marked here, and no longer listed as open
  await page.goto('/ops/faults?status=open')
  await card.getByRole('button', { name: 'סימון כטופלה' }).click()
  await card.getByLabel('מה נעשה (רשות)').fill('טופל בטלפון')
  await card.getByRole('button', { name: 'שמירה' }).click()
  await expect(page.getByText('התקלה סומנה כטופלה')).toBeVisible()
  await expect(card).toHaveCount(0)
  await page.getByLabel('סטטוס:').selectOption('handled')
  await expect(card).toContainText('מה נעשה: טופל בטלפון')
  await expect(card).toContainText('טופלה באותו יום')

  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'ייצוא לאקסל' }).click()
  expect((await downloading).suggestedFilename()).toMatch(/^דוח-תקלות-\d{4}-\d{2}-\d{4}-\d{2}\.xlsx$/)
})

test('the manager arranges the home squares by dragging, and the order is kept', async ({ page }) => {
  await page.goto('/ops')
  await expect(page.getByRole('link', { name: /ניהול אתרים/ })).toBeVisible()
  const titles = () => page.getByRole('main').locator('a .text-lg.font-bold').allInnerTexts()
  const before = await titles()
  expect(before[0]).toBe('ניהול אתרים')

  // Outside arranging the squares just open their screens: no handles
  await expect(page.getByRole('button', { name: /^הזזת / })).toHaveCount(0)
  await page.getByRole('button', { name: 'סידור המסך' }).click()
  const from = page.getByRole('button', { name: 'הזזת ניהול אתרים', exact: true })
  const to = page.getByRole('button', { name: 'הזזת סקירה ועריכה של המלצת העמסה', exact: true })
  // A drag can be missed on a slow CI runner (the sensor activates on the first moves), so try it up to 3 times
  let after = before
  for (let attempt = 0; attempt < 3 && after.join() === before.join(); attempt++) {
    const a = (await from.boundingBox())!
    const b = (await to.boundingBox())!
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 })
    await page.waitForTimeout(100)
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 30 })
    await page.waitForTimeout(150)
    await page.mouse.up()
    await page.waitForTimeout(150)
    after = await titles()
  }
  expect(after).not.toEqual(before)
  expect(after[0]).not.toBe('ניהול אתרים')
  await expect(page).toHaveURL(/\/ops$/) // dragging did not open the square

  await page.getByRole('button', { name: 'סיום' }).click()
  await page.reload()
  await expect(page.getByRole('link', { name: /ניהול אתרים/ })).toBeVisible()
  expect(await titles()).toEqual(after) // kept

  // Kept on the server: a browser with nothing stored (the phone) shows the same order
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect.poll(titles).toEqual(after)

  await page.getByRole('button', { name: 'סידור המסך' }).click()
  await page.getByRole('button', { name: 'איפוס הסדר' }).click()
  expect(await titles()).toEqual(before)
})
