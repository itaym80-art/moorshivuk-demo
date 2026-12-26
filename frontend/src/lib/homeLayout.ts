import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from './api'

export interface HomeLayout {
  figures: string[] | null
  tiles: string[] | null
}

const KEY = ['home-layout']
const PATH = '/dashboard/operations/layout'
const DEFAULT: HomeLayout = { figures: null, tiles: null }

/** Until D34 the order was kept in the browser only; these are its keys. */
const oldKey = (userId: number, part: keyof HomeLayout) => `ops-home:${userId}:${part}`

function oldOrder(userId: number, part: keyof HomeLayout): string[] | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(oldKey(userId, part)) ?? 'null')
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null
  } catch {
    return null
  }
}

/** The user's home arrangement, kept on the server so every device shows the same one. */
export function useHomeLayout(userId: number | undefined) {
  const client = useQueryClient()
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<{ layout: HomeLayout | null }>(PATH),
    refetchOnMount: 'always', // it may have been arranged on another device
  })
  const mutation = useMutation({
    mutationFn: (layout: HomeLayout) => api.put<void>(PATH, layout),
    scope: { id: 'home-layout' }, // one at a time, so the last drag is what stays
    onMutate: async (layout) => {
      await client.cancelQueries({ queryKey: KEY })
      client.setQueryData(KEY, { layout })
    },
    onError: () => client.invalidateQueries({ queryKey: KEY }),
  })
  const { mutate } = mutation

  // An arrangement made on this browser before it moved to the server is uploaded once
  const neverSaved = query.data?.layout === null
  useEffect(() => {
    if (!neverSaved || userId === undefined) return
    const figures = oldOrder(userId, 'figures')
    const tiles = oldOrder(userId, 'tiles')
    if (figures || tiles) mutate({ figures, tiles })
  }, [neverSaved, userId, mutate])

  return {
    layout: query.data?.layout ?? DEFAULT,
    save: mutate,
    saveError: mutation.error,
    ready: query.isSuccess,
  }
}
