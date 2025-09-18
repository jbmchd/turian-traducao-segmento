import { useEffect, useMemo, useRef, useState } from 'react'
import { Layout, List, Typography, Badge, Checkbox, Tag, Input, App as AntApp } from 'antd'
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
  const [segments, setSegments] = useState<SegmentExt[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<string>('')
  const wsRef = useRef<WebSocket | null>(null)
  const getUid = (s: SegmentExt) => `${s.id}:${s.segmentKey ?? s.segmentIndex}:${s.__idx}`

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

  // Load data from public/data/segment.json
  useEffect(() => {
    fetch('/data/segment.json')
      .then(r => r.json())
      .then((data: Segment | Segment[]) => {
        const list = (Array.isArray(data) ? data : [data]).map((s, i) => ({ ...s, __idx: i }))
        setSegments(list)
      })
  }, [])

  // WebSocket
  useEffect(() => {
    const ws = new WebSocket('ws://localhost:3030')
    wsRef.current = ws
    ws.onmessage = (ev) => {
      const data: WsMessage = JSON.parse(ev.data)
      if (data.type === 'lock:update') {
        setSegments(prev => prev.map(s => getUid(s) === data.segmentId ? { ...s, lock: { isLocked: true, lockedBy: data.lockedBy } } : s))
      }
      if (data.type === 'lock:released') {
        setSegments(prev => prev.map(s => getUid(s) === data.segmentId ? { ...s, lock: { isLocked: false, lockedBy: null } } : s))
      }
      if (data.type === 'lock:denied' && data.segmentId === editingId) {
        message.error('Este segmento está sendo editado por outra pessoa.')
        setEditingId(null)
      }
      if (data.type === 'segment:updated') {
        setSegments(prev => prev.map(s => getUid(s) === data.segmentId ? { ...s, target: { ...s.target, ...data.payload } } : s))
      }
    }
    return () => ws.close()
  }, [editingId, message])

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
    requestLock(uid)
  }

  function cancelEditing() {
    if (editingId) releaseLock(editingId)
    setEditingId(null)
    setDraft('')
  }

  function saveEditing(segment: Segment) {
    // Validações básicas de tags: mesma quantidade de placeholders
    const sourceCount = (segment.source.text.match(/⟨\d+⟩/g) || []).length
    const targetCount = (draft.match(/⟨\d+⟩/g) || []).length
    if (targetCount < sourceCount) {
      message.error('Faltam tags no target.')
      return
    }
    if (targetCount > sourceCount) {
      message.error('Há tags extras no target.')
      return
    }
    const uid = getUid(segment)
    setSegments(prev => prev.map(s => getUid(s) === uid ? { ...s, target: { ...s.target, text: draft } } : s))
    broadcastUpdate(uid, { text: draft })
    releaseLock(uid)
    setEditingId(null)
    setDraft('')
    message.success('Segmento salvo')
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>, segment: Segment) {
    if (e.altKey && e.key === 'Enter') {
      e.preventDefault()
      saveEditing(segment)
    }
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
              <List.Item style={{ background: isEditing ? '#f3f0ff' : 'transparent', borderRadius: 8, padding: 16, alignItems: 'stretch' }}>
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
                            onBlur={() => message.warning('Saída sem salvar. Use Alt+Enter para salvar.', 1)}
                            autoSize={{ minRows: 3, maxRows: 12 }}
                            style={{ borderColor: '#d9d9d9', width: '100%' }}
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 160, justifyContent: 'flex-end' }}>
                    {isEditing ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Tag color="purple">Alt+Enter para salvar</Tag>
                        <a onClick={cancelEditing}>Cancelar</a>
                      </div>
                    ) : (
                      <>
                        <Badge color={lockedByOther ? 'red' : 'green'} text={lockedByOther ? 'Locked' : 'OK'} />
                        <Tag>MT</Tag>
                        <Checkbox defaultChecked />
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
