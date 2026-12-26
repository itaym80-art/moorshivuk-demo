import { expect, test } from '@playwright/test'
import { PASSWORD, USERS, type UserKey, login } from './fixtures.ts'

test('a wrong password is refused and stays on the login page', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('מספר טלפון').fill(USERS.ops.phone)
  await page.getByLabel('סיסמה').fill(`${PASSWORD}-wrong`)
  await page.getByRole('button', { name: 'כניסה' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)
})

test('signed-out visitors are sent to the login page', async ({ page }) => {
  await page.goto('/ops/devices')
  await expect(page).toHaveURL(/\/login$/)
})

for (const user of ['ops', 'producer', 'marketing'] as UserKey[]) {
  test(`${user}: lands on their home screen and can sign out`, async ({ page }) => {
    await login(page, user)
    await expect(page.getByRole('heading', { name: `שלום, ${USERS[user].name}` })).toBeVisible()
    await page.getByRole('button', { name: 'יציאה' }).click()
    await expect(page).toHaveURL(/\/login$/)
    // The session is gone server-side too
    await page.goto(USERS[user].home)
    await expect(page).toHaveURL(/\/login$/)
  })
}

test('technician lands on the field home and cannot open office screens', async ({ page }) => {
  await login(page, 'tech')
  await expect(page.getByRole('heading', { level: 1, name: /^שלום/ })).toBeVisible()
  await page.goto('/ops/sites')
  await expect(page).toHaveURL(/\/field$/)
  // The API enforces the same rule
  const response = await page.request.get('/api/sites')
  expect(response.status()).toBe(403)
})
