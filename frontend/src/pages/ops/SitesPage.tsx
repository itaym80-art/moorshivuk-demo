import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { type ScentChoice, ScentSelect, scentPayload } from '../../components/ScentSelect'
import { SiteSearchBox } from '../../components/SiteSearchBox'
import { SiteStatusBadge } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { Ltr, PageHeader } from '../../components/layout'
import { DataTable } from '../../components/table'
import {
  Alert,
  Button,
  Card,
  EmptyState,
  FilterSelect,
  SelectInput,
  Spinner,
  TextArea,
  TextInput,
} from '../../components/ui'
import { ApiError, api, errorMessage } from '../../lib/api'
import { contactLabel, contactRoles, ladderLabel, ladderList, options } from '../../lib/labels'
import { useScents } from '../../lib/queries'
import type { Customer, SiteDetail, SiteInput, SiteListItem } from '../../lib/types'

const EMPTY: SiteInput = {
  name: '',
  address: '',
  city: '',
  route_group: '',
  fixed_order_group: '',
  geographic_area: 'central',
  contact_person_name: '',
  contact_person_phone: '',
  contact_person_role: '',
  second_contact_name: '',
  second_contact_phone: '',
  second_contact_role: '',
  contact_person_email: '',
  scent_id: null,
  scent_other: null,
  access_instructions: '',
  status: 'active',
  ladder_required: 'none',
  waze_url: '',
  load_equipment: '',
  // A new site is on no fixed route until it is added to one (מסלולים קבועים)
  in_general_round: false,
  customers: [],
}

