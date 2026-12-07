import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { SessionManager, displayedModel } from './session-manager'
import type { GatewayConnection } from './gateway-connection'
import type { GatewaySessionRow } from './gateway-types'

// A fake connection exercising SessionManager's reconnect-projection contract
// without a real WebSocket. Reconnect is a new projection over durable
// history, not a resumption of in-memory state — these tests exist because
// the old onReconnected silently never re-issued sessions.messages.subscribe.
function createFakeConnection() {
  const calls: Array<{ method: string; params: unknown }> = []
  const historyRows = [{ role: 'user', content: 'seeded from history', __openclaw: { id: 'h1' } }]

  const fake = {
    calls,
    onReconnected: null as (() => void) | null,
    onSessionsChanged: null as (() => void) | null,
    call: vi.fn((method: string, params: unknown) => {
      calls.push({ method, params })
      if (method === 'agents.list') return Promise.resolve({ agents: [{ id: 'main' }], defaultId: 'main' })
      if (method === 'models.list') return Promise.resolve({ models: [] })
      if (method === 'sessions.list') return Promise.resolve({ sessions: [] })
      if (method === 'chat.history') return Promise.resolve({ messages: historyRows, hasMore: false })
      return Promise.resolve({})
    }),
    addEventListener: vi.fn(() => () => {}),
    addAgentEventListener: vi.fn(() => () => {}),
    addSessionToolListener: vi.fn(() => () => {}),
  }
  return fake as unknown as GatewayConnection & typeof fake
}

describe('SessionManager: reconnect projection', () => {
  test('onReconnected re-issues sessions.messages.subscribe for the active session (the previously-missing re-subscribe)', async () => {
    const connection = createFakeConnection()
    const manager = new SessionManager(connection, 'main', 'main')
    await manager.initialize()

    connection.calls.length = 0 // clear init-time calls, isolate what reconnect specifically does
    connection.onReconnected?.()
    await Promise.resolve()
    await Promise.resolve()

    const resub = connection.calls.find((c) => c.method === 'sessions.messages.subscribe')
    expect(resub).toBeDefined()
    expect((resub?.params as { key?: string })?.key).toBe('agent:main:main')
  })

  test('onReconnected resets the conversation before reloading history (no stale live-run residue survives a reconnect)', async () => {
    const connection = createFakeConnection()
    const manager = new SessionManager(connection, 'main', 'main')
    await manager.initialize()

    const session = manager.getSnapshot().activeSession!
    // Pollute the conversation as if a run was mid-flight when the connection dropped.
    session.conversation.addUserMessage('will not survive reconnect')
    expect(session.conversation.getSnapshot().items.length).toBeGreaterThan(0)

    connection.onReconnected?.()
    await Promise.resolve()
    await Promise.resolve()

    const items = session.conversation.getSnapshot().items
    // reset() wipes it, then loadHistory()'s seed() replaces it with the fake's history rows —
    // the polluted pending message must not be among them.
    expect(items.some((i) => i.kind === 'user-message' && i.text === 'will not survive reconnect')).toBe(false)
  })

  test('onReconnected still re-subscribes sessions.changed and refreshes session keys (unchanged prior behavior)', async () => {
    const connection = createFakeConnection()
    const manager = new SessionManager(connection, 'main', 'main')
    await manager.initialize()

    connection.calls.length = 0
    connection.onReconnected?.()
    await Promise.resolve()
    await Promise.resolve()

    expect(connection.calls.some((c) => c.method === 'sessions.subscribe')).toBe(true)
    expect(connection.calls.some((c) => c.method === 'sessions.list')).toBe(true)
  })
})

describe('displayedModel', () => {
  const base = { key: 'agent:main:main', kind: 'direct' as const, updatedAt: 0, modelProvider: 'lmstudio', model: 'qwen' }
  const fellBack = { ...base, activeModelProvider: 'lmstudio', activeModel: 'gemma', endedAt: 200 }

  test.each([
    ['no fallback, no switch', base, null, 'lmstudio/qwen'],
    ['fallback, no switch since opening', fellBack, null, 'lmstudio/gemma'],
    ['fallback ran after the switch', fellBack, 100, 'lmstudio/gemma'],
    ['fallback ran before the switch', fellBack, 300, 'lmstudio/qwen'],
    ['fallback ended at the switch instant', fellBack, 200, 'lmstudio/qwen'],
    ['activeModel null', { ...base, activeModel: null, endedAt: 200 }, null, 'lmstudio/qwen'],
    ['no provider', { ...base, modelProvider: undefined }, null, 'qwen'],
    ['no model at all', { ...base, model: undefined }, null, null],
  ])('%s', (_name, row, selectedAt, expected) => {
    expect(displayedModel(row, selectedAt)).toBe(expected)
  })
})

