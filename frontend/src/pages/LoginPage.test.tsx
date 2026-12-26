import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import LoginPage from './LoginPage'

function renderLogin() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['me'], null)
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.restoreAllMocks())

describe('LoginPage', () => {
  it('asks for both fields before calling the server', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    renderLogin()
    await userEvent.click(screen.getByRole('button', { name: 'כניסה' }))
    expect(screen.getByText('יש להזין מספר טלפון וסיסמה.')).toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
  })

  it('shows the server error message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ detail: 'מספר הטלפון או הסיסמה שגויים.' }), { status: 401 }),
    )
    renderLogin()
    await userEvent.type(screen.getByLabelText('מספר טלפון'), '0501234567')
    await userEvent.type(screen.getByLabelText('סיסמה'), 'wrong-password')
    await userEvent.click(screen.getByRole('button', { name: 'כניסה' }))
    expect(await screen.findByText('מספר הטלפון או הסיסמה שגויים.')).toBeInTheDocument()
  })
})
