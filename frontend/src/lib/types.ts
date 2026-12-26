/** API types - mirror backend/app/api/*.py response models. */

export type Role = 'operations_manager' | 'field_technician' | 'producer' | 'marketing_manager'
export type SiteStatus = 'active' | 'inactive' | 'archived'
export type GeographicArea = 'north' | 'central' | 'south'
export type Ladder = 'none' | 'small' | 'large' | 'on_site'
/** The company's fixed routes (work days) */
export type RouteGroup = 'center' | 'sharon' | 'south'
export type DeviceType = 'scent_standard' | 'scent_premium' | 'air_purifier'
export type VisitStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled'
export type FaultSeverity = 'low' | 'medium' | 'urgent'
export type FaultStatus = 'open' | 'in_progress' | 'resolved' | 'closed'
export type ReporterType = 'field_technician' | 'customer'
export type MaterialCategory = 'scent' | 'cleaning_agent' | 'preservative'
export type MaterialUnit = 'liters' | 'kilograms' | 'units'
export type StockLevel = 'ok' | 'warning' | 'urgent'
export type RoundStatus = 'pending_review' | 'approved' | 'in_transit' | 'completed'
export type ContractStatus = 'active' | 'pending_renewal' | 'expired' | 'cancelled'
export type BillingCycle = 'monthly' | 'quarterly' | 'annual'
export type VehicleStatus = 'available' | 'in_service' | 'maintenance'

/** A device is treated every round, every 2nd round or every 3rd round. */
export type ServiceInterval = 1 | 2 | 3

/** Decimals arrive as strings to keep their precision. */
export type Decimal = string

export interface Ref {
  id: number
  name: string
}

export interface Me {
  id: number
  full_name: string
  phone: string
  role: Role
}

// ---------------------------------------------------------------- sites & devices

export interface Customer {
  id?: number
  name: string
  email: string
}

export interface SiteListItem {
  id: number
  name: string
  /** Street, without the city (null for a place known by its city only) */
  address: string | null
  city: string
  /** Street and city on one line */
  full_address: string
  route_group: RouteGroup
  status: SiteStatus
  scent: Ref
  ladder_required: Ladder
  contact_person_name: string | null
  contact_person_phone: string | null
  contact_person_role: string | null
  second_contact_name: string | null
  second_contact_phone: string | null
  second_contact_role: string | null
  load_equipment: string | null
  /** Off = someone else's site: not chosen by itself for a round or by the route shortcuts */
  in_general_round: boolean
  active_device_count: number
  /** Ladders some of the site's devices need, other than the site's own */
  other_device_ladders: Ladder[]
}

export interface SiteDetail {
  id: number
  name: string
  address: string | null
  city: string
  full_address: string
  route_group: RouteGroup
  fixed_order_group: string | null
  geographic_area: GeographicArea
  contact_person_name: string | null
  contact_person_phone: string | null
  contact_person_role: string | null
  second_contact_name: string | null
  second_contact_phone: string | null
  second_contact_role: string | null
  contact_person_email: string | null
  scent: Ref
  access_instructions: string | null
  status: SiteStatus
  ladder_required: Ladder
  waze_url: string | null
  /** Something to take along for the site (e.g. a key) - listed when loading for a round */
  load_equipment: string | null
  /** Off = someone else's site: not chosen by itself for a round or by the route shortcuts */
  in_general_round: boolean
  customers: Customer[]
  active_device_count: number
}

export interface SiteInput {
  name: string
  address: string
  city: string
  /** '' = by the city */
  route_group: RouteGroup | ''
  /** Sites with the same name keep their order when the route is done in reverse */
  fixed_order_group: string
  geographic_area: GeographicArea
  contact_person_name: string
  contact_person_phone: string
  /** '' = none; "מנהל", "מנהל תחזוקה" or typed in */
  contact_person_role: string
  /** An optional second contact */
  second_contact_name: string
  second_contact_phone: string
  second_contact_role: string
  /** The site manager: told by e-mail about every visit */
  contact_person_email: string
  scent_id: number | null
  /** "אחר": a scent typed in instead of one from the list */
  scent_other: string | null
  access_instructions: string
  status: SiteStatus
  ladder_required: Ladder
  waze_url: string
  load_equipment: string
  in_general_round: boolean
  customers: Customer[]
}

export interface SiteOption {
  id: number
  name: string
  address: string
  active_device_count: number
}

export interface Device {
  id: number
  serial_number: string
  device_type: DeviceType
  site: Ref | null
  location: string | null
  scent: Ref | null
  effective_scent: string | null
  /** The scent the device actually uses: its own, else its site's */
  effective_scent_id: number | null
  ladder_required: Ladder
  installation_date: string
  last_treated_at: string | null
  is_active: boolean
  service_interval_rounds: ServiceInterval
  /** Site visits until due: 1 = next visit, <= 0 = overdue, null = never treated */
  rounds_until_service: number | null
}