describe('SessionManager: context usage after a run', () => {
  test('a row still showing the run as active is read again until the run has closed', async () => {
    vi.useFakeTimers()
    try {
      const connection = createFakeConnection()
      const manager = new SessionManager(connection, 'main', 'main')
      await manager.initialize()

      const rows = [
        { key: 'agent:main:main', kind: 'direct', updatedAt: 0, hasActiveRun: true, totalTokens: 100, contextTokens: 1000 },
        { key: 'agent:main:main', kind: 'direct', updatedAt: 0, hasActiveRun: false, totalTokens: 250, contextTokens: 1000 },
      ]
      connection.call.mockImplementation((method: string) => {
        if (method === 'sessions.describe') return Promise.resolve({ session: rows.length > 1 ? rows.shift() : rows[0] })
        return Promise.resolve({})
      })

      manager.getSnapshot().activeSession?.onRunComplete?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(manager.getSnapshot().contextTokens).toBe(100)

      await vi.advanceTimersByTimeAsync(1000)
      expect(manager.getSnapshot().contextTokens).toBe(250)

      const describeCalls = connection.call.mock.calls.filter(([m]) => m === 'sessions.describe').length
      await vi.advanceTimersByTimeAsync(10_000)
      expect(connection.call.mock.calls.filter(([m]) => m === 'sessions.describe').length).toBe(describeCalls)
    } finally {
      vi.useRealTimers()
    }
  })
})

// --- Chat sessions: one conversation model shared with OpenClaw ---

type Call = { method: string; params: unknown }
type Row = Partial<GatewaySessionRow> & { key: string; lastInteractionAt?: number }

const MINUTE = 60_000
const NOW = 1_800_000_000_000
const DEFAULT_MODEL = 'lmstudio/small'

const row = (key: string, extra: Partial<Row> = {}): Row => ({ key, kind: 'direct', updatedAt: 1, ...extra })

// A gateway that serves agents.list, a paged sessions.list filtered by agentId,
// sessions.describe by key, and sessions.create. Every connection call and every
// event-listener registration lands in `calls`, in order.
function createScriptedConnection(opts: { rows?: Row[]; pageSize?: number } = {}) {
  const calls: Call[] = []
  const state = { rows: opts.rows ?? [], failSend: false, created: 0 }
  const agents = [
    { id: 'main', default: true, model: { primary: DEFAULT_MODEL } },
    { id: 'helper', model: { primary: DEFAULT_MODEL } },
  ]

  const fake = {
    calls,
    state,
    onReconnected: null as (() => void) | null,
    onSessionsChanged: null as (() => void) | null,
    call: vi.fn((method: string, params: unknown) => {
      calls.push({ method, params })
      const p = (params ?? {}) as { agentId?: string; offset?: number; key?: string }
      switch (method) {
        case 'agents.list': return Promise.resolve({ agents, defaultId: 'main' })
        case 'models.list': return Promise.resolve({ models: [] })
        case 'sessions.list': {
          const all = state.rows.filter((r) => !p.agentId || r.key.startsWith(`agent:${p.agentId}:`))
          const start = p.offset ?? 0
          const end = start + (opts.pageSize ?? Math.max(all.length, 1))
          const more = end < all.length
          return Promise.resolve({ sessions: all.slice(start, end), hasMore: more, ...(more && { nextOffset: end }) })
        }
        case 'sessions.describe': {
          const found = state.rows.find((r) => r.key === p.key)
          return found ? Promise.resolve({ session: found }) : Promise.reject(new Error('unknown session'))
        }
        case 'sessions.create': {
          const key = `agent:${p.agentId}:dashboard:new-${++state.created}`
          state.rows.push(row(key))
          return Promise.resolve({ key, sessionId: `sid-${state.created}` })
        }
        case 'chat.send': return state.failSend ? Promise.reject(new Error('send failed')) : Promise.resolve({})
        case 'chat.history': return Promise.resolve({ messages: [], hasMore: false })
        default: return Promise.resolve({})
      }
    }),
    addEventListener: vi.fn((key: string) => { calls.push({ method: 'addEventListener', params: key }); return () => {} }),
    addAgentEventListener: vi.fn(() => () => {}),
    addSessionToolListener: vi.fn(() => () => {}),
  }
  return fake as unknown as GatewayConnection & typeof fake
}

