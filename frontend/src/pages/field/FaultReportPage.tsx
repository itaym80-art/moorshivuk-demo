import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'
import { useMe } from '../../auth/auth'
import { FaultPartPicker } from '../../components/FaultPartPicker'
import { ActiveBadge, ScentTag } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { Ltr, PageHeader } from '../../components/layout'
import { PhotoPicker } from '../../components/photos'
import { Alert, Button, Card, SelectInput, Spinner, TextArea, cx } from '../../components/ui'
import { SiteCombobox } from '../../components/SiteCombobox'
import { api, errorMessage } from '../../lib/api'
import { options, severityLabel } from '../../lib/labels'
import { useSiteOptions } from '../../lib/queries'
import type { Fault, FaultSeverity, SiteDevices } from '../../lib/types'

/** Report New Fault - the technician's primary standalone action. */
export default function FaultReportPage() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { alert } = useFeedback()
  const sites = useSiteOptions()
  const [siteId, setSiteId] = useState<number | null>(null)
  const [deviceId, setDeviceId] = useState<number | null>(null)
  const [severity, setSeverity] = useState<FaultSeverity | ''>('')
  const [description, setDescription] = useState('')
  const [partIds, setPartIds] = useState<number[]>([])
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const devices = useQuery({
    queryKey: ['visit-devices', siteId],
    queryFn: () => api.get<SiteDevices>(`/sites/${siteId}/devices-for-visit`),
    enabled: siteId !== null,
  })

  const submit = useMutation({
    mutationFn: () =>
      api.post<Fault>('/faults', {
        site_id: siteId,
        device_id: deviceId,
        severity,
        description,
        photo_id: photoId,
        part_ids: partIds,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      await alert({ title: 'הצלחה', message: 'התקלה דווחה בהצלחה.', tone: 'success' })
      navigate('/field')
    },
    onError: (e) => setError(errorMessage(e)),
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!siteId) return setError('יש לבחור אתר.')
    if (!severity) return setError('יש לבחור חומרה.')
    if (!description.trim()) return setError('יש להזין תיאור של התקלה.')
    setError(null)
    submit.mutate()
  }

  return (
    <>
      <PageHeader title="דיווח על תקלה חדשה" subtitle={`מדווח/ת: ${me?.full_name ?? ''}`} back="/field" />
      {sites.isPending ? (
        <Spinner />
      ) : (
        <form onSubmit={onSubmit} noValidate className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <Card>
            <div className="space-y-4">
              {error && <Alert>{error}</Alert>}
              <SiteCombobox
                label="אתר"
                required
                options={sites.data ?? []}
                value={siteId}
                onChange={(id) => {
                  setSiteId(id)
                  setDeviceId(null)
                }}
              />
              <SelectInput
                label="מכשיר"
                value={deviceId ?? ''}
                onChange={(e) => setDeviceId(e.target.value ? Number(e.target.value) : null)}
                options={(devices.data?.devices ?? []).map((d) => ({
                  value: d.id,
                  label: `${d.serial_number}${d.location ? ` · ${d.location}` : ''}`,
                }))}
                placeholder={siteId ? 'כללי - האתר' : 'יש לבחור אתר קודם'}
                disabled={!siteId}
                hint="רשות - אם התקלה במכשיר מסוים"
              />
              <SelectInput
                label="חומרה"
                required
                value={severity}
                onChange={(e) => setSeverity(e.target.value as FaultSeverity)}
                options={options(severityLabel)}
                placeholder="בחירת חומרה"
              />
              <FaultPartPicker value={partIds} onChange={setPartIds} />
              <TextArea label="תיאור התקלה" required rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
              <PhotoPicker value={photoId} onChange={setPhotoId} />
              <Button type="submit" size="lg" className="w-full sm:w-auto" loading={submit.isPending}>
                שליחת הדיווח
              </Button>
            </div>
          </Card>
          <Card title="מכשירים באתר">
            {!siteId ? (
              <p className="text-sm text-muted">יש לבחור אתר כדי לראות את המכשירים בו.</p>
            ) : devices.isPending ? (
              <Spinner />
            ) : (devices.data?.devices.length ?? 0) === 0 ? (
              <p className="text-sm text-muted">לא נמצאו מכשירים באתר זה.</p>
            ) : (
              <ul className="divide-y divide-line">
                {devices.data?.devices.map((d) => (
                  <li key={d.id}>
                    {/* Tapping a device picks it for the report */}
                    <button
                      type="button"
                      aria-pressed={deviceId === d.id}
                      onClick={() => setDeviceId(deviceId === d.id ? null : d.id)}
                      className={cx('w-full rounded px-2 py-2 text-right text-sm hover:bg-chip/50', deviceId === d.id && 'bg-chip ring-1 ring-accent')}
                    >
                      <span className="flex items-center justify-between">
                        <Ltr>{d.serial_number}</Ltr>
                        <ActiveBadge active />
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-muted">
                        {d.scent && <ScentTag scent={d.scent} size="sm" />}
                        {d.location}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </form>
      )}
    </>
  )
}