export interface Scent {
  id: number
  name: string
  quantity_on_hand: Decimal
  unit: MaterialUnit
}

export interface Material {
  id: number
  name: string
  category: MaterialCategory
  unit: MaterialUnit
  quantity_on_hand: Decimal
  safe_minimum_stock: Decimal
  safe_maximum_stock: Decimal
  alert_threshold_first_warning: number
  alert_threshold_urgent: number
  stock_level: StockLevel
}

// ---------------------------------------------------------------- field work

export interface StopSite {
  id: number
  name: string
  address: string
  waze_url: string | null
  ladder_required: Ladder
  contact_person_name: string | null
  contact_person_phone: string | null
  // Optional: copies of the work order kept on the phone before these existed lack them
  contact_person_role?: string | null
  second_contact_name?: string | null
  second_contact_phone?: string | null
  second_contact_role?: string | null
  access_instructions: string | null
  load_equipment: string | null
  scent: string
}

export interface StopDevice {
  id: number
  serial_number: string
  location: string | null
  scent: string | null
  ladder_required: Ladder
  service_interval_rounds: ServiceInterval
  /** Rounds of 4 weeks: 1 = due now, 2 = next round, <= 0 = late, null = never treated */
  rounds_until_service: number | null
  last_treated_at?: string | null
  next_service_date?: string | null
}

export interface Stop {
  visit_id: number
  route_order: number
  status: VisitStatus
  site: StopSite
  active_device_count: number
  /** Devices due for treatment there (by their treatment frequency) */
  due_count: number
  /** Faults waiting to be handled at the site */
  open_faults: number
}

/** A site the technician can add to the day, with what is due there. */
export interface WorkOrderSite {
  id: number
  name: string
  address: string
  city: string
  route_group: RouteGroup
  /** Kept together, in this order, when the route is done in reverse */
  fixed_order_group: string | null
  active_device_count: number
  due_count: number
  /** Faults waiting to be handled at the site */
  open_faults: number
  overdue_count: number
  /** Off = someone else's site: the route shortcuts leave it out */
  in_general_round: boolean
  /** Days from today on that this technician already has the site planned */
  planned_days?: string[] // missing in an offline copy saved before this field existed
}

/** A day ahead the technician already planned */
export interface PlannedDay {
  date: string
  total: number
}

export interface WorkOrder {
  date: string
  stops: Stop[]
  next: (Stop & { devices: StopDevice[] }) | null
  documented: number
  total: number
}

/** A fault as shown inside a visit: reported in it, or reported earlier and handled in it. */
export interface FaultPart {
  id: number
  name: string
}

export interface VisitFault {
  id: number
  severity: FaultSeverity
  description: string
  /** What the fault is in (device, transformer, ...) */
  parts: string[]
  device_serial: string | null
  photo_id: string | null
  reported_at: string
  reported_by: string | null
  /** customer: opened by the office after a customer called */
  reporter_type: ReporterType
  status: FaultStatus
  resolution: string | null
  resolved_at: string | null
  resolved_by: string | null
}

export interface SiteDevices {
  site: StopSite
  devices: StopDevice[]
  /** Faults still open at the site - the technician marks the ones handled in the visit */
  open_faults: VisitFault[]
  /** The site's faults over the last year, newest first */
  fault_history: VisitFault[]
}

export interface VisitResult {
  visit_id: number
  treated_count: number
  fault_count: number
  resolved_fault_count: number
  urgent_fault: boolean
  email: { customers: number; configured: boolean; sent: string[]; failures: string[] } | null
  from_work_order: boolean
  next_site: string | null
}

export interface VisitListItem {
  id: number
  completed_at: string
  site: Ref
  site_address: string
  technician: string
  treatment_count: number
  fault_count: number
  resolved_fault_count: number
  notes: string | null
}

export interface VisitDetail extends VisitListItem {
  treatments: {
    device_id: number
    serial_number: string
    location: string | null
    scent: string | null
    notes: string | null
    photo_id: string | null
  }[]
  /** Reported in this visit, with whether they were handled since */
  faults: VisitFault[]
  /** Reported earlier, handled in this visit */
  resolved_faults: VisitFault[]
  /** Every e-mail to the site's customers about this visit */
  emails: EmailLogEntry[]
}

export type EmailStatus = 'sent' | 'failed' | 'not_configured' | 'dev_outbox'

export interface EmailLogEntry {
  recipient_name: string
  recipient_email: string
  status: EmailStatus
  error: string | null
  created_at: string
}

export interface EmailOutcome {
  customers: number
  configured: boolean
  sent: string[]
  failures: string[]
}

export interface Fault {
  id: number
  site: Ref
  site_address: string
  device_serial: string | null
  reported_at: string
  days_open: number
  severity: FaultSeverity
  status: FaultStatus
  description: string
  parts: string[]
  reporter_type: ReporterType
  reported_by: string | null
  resolution: string | null
  resolved_at: string | null
  resolved_by: string | null
  photo_id: string | null
}