const names = (m: SessionManager) => m.getSnapshot().sessions.map((s) => s.name)
const callsTo = (c: { calls: Call[] }, method: string) => c.calls.filter((x) => x.method === method)

async function started(
  connection: ReturnType<typeof createScriptedConnection>,
  prefs?: { hiddenPatterns: string[]; carryOverMinutes: number },
  lastSessionByAgent: Record<string, string> = {},
) {
  const manager = new SessionManager(connection, 'main', 'main', lastSessionByAgent, prefs)
  await manager.initialize()
  return manager
}

describe('SessionManager: session list', () => {
  test('lists the selected agent with the gateway exclusions and without asking for archived sessions', async () => {
    const connection = createScriptedConnection()
    await started(connection)

    const params = callsTo(connection, 'sessions.list')[0].params as Record<string, unknown>
    expect(params).toMatchObject({
      agentId: 'main',
      excludeCron: true,
      excludeSystem: true,
      excludeSubagents: true,
      excludeDock: true,
      includeDerivedTitles: true,
      includeLastMessage: true,
    })
    expect('archived' in params).toBe(false)
  })

  test('follows nextOffset while hasMore is true and merges every page', async () => {
    const rows = ['main', 'ios-1', 'ios-2', 'ios-3', 'ios-4'].map((n) => row(`agent:main:${n}`))
    const connection = createScriptedConnection({ rows, pageSize: 2 })
    const manager = await started(connection)

    const lists = callsTo(connection, 'sessions.list').map((c) => c.params as { offset?: number })
    expect(lists.slice(0, 3).map((p) => p.offset ?? 0)).toEqual([0, 2, 4])
    expect(names(manager).sort()).toEqual(['ios-1', 'ios-2', 'ios-3', 'ios-4', 'main'])
  })

  test('drops names the filter patterns hide and lists every other conversation, whatever its name', async () => {
    const connection = createScriptedConnection({
      rows: [
        row('agent:main:main'),
        row('agent:main:main:heartbeat'),
        row('agent:main:probe'),
        row('agent:main:probe-2'),
        row('agent:main:ios-8f3a'),
        row('agent:main:discord:channel:1'),
        row('agent:main:dashboard:u1'),
      ],
    })
    const manager = await started(connection, { hiddenPatterns: ['*:heartbeat', 'probe'], carryOverMinutes: 60 })

    expect(names(manager).sort()).toEqual(['dashboard:u1', 'discord:channel:1', 'ios-8f3a', 'main', 'probe-2'])
  })

  test('always lists the default session, even when the gateway returned no rows', async () => {
    const manager = await started(createScriptedConnection({ rows: [] }))
    expect(names(manager)).toEqual(['main'])
  })

  test('switching agent lists that agent, with its own id in the request', async () => {
    const connection = createScriptedConnection({
      rows: [row('agent:main:main'), row('agent:helper:main'), row('agent:helper:ios-1')],
    })
    const manager = await started(connection)
    await manager.switchTo('helper')

    expect((callsTo(connection, 'sessions.list').at(-1)?.params as { agentId?: string }).agentId).toBe('helper')
    expect(names(manager).sort()).toEqual(['ios-1', 'main'])
  })
})

describe('SessionManager: active session row', () => {
  test('a finished run refreshes context usage from sessions.describe by key, not from the list', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main', { totalTokens: 10, contextTokens: 1000 })] })
    const manager = await started(connection)
    connection.state.rows = [row('agent:main:main', { totalTokens: 400, contextTokens: 1000 })]
    connection.calls.length = 0

    manager.getSnapshot().activeSession?.onRunComplete?.()
    await vi.waitFor(() => expect(manager.getSnapshot().contextTokens).toBe(400))

    expect(callsTo(connection, 'sessions.describe')[0].params).toEqual({ key: 'agent:main:main' })
    expect(callsTo(connection, 'sessions.list')).toEqual([])
  })
})

describe('SessionManager: new chat', () => {
  test('New chat makes a draft for the same agent, only reading the previous session, and leaves it listed', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main'), row('agent:main:dashboard:u1')] })
    const manager = await started(connection, undefined, { main: 'dashboard:u1' })
    expect(manager.getSnapshot().isDraft).toBe(false)
    connection.calls.length = 0

    await manager.newSession()

    // The one call is a read of the previous session for model carry-over.
    expect(connection.calls.map((c) => c.method)).toEqual(['sessions.describe'])
    const snap = manager.getSnapshot()
    expect(snap.isDraft).toBe(true)
    expect(snap.currentAgent).toBe('main')
    expect(names(manager)).toContain('dashboard:u1')
  })

  test('opening an existing session leaves the draft', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main'), row('agent:main:ios-1')] })
    const manager = await started(connection)
    await manager.newSession()

    await manager.selectSession('ios-1')

    expect(manager.getSnapshot().isDraft).toBe(false)
    expect(manager.getSnapshot().currentSessionName).toBe('ios-1')
  })
})

