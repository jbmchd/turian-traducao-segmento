import { useEffect, useMemo, useRef, useState } from 'react'
import { Layout, List, Typography, Badge, Checkbox, Tag, Input, App as AntApp } from 'antd'
import { useSegments } from './segmentsContext'
import dayjs from 'dayjs'
import './App.css'

type Segment = {
  id: string
  segmentIndex: number
  segmentKey: string
  source: { text: string; rawText: string; tags: Array<{ id: string; placeholder: string }> }
  target: { text: string; rawText: string; tags: Array<{ id: string; placeholder: string }> }
  status: string
  lock?: { isLocked: boolean; lockedBy: string | null }
  comments?: any[]
}

type SegmentExt = Segment & { __idx: number }

type WsMessage =
  | { type: 'lock:acquired'; segmentId: string; userId: string }
  | { type: 'lock:denied'; segmentId: string; lockedBy: string }
  | { type: 'lock:update'; segmentId: string; lockedBy: string }
  | { type: 'lock:released'; segmentId: string }
  | { type: 'segment:updated'; segmentId: string; payload: Partial<Segment['target']>; userId: string }

const USER_ID = `user_${Math.random().toString(36).slice(2, 8)}`

function App() {
  const { message } = AntApp.useApp()
  const { startEditing: ctxStartEditing, saveSegment: ctxSaveSegment } = useSegments()
  const [segments, setSegments] = useState<SegmentExt[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<string>('')
  const [hasTagError, setHasTagError] = useState<boolean>(false)
  const [unsavedIds, setUnsavedIds] = useState<Set<string>>(new Set())
  const wsRef = useRef<WebSocket | null>(null)
  const getUid = (s: SegmentExt) => `${s.id}:${s.segmentKey ?? s.segmentIndex}:${s.__idx}`
  const STORAGE_INDEX_KEY = 'segments:index'
  const STORAGE_META_KEY = 'segments:meta'

  function renderWithPlaceholders(rawText: string, tags: Array<{ id: string; placeholder: string }>): string {
    const idToPlaceholder = new Map<string, string>()
    tags.forEach(t => idToPlaceholder.set(t.id, t.placeholder))
    // Remove mrk wrappers
    let text = rawText.replace(/<mrk[^>]*>/g, '').replace(/<\/mrk>/g, '')
    // Replace any inline tag with id attribute by placeholder; track stack for closing tags
    const idStack: string[] = []
    text = text
      .replace(/<([a-zA-Z]+)\b[^>]*\bid=['\"](\d+)['\"][^>]*>/g, (_m, _name, id) => {
        idStack.push(String(id))
        return idToPlaceholder.get(String(id)) || `⟨${id}⟩`
      })
      .replace(/<\/([a-zA-Z]+)>/g, () => {
        const last = idStack.pop()
        if (!last) return ''
        return idToPlaceholder.get(last) || `⟨${last}⟩`
      })
    return text
  }

  function buildRawFromPlaceholders(textWithPlaceholders: string, tagName: string, tags: Array<{ id: string; placeholder: string }>, mrkFrom?: { mid?: string; mtype?: string }): string {
    // Constrói <mrk><tag id='n'> ... </tag></mrk> envolvendo tudo; cada placeholder abre/fecha a tag, preservando mid/mtype se informados
    const placeholderToId = new Map(tags.map(t => [t.placeholder, t.id]))
    // Tokenizar por placeholders
    const tokenRegex = /⟨\d+⟩/g
    const parts: Array<string> = []
    let lastIndex = 0
    const openCloseStack: string[] = []
    textWithPlaceholders.replace(tokenRegex, (m, _idx, offset) => {
      parts.push(textWithPlaceholders.slice(lastIndex, offset))
      const id = placeholderToId.get(m) || m.replace(/[^\d]/g, '')
      if (openCloseStack[openCloseStack.length - 1] === id) {
        openCloseStack.pop()
        parts.push(`</${tagName}>`)
      } else {
        openCloseStack.push(id)
        parts.push(`<${tagName} id='${id}'>`)
      }
      lastIndex = offset + m.length
      return m
    })
    parts.push(textWithPlaceholders.slice(lastIndex))
    while (openCloseStack.length) {
      openCloseStack.pop()
      parts.push(`</${tagName}>`)
    }
    const inner = parts.join('')
    const mid = mrkFrom?.mid || '1'
    const mtype = mrkFrom?.mtype || 'seg'
    return `<mrk mid='${mid}' mtype='${mtype}'>${inner}</mrk>`
  }

  function validatePlaceholders(sourceText: string, targetText: string): { ok: boolean; error?: string } {
    const src = sourceText.match(/⟨\d+⟩/g) || []
    const tgt = targetText.match(/⟨\d+⟩/g) || []
    if (tgt.length < src.length) return { ok: false, error: 'Faltam tags no target.' }
    if (tgt.length > src.length) return { ok: false, error: 'Há tags extras no target.' }
    // Verifica pareamento simples: pares consecutivos por id
    const stack: string[] = []
    for (const ph of tgt) {
      const id = ph.replace(/[^\d]/g, '')
      if (stack[stack.length - 1] === id) stack.pop(); else stack.push(id)
    }
    if (stack.length) return { ok: false, error: 'Tag aberta sem fechamento.' }
    return { ok: true }
  }

  // Load data from public/data/segment.json
  useEffect(() => {
    fetch('/data/segment.json')
      .then(r => r.json())
      .then((data: Segment | Segment[]) => {
        const base = (Array.isArray(data) ? data : [data]).map((s, i) => ({ ...s, __idx: i }))
        // hydrate from localStorage overlays
        const overlays: Record<string, any> = {}
        try {
          const indexRaw = localStorage.getItem(STORAGE_INDEX_KEY)
          if (indexRaw) {
            const ids: Array<{ uid: string }> = JSON.parse(indexRaw)
            ids.forEach(({ uid }) => {
              const v = localStorage.getItem(`segment:${uid}`)
              if (v) overlays[uid] = JSON.parse(v)
            })
          }
        } catch {}
        const merged = base.map(seg => {
          const uid = getUid(seg)
          const ov = overlays[uid]
          if (!ov) return seg
          return {
            ...seg,
            target: {
              ...seg.target,
              rawText: ov.textWithTags ?? seg.target.rawText,
              text: ov.textWithoutTags ?? seg.target.text,
              tags: ov.tags ?? seg.target.tags,
            },
            status: ov.status ?? seg.status,
          }
        })
        setSegments(merged)
      })
  }, [])

  // WebSocket com reconexão e supressão de erros transitórios
  useEffect(() => {
    let reconnectAttempts = 0
    let intentionalClose = false
    const maxDelayMs = 5000

    const connect = () => {
      try {
        const ws = new WebSocket('ws://localhost:3030')
        wsRef.current = ws
        ws.onopen = () => {
          reconnectAttempts = 0
        }
        ws.onmessage = (ev) => {
          const data: WsMessage = JSON.parse(ev.data)
          if (data.type === 'lock:update') {
            setSegments(prev => prev.map(s => getUid(s) === data.segmentId ? { ...s, lock: { isLocked: true, lockedBy: data.lockedBy } } : s))
          }
          if (data.type === 'lock:released') {
            setSegments(prev => prev.map(s => getUid(s) === data.segmentId ? { ...s, lock: { isLocked: false, lockedBy: null } } : s))
          }
          if (data.type === 'lock:denied') {
            if (data.segmentId === editingId) {
              message.error('Este segmento está sendo editado por outra pessoa.')
              setEditingId(null)
            }
          }
          if (data.type === 'segment:updated') {
            setSegments(prev => prev.map(s => getUid(s) === data.segmentId ? { ...s, target: { ...s.target, ...data.payload } } : s))
          }
        }
        ws.onerror = () => {
          // Evitar poluir o console com erros durante reconexão/fechamento do StrictMode
        }
        ws.onclose = () => {
          if (intentionalClose) return
          reconnectAttempts += 1
          const delay = Math.min(300 * reconnectAttempts, maxDelayMs)
          setTimeout(connect, delay)
        }
      } catch {
        // Tenta novamente se a construção do WS falhar
        setTimeout(connect, 1000)
      }
    }

    connect()
    return () => {
      intentionalClose = true
      try { wsRef.current?.close() } catch {}
    }
  }, [editingId, message])

  // Release lock on tab close
  useEffect(() => {
    const handler = () => {
      if (editingId) {
        try { releaseLock(editingId) } catch {}
      }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [editingId])

  function requestLock(segmentId: string) {
    wsRef.current?.send(JSON.stringify({ type: 'lock:request', segmentId, userId: USER_ID }))
  }
  function releaseLock(segmentId: string) {
    wsRef.current?.send(JSON.stringify({ type: 'lock:release', segmentId, userId: USER_ID }))
  }
  function broadcastUpdate(segmentId: string, payload: Partial<Segment['target']>) {
    wsRef.current?.send(JSON.stringify({ type: 'segment:update', segmentId, payload, userId: USER_ID }))
  }

  // UI helpers
  const columns = useMemo(() => ({ left: 12, right: 12 }), [])

  function startEditing(segment: Segment) {
    if (segment.lock?.isLocked && segment.lock.lockedBy && segment.lock.lockedBy !== USER_ID) {
      message.warning('Bloqueado por outro usuário.')
      return
    }
    const uid = getUid(segment)
    setEditingId(uid)
    const placeholderTarget = renderWithPlaceholders(segment.target.rawText, segment.target.tags)
    setDraft(placeholderTarget)
    // validação inicial
    const sourcePh = renderWithPlaceholders((segment as SegmentExt).source.rawText, (segment as SegmentExt).source.tags)
    setHasTagError(!validatePlaceholders(sourcePh, placeholderTarget).ok)
    requestLock(uid)
    ctxStartEditing(uid)
  }

  function cancelEditing() {
    if (editingId) releaseLock(editingId)
    setEditingId(null)
    setDraft('')
  }

  function saveEditing(segment: Segment) {
    // Validação de tags
    const sourcePh = renderWithPlaceholders(segment.source.rawText, segment.source.tags)
    const val = validatePlaceholders(sourcePh, draft)
    if (!val.ok) {
      message.error(val.error || 'Erro de validação')
      return
    }
    const uid = getUid(segment)
    // preservar atributos mrk do original
    const mrkMatch = segment.target.rawText.match(/<mrk[^>]*mid=['"]([^'"]+)['"][^>]*mtype=['"]([^'"]+)['"]/)
    const textWithTags = buildRawFromPlaceholders(draft, segment.target.tags[0]?.name || 'g', segment.target.tags, { mid: mrkMatch?.[1], mtype: mrkMatch?.[2] })
    const textWithoutTags = draft.replace(/⟨\d+⟩/g, '')
    setSegments(prev => prev.map(s => getUid(s) === uid ? { ...s, target: { ...s.target, text: draft, rawText: textWithTags } } : s))
    broadcastUpdate(uid, { text: draft, rawText: textWithTags })
    releaseLock(uid)
    setEditingId(null)
    setDraft('')
    setUnsavedIds(prev => { const n = new Set(prev); n.delete(uid); return n })
    setHasTagError(false)
    message.success('Segmento salvo')
    // Persistência via contexto (localStorage por baixo)
    ctxSaveSegment(uid, { textWithTags, textWithoutTags, tags: segment.target.tags })
    // foco no próximo segmento
    const idx = segments.findIndex(s => getUid(s) === uid)
    const next = segments[idx + 1]
    if (next) {
      // pequeno atraso para permitir render
      setTimeout(() => startEditing(next), 50)
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>, segment: Segment) {
    if (e.altKey && e.key === 'Enter') {
      e.preventDefault()
      saveEditing(segment)
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      cancelEditing()
    }
  }

  // Sync entre abas
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key) return
      if (ev.key === STORAGE_INDEX_KEY || ev.key.startsWith('segment:')) {
        // re-hidratar rapidamente
        setSegments(prev => prev.map(seg => {
          const uid = getUid(seg)
          const raw = localStorage.getItem(`segment:${uid}`)
          if (!raw) return seg
          try {
            const ov = JSON.parse(raw)
            return { ...seg, target: { ...seg.target, rawText: ov.textWithTags ?? seg.target.rawText, text: ov.textWithoutTags ?? seg.target.text, tags: ov.tags ?? seg.target.tags } }
          } catch { return seg }
        }))
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // Toolbar helpers
  function insertPlaceholder(ph: string) {
    if (!editorRef.current) return
    const el = editorRef.current
    const start = el.selectionStart ?? draft.length
    const end = el.selectionEnd ?? start
    const next = draft.slice(0, start) + ph + draft.slice(end)
    setDraft(next)
    // validação ao vivo
    const sourcePh = renderWithPlaceholders(segments.find(s => getUid(s) === editingId)?.source.rawText || '', segments.find(s => getUid(s) === editingId)?.source.tags || [])
    setHasTagError(!validatePlaceholders(sourcePh, next).ok)
    setTimeout(() => {
      el.focus()
      el.selectionStart = el.selectionEnd = start + ph.length
    }, 0)
  }

  return (
    <Layout style={{ height: '100vh', background: '#f7f5ff' }}>
      <Layout.Content style={{ height: '100%', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: 24 }}>
          <Typography.Title level={4} style={{ marginTop: 0 }}>Editor de Segmentos</Typography.Title>
        </div>
        <List
          style={{ flex: 1, overflow: 'auto', padding: '0 24px 24px' }}
          dataSource={segments}
          renderItem={(item) => {
            const uid = getUid(item)
            const lockedByOther = item.lock?.isLocked && item.lock.lockedBy && item.lock.lockedBy !== USER_ID
            const isEditing = editingId === uid
            return (
              <List.Item style={{ background: isEditing ? '#f3f0ff' : 'transparent', borderRadius: 8, padding: 16, alignItems: 'stretch', border: unsavedIds.has(uid) ? '1px solid #ff4d4f' : undefined }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', width: '100%', gap: 8 }}>
                  <div style={{ width: 40, textAlign: 'right', paddingRight: 8 }}>
                    <Typography.Text type="secondary">{item.segmentIndex}</Typography.Text>
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column'}}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 16, alignItems: 'start' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <Typography.Paragraph id={`source-${uid}`} style={{ margin: 0, wordBreak: 'break-word', width: '100%' }}>
                          {renderWithPlaceholders(item.source.rawText, item.source.tags)}
                        </Typography.Paragraph>
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {isEditing ? (
                          <Input.TextArea
                            id={`target-${uid}`}
                            autoFocus
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => onKeyDown(e, item)}
                            onBlur={() => setUnsavedIds(prev => { const n = new Set(prev); n.add(uid); return n })}
                            autoSize={{ minRows: 3, maxRows: 12 }}
                            style={{ borderColor: hasTagError ? '#ff4d4f' : '#d9d9d9', width: '100%' }}
                          />
                        ) : (
                          <div
                            id={`target-${uid}`}
                            onClick={() => startEditing(item)}
                            style={{ background: '#fafafa', padding: '10px 12px', borderRadius: 8, cursor: lockedByOther ? 'not-allowed' : 'text', opacity: lockedByOther ? 0.6 : 1, wordBreak: 'break-word' }}
                            title={lockedByOther ? `Bloqueado por ${item.lock?.lockedBy}` : 'Clique para editar'}
                          >
                            {renderWithPlaceholders(item.target.rawText, item.target.tags)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 200, justifyContent: 'flex-end' }}>
                    {isEditing ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Tag color="purple">Alt+Enter para salvar</Tag>
                        <a onClick={cancelEditing}>Cancelar</a>
                      </div>
                    ) : (
                      <>
                        <Badge color={lockedByOther ? 'red' : 'green'} text={lockedByOther ? 'Locked' : 'OK'} />
                        <Tag>MT</Tag>
                        <Checkbox defaultChecked onChange={(e) => {
                          const checked = e.target.checked
                          const uid = getUid(item)
                          setSegments(prev => prev.map(s => getUid(s) === uid ? { ...s, status: checked ? 'reviewed' : s.status } : s))
                          const raw = localStorage.getItem(`segment:${uid}`)
                          const payload = raw ? JSON.parse(raw) : {}
                          payload.status = checked ? 'reviewed' : payload.status
                          payload.updatedAt = new Date().toISOString()
                          try {
                            localStorage.setItem(`segment:${uid}`, JSON.stringify(payload))
                          } catch {}
                        }} />
                      </>
                    )}
                  </div>
                </div>
              </List.Item>
            )
          }}
        />
        <Typography.Paragraph type="secondary" style={{ marginTop: 16 }}>
          Sessão: {USER_ID} • {dayjs().format('HH:mm')}
        </Typography.Paragraph>
      </Layout.Content>
    </Layout>
  )
}

export default function AppWithProvider() {
  return (
    <AntApp>
      <App />
    </AntApp>
  )
}