export default function SitesPage() {
  const [editing, setEditing] = useState<SiteDetail | 'new' | null>(null)
  if (editing) return <SiteForm site={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
  return <SiteList onEdit={setEditing} />
}

// ============================================================================ route order

/** The company's geographic route: drag sites into order. Every list in the system follows it. */
// ============================================================================ list

function SiteList({ onEdit }: { onEdit: (site: SiteDetail | 'new') => void }) {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('active')
  const [city, setCity] = useState('')
  const queryClient = useQueryClient()
  const { confirm, alert, toast } = useFeedback()
  const sites = useQuery({
    queryKey: ['sites', 'list', q, status, city],
    queryFn: () => api.get<SiteListItem[]>('/sites', { q, city, status }),
    placeholderData: (prev) => prev,
  })
  const cities = useQuery({ queryKey: ['sites', 'cities'], queryFn: () => api.get<string[]>('/sites/cities') })
  // Every site, for the list that opens from the search box
  const allSites = useQuery({
    queryKey: ['sites', 'list', '', status, ''],
    queryFn: () => api.get<SiteListItem[]>('/sites', { status }),
  })

  const openEdit = async (id: number) => {
    try {
      onEdit(await api.get<SiteDetail>(`/sites/${id}`))
    } catch (error) {
      toast(errorMessage(error), 'error')
    }
  }

  const toggle = async (site: SiteListItem) => {
    try {
      if (site.status === 'active') {
        const ok = await confirm({
          title: 'אישור השבתה',
          message: `האם להשבית את "${site.name}"?\nההיסטוריה המלאה תישמר אך האתר יוסתר מהתצוגות הפעילות.`,
          tone: 'warning',
          confirmLabel: 'השבתה',
        })
        if (!ok) return
        try {
          await api.post(`/sites/${site.id}/deactivate`)
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== 'active_devices') throw error
          const devices = (error.data.devices as string[]).join(', ')
          const force = await confirm({
            title: 'מכשירים פעילים משויכים',
            message: `המכשירים הפעילים הבאים עדיין משויכים לאתר:\n${devices}\n\nהאם להמשיך ולהשבית את האתר בכל זאת?`,
            tone: 'warning',
            confirmLabel: 'השבתה בכל זאת',
          })
          if (!force) return
          await api.post(`/sites/${site.id}/deactivate`, undefined, { force: true })
        }
        toast('האתר הושבת. ההיסטוריה שלו עדיין זמינה.')
      } else {
        const ok = await confirm({
          title: 'אישור הפעלה',
          message: `האם להפעיל מחדש את "${site.name}"?\nהאתר יחזור להופיע בתצוגות הפעילות.`,
        })
        if (!ok) return
        await api.post(`/sites/${site.id}/activate`)
        toast('האתר הופעל מחדש.')
      }
      await queryClient.invalidateQueries({ queryKey: ['sites'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    } catch (error) {
      await alert({ title: 'שגיאה', message: errorMessage(error), tone: 'error' })
    }
  }

  const rows = sites.data ?? []
  return (
    <>
      <PageHeader
        title="ניהול אתרים"
        back="/ops"
        actions={
          <>
            <Button icon={<Plus className="size-4" />} onClick={() => onEdit('new')}>
              הוספת אתר חדש
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-col gap-3 rounded-xl border border-line bg-card p-3 sm:flex-row sm:items-center">
        <div className="flex-1">
          <SiteSearchBox
            value={q}
            onChange={setQ}
            onPick={(site) => setQ(site.name)}
            options={(allSites.data ?? []).map((site) => ({
              id: site.id,
              name: site.name,
              address: [site.address, site.city].filter(Boolean).join(', '),
            }))}
            placeholder="חיפוש לפי שם, כתובת או עיר"
          />
        </div>
        <FilterSelect
          label="עיר:"
          value={city}
          onChange={setCity}
          options={[{ value: '', label: 'כל הערים' }, ...(cities.data ?? []).map((c) => ({ value: c, label: c }))]}
        />
        <FilterSelect
          label="סטטוס:"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'active', label: 'פעיל' },
            { value: 'inactive', label: 'לא פעיל' },
            { value: 'all', label: 'הכל' },
          ]}
        />
        {(q || city || status !== 'active') && (
          <Button variant="ghost" size="sm" onClick={() => (setQ(''), setCity(''), setStatus('active'))}>
            ניקוי סינון
          </Button>
        )}
      </div>
      {sites.isPending ? (
        <Spinner />
      ) : sites.isError ? (
        <Alert>{errorMessage(sites.error)}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>לא נמצאו אתרים מתאימים</EmptyState>
      ) : (
        <>
          <p className="mb-2 text-sm text-muted">{rows.length === 1 ? 'נמצא אתר אחד' : `נמצאו ${rows.length} אתרים`}</p>
          <DataTable
            rows={rows}
            rowKey={(s) => s.id}
            columns={[
              {
                key: 'name',
                header: 'שם האתר',
                primary: true,
                render: (s) => (
                  <>
                    {s.name}
                    {!s.in_general_round && (
                      <span className="ms-2 whitespace-nowrap text-xs font-normal text-muted">(לא במסלול קבוע)</span>
                    )}
                  </>
                ),
              },
              { key: 'address', header: 'כתובת', render: (s) => s.address ?? '-' },
              { key: 'city', header: 'עיר', render: (s) => s.city },
              { key: 'scent', header: 'ריח', render: (s) => s.scent.name },
              {
                key: 'ladder',
                header: 'סולם',
                render: (s) => ladderList(s.ladder_required, s.other_device_ladders),
              },
              {
                key: 'contact',
                header: 'איש קשר',
                // Tapping the name or the number calls the contact
                render: (s) =>
                  s.contact_person_name || s.second_contact_name ? (
                    <div className="space-y-0.5">
                      {s.contact_person_name && (
                        <div>
                          <CallLink phone={s.contact_person_phone}>{contactLabel(s.contact_person_name, s.contact_person_role)}</CallLink>
                        </div>
                      )}
                      {s.second_contact_name && (
                        <div>
                          <CallLink phone={s.second_contact_phone}>{contactLabel(s.second_contact_name, s.second_contact_role)}</CallLink>
                        </div>
                      )}
                    </div>
                  ) : (
                    '-'
                  ),
              },
              {
                key: 'phone',
                header: 'טלפון',
                render: (s) =>
                  s.contact_person_phone || s.second_contact_phone ? (
                    <div className="space-y-0.5">
                      {[s.contact_person_phone, s.second_contact_phone].filter(Boolean).map((phone) => (
                        <div key={phone}>
                          <CallLink phone={phone}>
                            <Ltr>{phone}</Ltr>
                          </CallLink>
                        </div>
                      ))}
                    </div>
                  ) : (
                    '-'
                  ),
              },
              {
                key: 'devices',
                header: 'מכשירים',
                render: (s) => (
                  <Link to={`/ops/devices?site=${s.id}`} className="font-semibold text-accent hover:underline">
                    {s.active_device_count}
                  </Link>
                ),
              },
              { key: 'status', header: 'סטטוס', render: (s) => <SiteStatusBadge status={s.status} /> },
            ]}
            actions={(s) => (
              <>
                <Button size="sm" variant="secondary" onClick={() => void openEdit(s.id)}>
                  עריכה
                </Button>
                <Button size="sm" variant={s.status === 'active' ? 'danger' : 'neutral'} onClick={() => void toggle(s)}>
                  {s.status === 'active' ? 'השבתה' : 'הפעלה'}
                </Button>
              </>
            )}
          />
        </>
      )}
    </>
  )
}

/** Calls the contact when tapped (a phone opens the dialer); plain text without a number. */
function CallLink({ phone, children }: { phone: string | null; children: ReactNode }) {
  if (!phone) return <>{children}</>
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="font-semibold text-accent hover:underline">
      {children}
    </a>
  )
}

