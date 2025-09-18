import { WebSocketServer } from 'ws';

const PORT = process.env.WS_PORT ? Number(process.env.WS_PORT) : 3030;

// In-memory locks: { segmentId: { userId, ts } }
const segmentLocks = new Map();

function broadcast(wss, data) {
  const msg = JSON.stringify(data);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(msg);
    }
  }
}

const wss = new WebSocketServer({ port: PORT });

wss.on('connection', (ws) => {
  // Send current lock snapshot to the new client
  for (const [segmentId, info] of segmentLocks.entries()) {
    try {
      ws.send(JSON.stringify({ type: 'lock:update', segmentId, lockedBy: info.userId }))
    } catch {}
  }
  ws.on('message', (data) => {
    try {
      const parsed = JSON.parse(String(data));
      const { type } = parsed;
      if (type === 'lock:request') {
        const { segmentId, userId } = parsed;
        const current = segmentLocks.get(segmentId);
        if (!current || current.userId === userId) {
          segmentLocks.set(segmentId, { userId, ts: Date.now() });
          const payload = { type: 'lock:acquired', segmentId, userId };
          ws.send(JSON.stringify(payload));
          broadcast(wss, { type: 'lock:update', segmentId, lockedBy: userId });
        } else {
          ws.send(JSON.stringify({ type: 'lock:denied', segmentId, lockedBy: current.userId }));
          // Also broadcast current lock so everyone (including requester) stays in sync
          broadcast(wss, { type: 'lock:update', segmentId, lockedBy: current.userId });
        }
      }
      if (type === 'lock:release') {
        const { segmentId, userId } = parsed;
        const current = segmentLocks.get(segmentId);
        if (current && current.userId === userId) {
          segmentLocks.delete(segmentId);
          broadcast(wss, { type: 'lock:released', segmentId });
        }
      }
      if (type === 'segment:update') {
        // Relay updates for real-time UI sync
        const { segmentId, payload, userId } = parsed;
        broadcast(wss, { type: 'segment:updated', segmentId, payload, userId });
      }
    } catch (err) {
      ws.send(JSON.stringify({ type: 'error', message: 'Invalid message' }));
    }
  });

  ws.on('close', () => {
    // Optional: could implement cleanup by userId if tracked per connection
  });
});

console.log(`[ws] listening on ws://localhost:${PORT}`);


