import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect } from 'react'
import { Navigate, useLocation } from 'react-router'
import { Spinner } from '../components/ui'
import { ApiError, api, setUnauthorizedHandler } from '../lib/api'
import type { Me, Role } from '../lib/types'

const ME_KEY = ['me'] as const

export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<Me | null> => {
      try {
        return await api.get<Me>('/auth/me')
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null
        throw error
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  })
}

/** When any request finds the session gone, drop all cached data and show the login screen. */
export function useSessionExpiry(): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    setUnauthorizedHandler(() => {
      queryClient.clear()
      queryClient.setQueryData(ME_KEY, null)
    })
  }, [queryClient])
}

export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { phone: string; password: string }) => api.post<Me>('/auth/login', body),
    onSuccess: (me) => {
      queryClient.clear()
      queryClient.setQueryData(ME_KEY, me)
    },
  })
}

export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<void>('/auth/logout'),
    onSettled: () => {
      queryClient.clear()
      queryClient.setQueryData(ME_KEY, null)
    },
  })
}

export const homeFor: Record<Role, string> = {
  operations_manager: '/ops',
  field_technician: '/field',
  producer: '/inventory',
  marketing_manager: '/marketing',
}

/** Renders children only for a signed-in employee with one of `roles` (the server enforces it too). */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { data: me, isPending } = useMe()
  const location = useLocation()
  if (isPending) return <Spinner />
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (!roles.includes(me.role)) return <Navigate to={homeFor[me.role]} replace />
  return <>{children}</>
}