describe('SessionManager: sending', () => {
  test('outside a draft, send goes to the active session and creates nothing', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main')] })
    const manager = await started(connection)

    await manager.send('hello')

    expect(callsTo(connection, 'sessions.create')).toEqual([])
    const sends = callsTo(connection, 'chat.send')
    expect(sends).toHaveLength(1)
    expect(sends[0].params).toMatchObject({ sessionKey: 'agent:main:main', message: 'hello' })
  })

  test('the first message of a draft creates the session, listens on its key, and only then sends into it', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main')] })
    const manager = await started(connection)
    await manager.newSession()

    await manager.send('first words')

    const create = callsTo(connection, 'sessions.create')
    expect(create).toHaveLength(1)
    expect(create[0].params).toEqual({ agentId: 'main' })
    const key = 'agent:main:dashboard:new-1'

    const at = (pred: (c: Call) => boolean) => connection.calls.findIndex(pred)
    const created = at((c) => c.method === 'sessions.create')
    const listening = at((c) => c.method === 'addEventListener' && c.params === key)
    const sent = at((c) => c.method === 'chat.send')
    expect(created).toBeGreaterThanOrEqual(0)
    expect(listening).toBeGreaterThan(created)
    expect(sent).toBeGreaterThan(listening)
    expect(connection.calls[sent].params).toMatchObject({ sessionKey: key, message: 'first words' })

    const snap = manager.getSnapshot()
    expect(snap.isDraft).toBe(false)
    expect(snap.currentSessionName).toBe('dashboard:new-1')
    expect(snap.currentAgent).toBe('main')
  })

  test('later messages go to the session the first one created', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main')] })
    const manager = await started(connection)
    await manager.newSession()

    await manager.send('one')
    await manager.send('two')

    expect(callsTo(connection, 'sessions.create')).toHaveLength(1)
    expect(callsTo(connection, 'chat.send').map((c) => (c.params as { sessionKey: string }).sessionKey))
      .toEqual(['agent:main:dashboard:new-1', 'agent:main:dashboard:new-1'])
  })

  test('when the send fails after the session exists, the manager is on the new session and a retry reuses it', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main')] })
    const manager = await started(connection)
    await manager.newSession()
    connection.state.failSend = true

    await expect(manager.send('lost?')).rejects.toThrow('send failed')

    const snap = manager.getSnapshot()
    expect(snap.isDraft).toBe(false)
    expect(snap.currentSessionName).toBe('dashboard:new-1')

    connection.state.failSend = false
    await manager.send('lost?')
    expect(callsTo(connection, 'sessions.create')).toHaveLength(1)
    expect((callsTo(connection, 'chat.send').at(-1)?.params as { sessionKey: string }).sessionKey).toBe('agent:main:dashboard:new-1')
  })
})

describe('SessionManager: model carry-over into a new chat', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  // The previous session selected lmstudio/big; its last run fell back to
  // lmstudio/fallback, which must not be what carries over.
  const previous = (lastInteractionAt: number | undefined, model = 'big') => row('agent:main:main', {
    model,
    modelProvider: 'lmstudio',
    activeModel: 'fallback',
    activeModelProvider: 'lmstudio',
    lastInteractionAt,
  })

  async function sendFromDraft(prev: Row, carryOverMinutes = 60) {
    const connection = createScriptedConnection({ rows: [prev] })
    const manager = await started(connection, { hiddenPatterns: [], carryOverMinutes })
    await manager.newSession()
    await manager.send('hi')
    return callsTo(connection, 'sessions.create')[0].params
  }

  test('a non-default selected model used within the window is passed to sessions.create, qualified, and not the fallback model', async () => {
    expect(await sendFromDraft(previous(NOW - 10 * MINUTE))).toEqual({ agentId: 'main', model: 'lmstudio/big' })
  })

  test('a model last used outside the configured window is not passed', async () => {
    const params = await sendFromDraft(previous(NOW - 10 * MINUTE), 5)
    expect(params).toEqual({ agentId: 'main' })
    expect('model' in (params as object)).toBe(false)
  })

  test('the agent default is not passed, so the new session follows the default', async () => {
    expect(await sendFromDraft(previous(NOW - MINUTE, 'small'))).toEqual({ agentId: 'main' })
  })

  test('a previous session with no recorded interaction carries nothing', async () => {
    expect(await sendFromDraft(previous(undefined))).toEqual({ agentId: 'main' })
  })
})

