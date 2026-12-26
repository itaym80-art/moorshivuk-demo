import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { EmployeeOption, Scent, SiteOption } from './types'

export const useScents = () => useQuery({ queryKey: ['scents'], queryFn: () => api.get<Scent[]>('/scents') })

export const useSiteOptions = () =>
  useQuery({ queryKey: ['sites', 'options'], queryFn: () => api.get<SiteOption[]>('/sites/options') })

/** The technicians and the operations manager - everyone who documents visits */
export const useVisitDocumenters = (enabled = true) =>
  useQuery({
    queryKey: ['employees', 'visit-documenters'],
    queryFn: () => api.get<EmployeeOption[]>('/employees/visit-documenters'),
    enabled,
  })

export const useTechnicians = (enabled = true) =>
  useQuery({
    queryKey: ['employees', 'technicians'],
    queryFn: () => api.get<EmployeeOption[]>('/employees/technicians'),
    enabled,
  })
