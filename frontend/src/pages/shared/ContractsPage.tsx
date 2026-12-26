import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { ContractStatusBadge } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { PageHeader } from '../../components/layout'
import { DataTable } from '../../components/table'
import { Alert, Button, Card, EmptyState, SelectInput, Spinner, TextInput } from '../../components/ui'
import { SiteCombobox } from '../../components/SiteCombobox'
import { ApiError, api, errorMessage } from '../../lib/api'
import { addDaysIso, formatDate, formatMoney, todayIso } from '../../lib/format'
import { contractStatusLabel } from '../../lib/labels'
import { useSiteOptions } from '../../lib/queries'
import type { Contract, ContractStatus } from '../../lib/types'

// The statuses the contract screen offered
const STATUS_OPTIONS = (['active', 'expired', 'pending_renewal'] as const).map((value) => ({
  value,
  label: contractStatusLabel[value],
}))

export default function ContractsPage() {
  const [editing, setEditing] = useState<Contract | 'new' | null>(null)
  const queryClient = useQueryClient()
  const { confirm, alert, toast } = useFeedback()
  const contracts = useQuery({ queryKey: ['contracts'], queryFn: () => api.get<Contract[]>('/contracts') })

  if (editing) return <ContractForm contract={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />

  const remove = async (c: Contract) => {
    if (!(await confirm({ title: 'אישור מחיקה', message: 'האם אתה בטוח שברצונך למחוק חוזה זה?', tone: 'warning', confirmLabel: 'מחיקה' }))) return
    try {
      await api.delete(`/contracts/${c.id}`)
      await queryClient.invalidateQueries({ queryKey: ['contracts'] })
      toast('חוזה נמחק בהצלחה.')
    } catch (error) {
      await alert({ title: 'שגיאה', message: errorMessage(error), tone: 'error' })
    }
  }

  const rows = contracts.data ?? []
  return (
    <>
      <PageHeader
        title="ניהול חוזים"
        back="/marketing"
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            חוזה חדש
          </Button>
        }
      />
      {contracts.isPending ? (
        <Spinner />
      ) : contracts.isError ? (
        <Alert>{errorMessage(contracts.error)}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>אין חוזים</EmptyState>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(c) => c.id}
          columns={[
            { key: 'site', header: 'אתר', primary: true, render: (c) => c.site.name },
            { key: 'start', header: 'תאריך התחלה', render: (c) => formatDate(c.start_date) },
            { key: 'end', header: 'תאריך סיום', render: (c) => formatDate(c.end_date) },
            { key: 'fee', header: 'עלות חודשית', render: (c) => formatMoney(c.monthly_fee) },
            { key: 'status', header: 'סטטוס', render: (c) => <ContractStatusBadge status={c.status} /> },
          ]}
          actions={(c) => (
            <>
              <Button size="sm" variant="secondary" onClick={() => setEditing(c)}>
                עריכה
              </Button>
              <Button size="sm" variant="danger" onClick={() => void remove(c)}>
                מחיקה
              </Button>
            </>
          )}
        />
      )}
    </>
  )
}

function ContractForm({ contract, onDone }: { contract: Contract | null; onDone: () => void }) {
  const sites = useSiteOptions()
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const start = todayIso()
  const [form, setForm] = useState({
    site_id: String(contract?.site.id ?? ''),
    start_date: contract?.start_date ?? start,
    end_date: contract?.end_date ?? addDaysIso(start, 364),
    monthly_fee: contract?.monthly_fee ?? '',
    status: contract?.status ?? ('active' as ContractStatus),
  })
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }))
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        site_id: Number(form.site_id) || 0,
        // Fields the screen does not edit keep their stored values
        billing_cycle: contract?.billing_cycle ?? 'monthly',
        service_terms: contract?.service_terms ?? null,
        renewal_terms: contract?.renewal_terms ?? null,
      }
      return contract ? api.put<Contract>(`/contracts/${contract.id}`, body) : api.post<Contract>('/contracts', body)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['contracts'] })
      toast(contract ? 'חוזה עודכן בהצלחה.' : 'חוזה נוצר בהצלחה.')
      onDone()
    },
  })
  const fields = save.error instanceof ApiError ? save.error.fields : {}
  const siteOptions = [...(sites.data ?? [])]
  if (contract && !siteOptions.some((o) => o.id === contract.site.id)) {
    siteOptions.push({ id: contract.site.id, name: contract.site.name, address: contract.site_address, active_device_count: 0 })
  }

  return (
    <>
      <PageHeader title={contract ? `עריכת חוזה - ${contract.site.name}` : 'חוזה חדש'} />
      <form
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          save.mutate()
        }}
        className="max-w-3xl"
      >
        <Card>
          <div className="grid gap-4 sm:grid-cols-2">
            {save.isError && (
              <div className="sm:col-span-2">
                <Alert>{errorMessage(save.error)}</Alert>
              </div>
            )}
            <SiteCombobox
              label="אתר"
              required
              options={siteOptions}
              value={form.site_id ? Number(form.site_id) : null}
              onChange={(id) => set('site_id', id ? String(id) : '')}
              error={fields.site_id}
            />
            <TextInput label="עלות חודשית (₪)" required inputMode="decimal" value={form.monthly_fee} onChange={(e) => set('monthly_fee', e.target.value)} error={fields.monthly_fee} />
            <TextInput label="תאריך התחלה" type="date" required value={form.start_date} onChange={(e) => set('start_date', e.target.value)} error={fields.start_date} />
            <TextInput label="תאריך סיום" type="date" required value={form.end_date} onChange={(e) => set('end_date', e.target.value)} error={fields.end_date} />
            <SelectInput label="סטטוס" value={form.status} onChange={(e) => set('status', e.target.value)} options={STATUS_OPTIONS} />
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
