import { type FormEvent, useState } from 'react'
import { Navigate } from 'react-router'
import { homeFor, useLogin, useMe } from '../auth/auth'
import { Alert, Button, TextInput } from '../components/ui'
import logo from '../assets/logo.png'
import { errorMessage } from '../lib/api'

export default function LoginPage() {
  const { data: me } = useMe()
  const login = useLogin()
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [missing, setMissing] = useState(false)

  if (me) return <Navigate to={homeFor[me.role]} replace />

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!phone.trim() || !password) {
      setMissing(true)
      return
    }
    setMissing(false)
    login.mutate({ phone: phone.trim(), password })
  }

  return (
    <div data-theme="login" className="flex min-h-dvh flex-col bg-white">
      {/* The logo sits on white (its own background), the sign-in on the brand colours below */}
      <header className="flex justify-center px-4 pt-10 pb-8">
        <img src={logo} alt="ניחוח פלוס" className="h-auto w-72 max-w-full" />
      </header>
      <main className="flex flex-1 justify-center rounded-t-[2.5rem] bg-gradient-to-br from-[#0ea5a3] to-[#1565c0] px-4 pt-10 pb-10">
      <div className="w-full max-w-sm">
        <form onSubmit={submit} noValidate className="space-y-4 rounded-2xl bg-card p-6 shadow-xl">
          <div>
            <h1 className="text-xl font-bold">כניסה למערכת</h1>
            <p className="mt-1 text-sm text-muted">התחברות עם מספר הטלפון והסיסמה שלך</p>
          </div>
          {missing && <Alert>יש להזין מספר טלפון וסיסמה.</Alert>}
          {login.isError && <Alert>{errorMessage(login.error)}</Alert>}
          <TextInput
            label="מספר טלפון"
            type="tel"
            inputMode="tel"
            autoComplete="username"
            dir="ltr"
            className="[&_input]:text-right"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="050-0000000"
          />
          <TextInput
            label="סיסמה"
            type="password"
            autoComplete="current-password"
            dir="ltr"
            className="[&_input]:text-right"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button type="submit" size="lg" className="w-full" loading={login.isPending}>
            כניסה
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-white/85">אין לך משתמש? יש לפנות למנהל התפעול.</p>
      </div>
      </main>
    </div>
  )
}
