import React, { createContext, useContext, useMemo } from 'react'

type SavePayload = {
  textWithTags: string
  textWithoutTags: string
  tags: Array<{ id: string; type?: string; name?: string; position?: any; placeholder: string }>
}

type SegmentsContextValue = {
  startEditing: (segmentId: string) => void
  saveSegment: (segmentId: string, payload: SavePayload) => void
}

const SegmentsContext = createContext<SegmentsContextValue>({
  startEditing: () => {},
  saveSegment: () => {},
})

export function SegmentsProvider({ children }: { children: React.ReactNode }) {
  const value = useMemo<SegmentsContextValue>(() => ({
    startEditing: (segmentId) => {
      // mock: apenas loga; a UI já muda estado local
      console.debug('[ctx] startEditing', segmentId)
    },
    saveSegment: (segmentId, payload) => {
      // mock: persiste também via localStorage para cumprir a spec
      try {
        const now = new Date().toISOString()
        const existingRaw = localStorage.getItem(`segment:${segmentId}`)
        const existing = existingRaw ? JSON.parse(existingRaw) : {}
        const merged = { ...existing, ...payload, updatedAt: now }
        localStorage.setItem(`segment:${segmentId}`, JSON.stringify(merged))
        const idxRaw = localStorage.getItem('segments:index')
        const idx = idxRaw ? JSON.parse(idxRaw) : []
        const filtered = idx.filter((x: any) => x.uid !== segmentId)
        filtered.push({ uid: segmentId, updatedAt: now })
        localStorage.setItem('segments:index', JSON.stringify(filtered))
      } catch {}
      console.debug('[ctx] saveSegment', segmentId, payload)
    },
  }), [])

  return (
    <SegmentsContext.Provider value={value}>{children}</SegmentsContext.Provider>
  )
}

export function useSegments() {
  return useContext(SegmentsContext)
}


