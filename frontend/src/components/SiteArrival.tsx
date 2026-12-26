import { Navigation, Phone } from 'lucide-react'
import { contactLabel, ladderList } from '../lib/labels'
import type { StopDevice, StopSite } from '../lib/types'
import { Ltr } from './layout'
import { Badge, Button } from './ui'

/**
 * Everything needed to reach a site and get in, for someone who has never been there:
 * Waze, the contact (tap to call), what to bring, which ladders, and the access instructions.
 */
export function SiteArrival({ site, devices }: { site: StopSite; devices: StopDevice[] }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {site.waze_url ? (
          <a href={site.waze_url} target="_blank" rel="noopener noreferrer">
            <Button icon={<Navigation className="size-4" />}>ניווט ב-Waze</Button>
          </a>
        ) : (
          <Badge>אין קישור Waze</Badge>
        )}
        <Badge tone="blue">סולם: {ladderList(site.ladder_required, devices.map((d) => d.ladder_required))}</Badge>
        {site.load_equipment && <Badge tone="amber">לקחת: {site.load_equipment}</Badge>}
        <Contact name={site.contact_person_name} phone={site.contact_person_phone} role={site.contact_person_role} />
        <Contact name={site.second_contact_name} phone={site.second_contact_phone} role={site.second_contact_role} />
      </div>
      {site.access_instructions && (
        <div className="rounded-lg bg-amber-50 p-3 text-sm leading-relaxed">
          <strong className="mb-1 block">הוראות גישה</strong>
          <span className="whitespace-pre-line">{site.access_instructions}</span>
        </div>
      )}
    </div>
  )
}

/** A site contact with their role; tapping calls them. */
function Contact({ name, phone, role }: { name: string | null | undefined; phone: string | null | undefined; role: string | null | undefined }) {
  const who = contactLabel(name, role)
  if (!phone) return who ? <span className="text-sm">איש קשר: {who}</span> : null
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 text-sm font-semibold text-accent">
      <Phone className="size-3.5" aria-hidden />
      {who ? `${who} · ` : 'טלפון: '}
      <Ltr>{phone}</Ltr>
    </a>
  )
}