// ============================================================================ form

function SiteForm({ site, onDone }: { site: SiteDetail | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { confirm, toast } = useFeedback()
  const scents = useScents()
  const [form, setForm] = useState<SiteInput>(
    site
      ? {
          name: site.name,
          address: site.address ?? '',
          city: site.city,
          route_group: site.route_group,
          fixed_order_group: site.fixed_order_group ?? '',
          geographic_area: site.geographic_area,
          contact_person_name: site.contact_person_name ?? '',
          contact_person_phone: site.contact_person_phone ?? '',
          contact_person_role: site.contact_person_role ?? '',
          second_contact_name: site.second_contact_name ?? '',
          second_contact_phone: site.second_contact_phone ?? '',
          second_contact_role: site.second_contact_role ?? '',
          contact_person_email: site.contact_person_email ?? '',
          scent_id: site.scent.id,
          scent_other: null,
          access_instructions: site.access_instructions ?? '',
          status: site.status,
          ladder_required: site.ladder_required,
          waze_url: site.waze_url ?? '',
          load_equipment: site.load_equipment ?? '',
          in_general_round: site.in_general_round,
          customers: site.customers.map(({ name, email }) => ({ name, email })),
        }
      : EMPTY,
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const set = <K extends keyof SiteInput>(key: K, value: SiteInput[K]) => setForm((f) => ({ ...f, [key]: value }))

  const body = () => ({
    ...form,
    route_group: form.route_group || null,
    ...scentPayload({ id: form.scent_id, other: form.scent_other }),
  })
  const save = useMutation({
    mutationFn: async (confirmDuplicate: boolean) =>
      site
        ? api.put<SiteDetail>(`/sites/${site.id}`, body())
        : api.post<SiteDetail>('/sites', body(), confirmDuplicate ? { confirm_duplicate_address: true } : undefined),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ['sites'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      await queryClient.invalidateQueries({ queryKey: ['scents'] }) // an "אחר" scent may have been added
      toast(site ? 'האתר עודכן בהצלחה.' : `האתר "${saved.name}" נוצר בהצלחה.`)
      onDone()
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'duplicate_address') {
        const ok = await confirm({
          title: 'אתר כפול',
          message: `${error.message}\nלשמור בכל זאת אתר נוסף באותה כתובת?`,
          tone: 'warning',
          confirmLabel: 'שמירה בכל זאת',
        })
        if (ok) save.mutate(true)
        return
      }
      setErrors(error instanceof ApiError ? error.fields : {})
      setFormError(errorMessage(error))
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const local: Record<string, string> = {}
    if (!form.name.trim()) local.name = 'נדרש שם לאתר.'
    if (!form.city.trim()) local.city = 'נדרשת עיר.'
    if (form.scent_other !== null ? !form.scent_other.trim() : !form.scent_id)
      local.scent_id = form.scent_other !== null ? 'יש להקליד את שם הריח.' : 'נדרש לבחור ריח.'
    setErrors(local)
    setFormError(Object.keys(local).length ? 'יש לתקן את השדות המסומנים.' : null)
    if (Object.keys(local).length === 0) save.mutate(false)
  }

  if (scents.isPending) return <Spinner />

  return (
    <>
      <PageHeader title={site ? `עריכת אתר - ${site.name}` : 'יצירת אתר חדש'} />
      <form onSubmit={submit} noValidate className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card title="פרטי האתר">
          <div className="grid gap-4 sm:grid-cols-2">
            {formError && (
              <div className="sm:col-span-2">
                <Alert>{formError}</Alert>
              </div>
            )}
            <TextInput label="שם האתר" required value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} maxLength={100} />
            <TextInput
              label="כתובת (רחוב ומספר)"
              value={form.address}
              onChange={(e) => set('address', e.target.value)}
              error={errors.address}
              hint="רשות - אם האתר ידוע רק בשמו"
              maxLength={300}
            />
            <TextInput label="עיר" required value={form.city} onChange={(e) => set('city', e.target.value)} error={errors.city} maxLength={80} />
            <ContactFields
              title="איש קשר"
              hint="רשות - לא בכל אתר יש איש קשר"
              name={form.contact_person_name}
              phone={form.contact_person_phone}
              role={form.contact_person_role}
              onChange={(patch) =>
                setForm((f) => ({
                  ...f,
                  ...(patch.name !== undefined && { contact_person_name: patch.name }),
                  ...(patch.phone !== undefined && { contact_person_phone: patch.phone }),
                  ...(patch.role !== undefined && { contact_person_role: patch.role }),
                }))
              }
              errors={{ name: errors.contact_person_name, phone: errors.contact_person_phone, role: errors.contact_person_role }}
            />
            <ContactFields
              title="איש קשר נוסף"
              hint="רשות"
              name={form.second_contact_name}
              phone={form.second_contact_phone}
              role={form.second_contact_role}
              onChange={(patch) =>
                setForm((f) => ({
                  ...f,
                  ...(patch.name !== undefined && { second_contact_name: patch.name }),
                  ...(patch.phone !== undefined && { second_contact_phone: patch.phone }),
                  ...(patch.role !== undefined && { second_contact_role: patch.role }),
                }))
              }
              errors={{ name: errors.second_contact_name, phone: errors.second_contact_phone, role: errors.second_contact_role }}
            />
            <ScentField
              value={{ id: form.scent_id, other: form.scent_other }}
              onChange={(v) => setForm((f) => ({ ...f, scent_id: v.id, scent_other: v.other }))}
              error={errors.scent_id ?? errors.scent_other}
            />
            <SelectInput
              label="סולם נדרש"
              value={form.ladder_required}
              onChange={(e) => set('ladder_required', e.target.value as SiteInput['ladder_required'])}
              options={options(ladderLabel)}
            />
            <SelectInput
              label="סטטוס"
              value={form.status}
              onChange={(e) => set('status', e.target.value as SiteInput['status'])}
              options={[
                { value: 'active', label: 'פעיל' },
                { value: 'inactive', label: 'לא פעיל' },
              ]}
            />
            <TextInput
              label="קישור Waze"
              type="url"
              dir="ltr"
              className="sm:col-span-2 [&_input]:text-left"
              value={form.waze_url}
              onChange={(e) => set('waze_url', e.target.value)}
              error={errors.waze_url}
              placeholder="https://waze.com/ul/..."
              maxLength={300}
            />
            <TextInput
              label="ציוד מיוחד להעמסה"
              className="sm:col-span-2"
              value={form.load_equipment}
              onChange={(e) => set('load_equipment', e.target.value)}
              error={errors.load_equipment}
              hint="למשל מפתח - יופיע ברשימת ההעמסה של כל סבב שכולל את האתר"
              maxLength={300}
            />
            <TextArea
              label="הוראות גישה"
              className="sm:col-span-2"
              value={form.access_instructions}
              onChange={(e) => set('access_instructions', e.target.value)}
              error={errors.access_instructions}
              maxLength={2000}
            />
          </div>
        </Card>
        <CustomersCard customers={form.customers} onChange={(c) => set('customers', c)} error={errors.customers} />
        <div className="flex flex-wrap gap-3 lg:col-span-2">
          <Button type="submit" size="lg" loading={save.isPending}>
            {site ? 'שמירת השינויים' : 'יצירת האתר'}
          </Button>
          <Button variant="neutral" size="lg" onClick={onDone}>
            ביטול
          </Button>
        </div>
      </form>
    </>
  )
}

type ContactPatch = Partial<Record<'name' | 'phone' | 'role', string>>

/** A site contact: name, phone and role (מנהל / מנהל תחזוקה / אחר - typed in). */
function ContactFields({
  title,
  hint,
  name,
  phone,
  role,
  onChange,
  errors,
}: {
  title: string
  hint: string
  name: string
  phone: string
  role: string
  onChange: (patch: ContactPatch) => void
  errors: Record<'name' | 'phone' | 'role', string | undefined>
}) {
  const [other, setOther] = useState(role !== '' && !contactRoles.includes(role))
  return (
    <fieldset className="grid gap-4 rounded-lg border border-line p-3 sm:col-span-2 sm:grid-cols-3">
      <legend className="px-1 text-sm font-semibold">
        {title} <span className="font-normal text-muted">({hint})</span>
      </legend>
      <TextInput label={`שם ${title}`} value={name} onChange={(e) => onChange({ name: e.target.value })} error={errors.name} maxLength={50} />
      <TextInput
        label={`טלפון ${title}`}
        type="tel"
        inputMode="tel"
        dir="ltr"
        className="[&_input]:text-right"
        value={phone}
        onChange={(e) => onChange({ phone: e.target.value })}
        error={errors.phone}
        maxLength={20}
      />
      <div className="space-y-2">
        <SelectInput
          label={`תפקיד ${title}`}
          placeholder="ללא"
          value={other ? 'other' : role}
          options={[...contactRoles.map((r) => ({ value: r, label: r })), { value: 'other', label: 'אחר' }]}
          onChange={(e) => {
            const value = e.target.value
            setOther(value === 'other')
            onChange({ role: value === 'other' ? '' : value })
          }}
          error={other ? undefined : errors.role}
        />
        {other && (
          <TextInput
            label={`תפקיד אחר - ${title}`}
            value={role}
            onChange={(e) => onChange({ role: e.target.value })}
            error={errors.role}
            placeholder="למשל אחראי משמרת"
            maxLength={50}
          />
        )}
      </div>
    </fieldset>
  )
}

/** Scent picker ("אחר" types a new one in) with deleting the chosen scent from the list. */
function ScentField({ value, onChange, error }: { value: ScentChoice; onChange: (v: ScentChoice) => void; error?: string }) {
  const scents = useScents()
  const queryClient = useQueryClient()
  const { confirm, alert } = useFeedback()

  const remove = async () => {
    const scent = scents.data?.find((s) => s.id === value.id)
    if (!scent) return
    if (!(await confirm({ title: 'אישור מחיקה', message: `האם למחוק את הריח "${scent.name}"?`, tone: 'warning', confirmLabel: 'מחיקה' }))) return
    try {
      await api.delete(`/materials/${scent.id}`)
      await queryClient.invalidateQueries({ queryKey: ['scents'] })
      onChange({ id: null, other: null })
    } catch (e) {
      await alert({ title: 'הריח בשימוש', message: errorMessage(e), tone: 'warning' })
    }
  }

  return (
    <div className="space-y-1">
      <ScentSelect value={value} onChange={onChange} placeholder="בחירת ריח" required error={error} />
      {value.id && (
        <button type="button" className="text-sm text-red-700 hover:underline" onClick={() => void remove()}>
          מחיקת הריח הנבחר מהרשימה
        </button>
      )}
    </div>
  )
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function CustomersCard({ customers, onChange, error }: { customers: Customer[]; onChange: (c: Customer[]) => void; error?: string }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const add = () => {
    if (!name.trim()) return setLocalError('יש להקליד שם לקוח.')
    if (!EMAIL.test(email.trim())) return setLocalError('כתובת מייל לא תקינה (לדוגמה name@company.co.il).')
    if (customers.some((c) => c.email.toLowerCase() === email.trim().toLowerCase()))
      return setLocalError('כתובת המייל הזו כבר מקושרת לאתר.')
    onChange([...customers, { name: name.trim(), email: email.trim() }])
    setName('')
    setEmail('')
    setLocalError(null)
  }

  return (
    <Card title="לקוחות לעדכון במייל">
      <p className="mb-3 text-sm text-muted">בסיום כל ביקור באתר יישלח להם מייל עדכון קצר (בלי פרטי תקלות). נשמר יחד עם האתר.</p>
      {customers.length === 0 ? (
        <p className="mb-3 text-sm text-muted">אין לקוחות מקושרים.</p>
      ) : (
        <ul className="mb-4 divide-y divide-line rounded-lg border border-line">
          {customers.map((c) => (
            <li key={c.email} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <div className="min-w-0">
                <div className="font-semibold">{c.name}</div>
                <div className="truncate text-muted ltr">{c.email}</div>
              </div>
              <button
                type="button"
                onClick={() => onChange(customers.filter((x) => x !== c))}
                className="rounded p-1.5 text-muted hover:bg-red-50 hover:text-red-700"
                aria-label={`הסרת ${c.name}`}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-3">
        {(localError || error) && <Alert>{localError ?? error}</Alert>}
        <TextInput label="שם הלקוח" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        <TextInput
          label="כתובת מייל"
          type="email"
          dir="ltr"
          className="[&_input]:text-left"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
        />
        <Button variant="secondary" className="w-full" icon={<Plus className="size-4" />} onClick={add}>
          הוספת לקוח
        </Button>
      </div>
    </Card>
  )
}
