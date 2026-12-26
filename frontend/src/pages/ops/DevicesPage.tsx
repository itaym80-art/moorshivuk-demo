import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ActiveBadge, ScentTag, ServiceCountdown } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { Ltr, PageHeader } from '../../components/layout'
import { DataTable } from '../../components/table'
import { Alert, Button, Card, EmptyState, FilterSelect, SelectInput, Spinner, TextInput } from '../../components/ui'
import { ScentSelect, scentPayload } from '../../components/ScentSelect'
import { SiteCombobox } from '../../components/SiteCombobox'
import { ApiError, api, errorMessage } from '../../lib/api'
import { ladderLabel, options, serviceIntervalLabel, serviceIntervalOptions } from '../../lib/labels'
import { useSiteOptions } from '../../lib/queries'
import type { Device, Ladder, ServiceInterval } from '../../lib/types'
import { todayIso } from '../../lib/format'

export default function DevicesPage() {
  const [params, setParams] = useSearchParams()
  const siteFilter = params.get('site') ?? ''
  const [status, setStatus] = useState('active')
  const [editing, setEditing] = useState<Device | 'new' | null>(null)
  const sites = useSiteOptions()
  const queryClient = useQueryClient()
  const { confirm, toast, alert } = useFeedback()

  const devices = useQuery({
    queryKey: ['devices', siteFilter, status],
    queryFn: () => api.get<Device[]>('/devices', { site_id: siteFilter, status }),
    placeholderData: (prev) => prev,
  })

  if (editing) {
    return (
      <DeviceForm
        device={editing === 'new' ? null : editing}
        defaultSiteId={siteFilter ? Number(siteFilter) : null}
        onDone={() => setEditing(null)}
      />
    )
  }

  const toggle = async (d: Device) => {
    const ok = await confirm(
      d.is_active
        ? {
            title: 'אישור השבתה',
            message: `האם להשבית את המכשיר ${d.serial_number}?\nהמכשיר יסומן כלא פעיל וההיסטוריה שלו תישמר.`,
            tone: 'warning',
            confirmLabel: 'השבתה',
          }
        : { title: 'אישור הפעלה', message: `האם להפעיל מחדש את המכשיר ${d.serial_number}?` },
    )
    if (!ok) return
    try {
      await api.post(`/devices/${d.id}/${d.is_active ? 'deactivate' : 'activate'}`)
      toast(d.is_active ? 'המכשיר הושבת. ההיסטוריה שלו עדיין זמינה.' : 'המכשיר הופעל מחדש.')
      await queryClient.invalidateQueries({ queryKey: ['devices'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    } catch (error) {
      await alert({ title: 'שגיאה', message: errorMessage(error), tone: 'error' })
    }
  }

  const rows = devices.data ?? []
  const clear = () => {
    setParams({})
    setStatus('active')
  }

  return (
    <>
      <PageHeader
        title="ניהול מכשירים"
        back="/ops"
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            הוספת מכשיר חדש
          </Button>
        }
      />
      <div className="mb-4 grid gap-3 rounded-xl border border-line bg-card p-3 sm:grid-cols-2 lg:grid-cols-[auto_auto_auto] lg:justify-start lg:items-center">
        <SiteCombobox
          inline
          label="אתר:"
          emptyLabel="כל האתרים"
          options={sites.data ?? []}
          value={siteFilter ? Number(siteFilter) : null}
          onChange={(id) => setParams(id ? { site: String(id) } : {})}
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
        <Button variant="ghost" size="sm" onClick={clear}>
          ניקוי סינון
        </Button>
      </div>
      {devices.isPending ? (
        <Spinner />
      ) : devices.isError ? (
        <Alert>{errorMessage(devices.error)}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>לא נמצאו מכשירים מתאימים</EmptyState>
      ) : (
        <>
          <p className="mb-2 text-sm text-muted">{rows.length === 1 ? 'נמצא מכשיר אחד' : `נמצאו ${rows.length} מכשירים`}</p>
          <DataTable
            rows={rows}
            rowKey={(d) => d.id}
            columns={[
              { key: 'serial', header: 'מספר סידורי', primary: true, className: 'whitespace-nowrap', render: (d) => <Ltr>{d.serial_number}</Ltr> },
              { key: 'site', header: 'אתר', render: (d) => d.site?.name ?? '(ללא שיוך לאתר)' },
              { key: 'location', header: 'מיקום באתר', render: (d) => d.location ?? '-' },
              { key: 'scent', header: 'ריח', render: (d) => (d.effective_scent ? <ScentTag scent={d.effective_scent} size="sm" /> : '-') },
              { key: 'ladder', header: 'סולם', render: (d) => ladderLabel[d.ladder_required] },
              { key: 'interval', header: 'תדירות טיפול', className: 'whitespace-nowrap', render: (d) => serviceIntervalLabel[d.service_interval_rounds] },
              {
                key: 'next',
                header: 'טיפול הבא',
                render: (d) => <ServiceCountdown rounds={d.rounds_until_service} />,
              },
              { key: 'status', header: 'סטטוס', render: (d) => <ActiveBadge active={d.is_active} /> },
            ]}
            actions={(d) => (
              <>
                <Button size="sm" variant="secondary" onClick={() => setEditing(d)}>
                  עריכה
                </Button>
                <Button size="sm" variant={d.is_active ? 'danger' : 'neutral'} onClick={() => void toggle(d)}>
                  {d.is_active ? 'השבתה' : 'הפעלה'}
                </Button>
              </>
            )}
          />
        </>
      )}
    </>
  )
}

interface DeviceInput {
  serial_number: string
  site_id: string
  location: string
  scent_id: string
  /** "אחר": a scent typed in (null = picked from the list, or the site's) */
  scent_other: string | null
  ladder_required: Ladder
  installation_date: string
  service_interval_rounds: ServiceInterval
}

function DeviceForm({ device, defaultSiteId, onDone }: { device: Device | null; defaultSiteId: number | null; onDone: () => void }) {
  const sites = useSiteOptions()
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const [form, setForm] = useState<DeviceInput>({
    serial_number: device?.serial_number ?? '',
    site_id: String(device ? (device.site?.id ?? '') : (defaultSiteId ?? '')),
    location: device?.location ?? '',
    // Editing shows the scent the device actually uses (the site's, unless it has its own)
    scent_id: String(device?.scent?.id ?? device?.effective_scent_id ?? ''),
    scent_other: null,
    ladder_required: device?.ladder_required ?? 'none',
    installation_date: device?.installation_date ?? todayIso(),
    service_interval_rounds: device?.service_interval_rounds ?? 1,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = <K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) => setForm((f) => ({ ...f, [key]: value }))

  // A new device gets the site's next number (MS-<site>-<n>) until the user types their own
  const [serialTouched, setSerialTouched] = useState(false)
  const autoSerial = !device && !serialTouched && form.site_id !== ''
  const nextSerial = useQuery({
    queryKey: ['devices', 'next-serial', form.site_id],
    queryFn: () => api.get<{ serial_number: string }>('/devices/next-serial', { site_id: form.site_id }),
    enabled: autoSerial,
    staleTime: 0,
  })
  const serialNumber = autoSerial ? (nextSerial.data?.serial_number ?? '') : form.serial_number

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        serial_number: serialNumber,
        site_id: form.site_id ? Number(form.site_id) : null,
        ...scentPayload({ id: form.scent_id ? Number(form.scent_id) : null, other: form.scent_other }),
        installation_date: form.installation_date || null,
      }
      return device ? api.put<Device>(`/devices/${device.id}`, body) : api.post<Device>('/devices', body)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['devices'] })
      await queryClient.invalidateQueries({ queryKey: ['scents'] }) // an "אחר" scent may have been added
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      await queryClient.invalidateQueries({ queryKey: ['sites'] })
      toast(device ? 'פרטי המכשיר עודכנו.' : 'המכשיר נוסף בהצלחה.')
      onDone()
    },
    onError: (error) => setErrors(error instanceof ApiError ? error.fields : {}),
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!serialNumber.trim()) return setErrors({ serial_number: 'יש להזין מספר סידורי.' })
    if (form.scent_other !== null && !form.scent_other.trim()) return setErrors({ scent_other: 'יש להקליד את שם הריח.' })
    save.mutate()
  }

  // Active sites, plus the device's current site even if it was deactivated since
  const siteOptions = [...(sites.data ?? [])]
  if (device?.site && !siteOptions.some((o) => o.id === device.site?.id)) {
    siteOptions.push({ id: device.site.id, name: `${device.site.name} (לא פעיל)`, address: '', active_device_count: 0 })
  }

  return (
    <>
      <PageHeader title={device ? `עריכת מכשיר ${device.serial_number}` : 'הוספת מכשיר חדש'} />
      <form onSubmit={submit} noValidate className="max-w-3xl">
        <Card>
          <div className="grid gap-4 sm:grid-cols-2">
            {save.isError && (
              <div className="sm:col-span-2">
                <Alert>{errorMessage(save.error)}</Alert>
              </div>
            )}
            <TextInput
              label="מספר סידורי"
              required
              dir="ltr"
              className="[&_input]:text-right"
              value={serialNumber}
              onChange={(e) => {
                setSerialTouched(true)
                set('serial_number', e.target.value)
              }}
              error={errors.serial_number}
              hint={device ? undefined : 'נקבע אוטומטית לפי האתר - אפשר לשנות'}
              maxLength={50}
            />
            <div className="space-y-1">
              <SiteCombobox
                label="אתר משויך"
                emptyLabel="(ללא שיוך לאתר)"
                options={siteOptions}
                value={form.site_id ? Number(form.site_id) : null}
                onChange={(id) => set('site_id', id ? String(id) : '')}
              />
              <p className="text-xs text-muted">אפשר להשאיר ללא שיוך, למשל מכשיר במחסן</p>
            </div>
            <TextInput
              label="תאריך התקנה"
              type="date"
              value={form.installation_date}
              onChange={(e) => set('installation_date', e.target.value)}
              error={errors.installation_date}
            />
            <ScentSelect
              value={{ id: form.scent_id ? Number(form.scent_id) : null, other: form.scent_other }}
              onChange={(v) => setForm((f) => ({ ...f, scent_id: v.id ? String(v.id) : '', scent_other: v.other }))}
              placeholder="(ריח האתר)"
              error={errors.scent_other ?? errors.scent_id}
            />
            <SelectInput
              label="סולם"
              value={form.ladder_required}
              onChange={(e) => set('ladder_required', e.target.value as Ladder)}
              options={options(ladderLabel)}
            />
            <SelectInput
              label="תדירות טיפול"
              value={form.service_interval_rounds}
              onChange={(e) => set('service_interval_rounds', Number(e.target.value) as ServiceInterval)}
              options={serviceIntervalOptions}
              hint="כל ביקור באתר נספר כסבב, מהטיפול האחרון במכשיר"
            />
            <TextInput
              label="מיקום באתר"
              className="sm:col-span-2"
              value={form.location}
              onChange={(e) => set('location', e.target.value)}
              error={errors.location}
              placeholder="לדוגמה: לובי, קומה 2 ליד המעלית"
              maxLength={200}
            />
          </div>
        </Card>
        <div className="mt-4 flex gap-3">
          <Button type="submit" size="lg" loading={save.isPending}>
            שמירה
          </Button>
          <Button variant="neutral" size="lg" onClick={onDone}>
            ביטול
          </Button>
        </div>
      </form>
    </>
  )
}