describe('SessionManager: agent switching', () => {
  test('switching agent with no remembered session opens that agent\'s main, never the previous agent\'s session name', async () => {
    const connection = createScriptedConnection({
      rows: [row('agent:main:main'), row('agent:main:dashboard:abc'), row('agent:helper:main')],
    })
    const manager = await started(connection, undefined, { main: 'dashboard:abc' })
    expect(manager.getSnapshot().currentSessionName).toBe('dashboard:abc')
    connection.calls.length = 0

    await manager.switchTo('helper')

    expect(manager.getSnapshot().currentAgent).toBe('helper')
    expect(manager.getSnapshot().currentSessionName).toBe('main')
    expect(callsTo(connection, 'chat.history')[0].params).toMatchObject({ sessionKey: 'agent:helper:main' })
    expect(JSON.stringify(connection.calls)).not.toContain('agent:helper:dashboard:abc')
  })

  test('switching agent opens the session last viewed with that agent when it is in the list', async () => {
    const connection = createScriptedConnection({
      rows: [row('agent:main:main'), row('agent:helper:main'), row('agent:helper:ios-7')],
    })
    const manager = await started(connection, undefined, { helper: 'ios-7' })

    await manager.switchTo('helper')

    expect(manager.getSnapshot().currentSessionName).toBe('ios-7')
  })

  test('a remembered session missing from the list falls back to main', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:main:main'), row('agent:helper:main')] })
    const manager = await started(connection, undefined, { helper: 'ios-archived' })

    await manager.switchTo('helper')

    expect(manager.getSnapshot().currentSessionName).toBe('main')
    expect(JSON.stringify(connection.calls)).not.toContain('ios-archived')
  })

  test('a remembered session that the filter hides falls back to main', async () => {
    const connection = createScriptedConnection({ rows: [row('agent:helper:main'), row('agent:helper:probe')] })
    const manager = await started(connection, { hiddenPatterns: ['probe'], carryOverMinutes: 60 }, { helper: 'probe' })

    await manager.switchTo('helper')

    expect(manager.getSnapshot().currentSessionName).toBe('main')
  })

  test('on load, the remembered session opens when listed and main otherwise', async () => {
    const listed = await started(createScriptedConnection({ rows: [row('agent:main:main'), row('agent:main:ios-1')] }), undefined, { main: 'ios-1' })
    expect(listed.getSnapshot().currentSessionName).toBe('ios-1')

    const gone = await started(createScriptedConnection({ rows: [row('agent:main:main')] }), undefined, { main: 'ios-1' })
    expect(gone.getSnapshot().currentSessionName).toBe('main')
  })
})

describe('SessionManager: model choice in a draft', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  const previous = (model: string) => row('agent:main:main', { model, modelProvider: 'lmstudio', lastInteractionAt: NOW - 5 * MINUTE })
  const draftOn = async (prev: Row) => {
    const connection = createScriptedConnection({ rows: [prev] })
    const manager = await started(connection, { hiddenPatterns: [], carryOverMinutes: 60 })
    await manager.newSession()
    return { connection, manager }
  }

  test('the selector shows the carried-over model while drafting', async () => {
    const { manager } = await draftOn(previous('big'))
    expect(manager.getSnapshot().currentModel).toBe('lmstudio/big')
  })

  test('the selector shows the agent default when nothing carries over', async () => {
    const { manager } = await draftOn(previous('small'))
    expect(manager.getSnapshot().currentModel).toBe(DEFAULT_MODEL)
  })

  test('patchModel in a draft makes no gateway call, shows the choice, and the created session carries it', async () => {
    const { connection, manager } = await draftOn(previous('small'))
    connection.calls.length = 0

    await manager.patchModel('lmstudio/other')

    expect(connection.calls).toEqual([])
    expect(manager.getSnapshot().currentModel).toBe('lmstudio/other')
    await manager.send('hi')
    expect(callsTo(connection, 'sessions.create')[0].params).toEqual({ agentId: 'main', model: 'lmstudio/other' })
  })

  test('choosing the agent default in a draft omits the model', async () => {
    const { connection, manager } = await draftOn(previous('big'))
    await manager.patchModel(DEFAULT_MODEL)
    await manager.send('hi')
    expect(callsTo(connection, 'sessions.create')[0].params).toEqual({ agentId: 'main' })
  })
})