// ---------------------------------------------------------------- rounds

export interface ScentNeed {
  material: Ref
  unit: MaterialUnit
  device_count: number
  site_count: number
  liters: Decimal
}

/** A special item to load for one of the round's sites (e.g. a key). */
export interface SiteEquipment {
  site: Ref
  equipment: string
}

/** A device due in the coming round (by its treatment frequency). */
export interface DueDevice {
  id: number
  serial_number: string
  location: string | null
  scent: string | null
  service_interval_rounds: ServiceInterval
  rounds_until_service: number | null
  last_treated_at: string | null
  next_service_date: string | null
}

/** A site and its devices due in the coming round. */
export interface SiteDue {
  site: Ref
  city: string
  active_count: number
  due_count: number
  overdue_count: number
  /** Nothing due yet: the soonest device comes up in this many rounds */
  next_due_in: number | null
  /** Off = someone else's site: not chosen by itself */
  in_general_round: boolean
  devices: DueDevice[]
}

export interface RoundPreview {
  needs: ScentNeed[]
  total_liters: Decimal
  device_count: number
  equipment: SiteEquipment[]
  sites: SiteDue[]
}

export interface RoundSummary {
  id: number
  service_date: string
  status: RoundStatus
  site_count: number
  total_recommended: Decimal
  approved_by: string | null
  approved_at: string | null
  adjusted: boolean
  /** Approving puts the round's sites on this technician's work order */
  technician: Ref | null
}

export interface RoundItem {
  id: number
  material: Ref
  unit: MaterialUnit
  recommended_quantity: Decimal
  actual_quantity: Decimal | null
  note: string | null
  device_count: number
  site_count: number
}

export interface RoundDetail extends RoundSummary {
  sites: Ref[]
  items: RoundItem[]
  equipment: SiteEquipment[]
  notes: string | null
  liters_per_device: Decimal
  /** After approval: how many sites were added to the technician's work order */
  work_order_added?: number | null
}

// ---------------------------------------------------------------- contracts

export interface Contract {
  id: number
  site: Ref
  site_address: string
  start_date: string
  end_date: string
  monthly_fee: Decimal
  billing_cycle: BillingCycle
  service_terms: string | null
  renewal_terms: string | null
  status: ContractStatus
  renewed_from_id: number | null
}

// ---------------------------------------------------------------- dashboards

export interface OperationsDashboard {
  pending_rounds: number
  active_sites: number
  active_devices: number
  sites_with_open_faults: number
  open_faults: number
}

export interface EmployeeOption {
  id: number
  full_name: string
  role: Role
  is_active: boolean
}

// ---------------------------------------------------------------- reports

export interface UntreatedDevice {
  id: number
  serial_number: string
  location: string | null
  scent: string | null
  ladder_required: Ladder
  service_interval_rounds: ServiceInterval
  last_treated_at: string | null
  /** Last treatment + 4/8/12 weeks; null = never treated */
  due_date: string | null
  /** Days from the due date to the month's end (or today, for this month) */
  days_late: number | null
}

export interface UntreatedSite {
  site: Ref
  city: string
  route_group: RouteGroup
  in_general_round: boolean
  devices: UntreatedDevice[]
}

/** What was not treated in a month (GET /reports/untreated). */
export interface UntreatedReport {
  month: string
  start: string
  end: string
  /** The month's last day, or today for the month in progress */
  cutoff: string
  in_progress: boolean
  overdue_count: number
  never_treated_count: number
  overdue: UntreatedSite[]
  never_treated: UntreatedSite[]
}

/** Faults report (D32) */
export interface FaultRow {
  id: number
  site: Ref
  city: string
  /** null = the site in general */
  device_serial: string | null
  severity: FaultSeverity
  status: FaultStatus
  is_open: boolean
  description: string
  parts: string | null
  reporter_type: ReporterType
  reported_by: string | null
  reported_at: string
  resolution: string | null
  resolved_at: string | null
  resolved_by: string | null
  /** Reported and handled in the same visit */
  handled_on_the_spot: boolean
  /** To its handling, or to today while open */
  days_open: number
  same_place_count: number
  came_back: boolean
  recurring: boolean
}

export interface FaultHandling {
  /** null = all */
  severity: FaultSeverity | null
  handled: number
  median_days: number | null
  avg_days: number | null
}

export interface FaultPartStat {
  /** null: no part given */
  part: string | null
  faults: number
  handled: number
  avg_days: number | null
}

export interface FaultsReport {
  start_month: string
  end_month: string
  months: string[]
  cutoff: string
  in_progress: boolean
  stale_days: number
  open_count: number
  open_urgent: number
  stale_count: number
  reported_count: number
  handled_count: number
  median_days: number | null
  faults: FaultRow[]
  handling: FaultHandling[]
  parts: FaultPartStat[]
}

export interface OpenFaultsAtSite {
  site: Ref
  city: string
  open_faults: number
  urgent: number
  oldest_reported_at: string
}
