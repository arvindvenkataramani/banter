import type { GatewayConnection } from './gateway-connection'
import type { AgentEntry, ModelCatalogEntry, GatewaySessionRow, SessionListEntry } from './gateway-types'
import type { Session } from './session'
import { AgentRegistry } from './agent-registry'
import { SessionStore } from './session-store'
import type { VoiceAnnotation } from './controls'
import { makeSessionKey } from './gateway-utils'
import { isHiddenSession } from './session-filter'
import { carryOverModel } from './model-carry-over'

export interface SessionPrefs {
  hiddenPatterns: string[]
  carryOverMinutes: number
}

export interface SessionManagerSnapshot {
  activeSession: Session | null
  currentAgent: string
  currentSessionName: string
  currentModel: string
  contextTokens: number | null
  contextWindow: number | null
  agents: AgentEntry[]
  models: ModelCatalogEntry[]
  sessionKeys: string[]
  sessions: SessionListEntry[]
  // A draft is a new chat that has no session yet; the first send creates it.
  isDraft: boolean
}

// Titles come from the first user message, which for some sessions is an
// injected envelope rather than anything typed. Strip it.
export function stripInjectedEnvelope(text: string): string {
  let out = text
  // Arrives collapsed to one line and truncated, so the closing fence is
  // often gone — match it when present, otherwise take the rest.
  out = out.replace(/^[^\n]*?\(untrusted metadata\):\s*```[a-z]*\s*[\s\S]*?(?:```\s*|$)/i, '')
  // Bracketed preambles like "[OpenClaw heartbeat …]" or "[WhatsApp 2026-…]".
  out = out.replace(/^\s*\[[^\]]{0,120}\]\s*/, '')
  return out.trim()
}

function toSessionList(rows: GatewaySessionRow[], prefix: string, defaultSessionName: string): SessionListEntry[] {
  const entries = rows.map((row) => {
    // derivedTitle comes from the gateway (first user message); fall back to
    // an explicit label, then to the bare name for untitled sessions.
    const name = row.key.slice(prefix.length)
    const derived = stripInjectedEnvelope(row.derivedTitle ?? '')
    return {
      key: row.key,
      name,
      title: derived || row.label?.trim() || name,
      preview: stripInjectedEnvelope(row.lastMessagePreview ?? '') || undefined,
      updatedAt: row.updatedAt,
    }
  })
  if (!entries.some((e) => e.name === defaultSessionName)) {
    entries.push({ key: `${prefix}${defaultSessionName}`, name: defaultSessionName, title: defaultSessionName, preview: undefined, updatedAt: null })
  }
  return entries.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}


const METADATA_RETRY_MS = 1000
const METADATA_RETRY_LIMIT = 5

function qualify(provider: string | null | undefined, model: string): string {
  return provider ? `${provider}/${model}` : model
}

// The model the chat shows for a session row. A run that fell back reports the
// model it used as activeModel; that wins, unless the row's last run ended
// before the user's most recent switch (selectedAt, gateway clock), in which
// case it describes a model the user has since moved away from.
export function displayedModel(row: GatewaySessionRow, selectedAt: number | null): string | null {
  const ranAfterSelection = selectedAt == null || (row.endedAt ?? 0) > selectedAt
  if (row.activeModel && ranAfterSelection) return qualify(row.activeModelProvider, row.activeModel)
  return row.model ? qualify(row.modelProvider, row.model) : null
}

function persistLastAgent(agentId: string): void {
  fetch('/api/gateway/lastAgent', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agentId }),
  }).catch(() => {})
}

function persistLastSession(agentId: string, sessionName: string): void {
  fetch('/api/gateway/lastSession', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agentId, sessionName }),
  }).catch(() => {})
}

export class SessionManager {
  private connection: GatewayConnection
  private agentRegistry: AgentRegistry
  private sessionStore: SessionStore

  private _activeSession: Session | null = null
  private _currentAgent = ''
  private _currentSessionName = ''
  private _currentModel = ''
  private _contextTokens: number | null = null
  private _contextWindow: number | null = null
  private _modelCatalog: ModelCatalogEntry[] = []
  private _models: ModelCatalogEntry[] = []
  private _sessionKeys: string[] = []
  private _sessionList: SessionListEntry[] = []
  private _isDraft = false
  // The session that was open when the draft began; its model may carry over.
  private _draftPreviousKey: string | null = null
  private _creating: Promise<void> | null = null
  // The model the draft's session will be created with: the carry-over result,
  // or the user's choice. Empty means the agent's default.
  private _draftModel = ''
  private _draftModelChosen = false
  private initialized = false
  private _modelPatchPending = false
  // Gateway time of the last model switch in the active session; null when the
  // user hasn't switched since opening it.
  private _modelSelectedAt: number | null = null

  private listeners = new Set<() => void>()
  private snapshot: SessionManagerSnapshot = {
    activeSession: null,
    currentAgent: '',
    currentSessionName: '',
    currentModel: '',
    contextTokens: null,
    contextWindow: null,
    agents: [],
    models: [],
    sessionKeys: [],
    sessions: [],
    isDraft: false,
  }

  private preferredAgentId: string | undefined
  private defaultSessionName: string
  private lastSessionByAgent: Record<string, string>
  private prefs: SessionPrefs
  private unsubscribeEvent: (() => void) | null = null
  private unsubscribeAgentEvent: (() => void) | null = null
  private unsubscribeSessionTool: (() => void) | null = null
  private unsubscribeConversationEvent: (() => void) | null = null

  constructor(
    connection: GatewayConnection,
    preferredAgentId?: string,
    defaultSession?: string,
    lastSessionByAgent?: Record<string, string>,
    sessionPrefs?: SessionPrefs,
  ) {
    this.connection = connection
    this.agentRegistry = new AgentRegistry()
    this.sessionStore = new SessionStore()
    this.preferredAgentId = preferredAgentId
    this.defaultSessionName = defaultSession ?? 'main'
    this.lastSessionByAgent = lastSessionByAgent ?? {}
    this.prefs = sessionPrefs ?? { hiddenPatterns: [], carryOverMinutes: 60 }
    // Reconnect is a fresh projection over durable history, not a resumption of
    // in-memory state: anything that landed while we were offline is only
    // visible by re-fetching. Event listeners are keyed by sessionKey and
    // outlive the socket, so they don't need re-establishing.
    this.connection.onReconnected = () => {
      // Reconnect is a new projection over durable history, not a resumption:
      // drop any live-run residue before re-fetching, so a run that was
      // mid-flight when the connection dropped doesn't leave stale items.
      const session = this._activeSession
      if (session) {
        session.conversation.reset()
        // Subscriptions are per-connection — this session-scoped one was
        // previously only ever issued once, in switchTo, and silently never
        // re-established after a reconnect.
        this.connection.call('sessions.messages.subscribe', { key: session.sessionKey }).catch(() => {})
        session.loadHistory().catch(() => {})
      }
      // Subscriptions are per-connection, so re-establish after a reconnect.
      this.subscribeSessions()
      if (this._currentAgent) this.refreshSessionKeys(this._currentAgent).then(() => this.notify()).catch(() => {})
    }
    // Reorders the list as conversations are touched, here or on another device.
    this.connection.onSessionsChanged = () => {
      if (!this._currentAgent) return
      this.refreshSessionKeys(this._currentAgent).then(() => this.notify()).catch(() => {})
    }
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      // Session surfaces the failure via errorMessage; swallow here so the
      // rejection doesn't escape as an unhandled promise.
      this._activeSession?.loadHistory().catch(() => {})
      return
    }
    this.initialized = true
    this.subscribeSessions()

    const [agentsResult, modelsResult] = await Promise.all([
      this.connection.call('agents.list', {}).catch(() => null),
      this.connection.call('models.list', {}).catch(() => null),
    ])

    const agents = agentsResult as { defaultId?: string; agents?: AgentEntry[] } | null
    if (agents?.agents?.length) {
      this.agentRegistry.populate(agents.agents, agents.defaultId)
    }

    const models = modelsResult as { models?: ModelCatalogEntry[] } | null
    if (models?.models?.length) {
      this._modelCatalog = models.models
    }

    const preferred = this.preferredAgentId ? this.agentRegistry.list().find(a => a.id === this.preferredAgentId) : undefined
    const agentId = preferred?.id ?? this.agentRegistry.getDefault()?.id ?? this.agentRegistry.list()[0]?.id ?? 'main'
    await this.switchTo(agentId)
  }

  private subscribeSessions(): void {
    this.connection.call('sessions.subscribe', {}).catch(() => {})
  }

  async switchTo(agentId: string, sessionName?: string): Promise<void> {
    // Without a name, open the agent's last-viewed session if it is listed, else
    // its default. The list is read first so a name from another agent never carries.
    if (sessionName === undefined) await this.refreshSessionList(agentId)
    const name = sessionName ?? this.rememberedSession(agentId)
    const key = makeSessionKey(agentId, name)
    const session = this.sessionStore.getOrCreate(key, this.connection)

    this.unsubscribeEvent?.()
    this.unsubscribeAgentEvent?.()
    this.unsubscribeSessionTool?.()
    this.unsubscribeConversationEvent?.()
    this.unsubscribeEvent = this.connection.addEventListener(key, (e) => session.applyEvent(e))
    // Compaction now routes entirely through Conversation.ingest (fed via
    // addAgentEventListener below) — the old compaction-only registry was
    // retired. The one side effect that registry used to trigger (refreshing
    // session metadata once a compaction completes) now comes from
    // Conversation's own ordered tap, which sees every event including
    // compaction ones.
    this.unsubscribeConversationEvent = session.conversation.onEvent((e) => {
      if (e.kind === 'compaction' && e.phase === 'end' && e.completed) {
        this.refreshSessionMetadata().catch(() => {})
      }
    })
    this.unsubscribeAgentEvent = this.connection.addAgentEventListener(key, (p) => session.applyAgentEvent(p))
    this.unsubscribeSessionTool = this.connection.addSessionToolListener(key, (p) => session.applySessionToolEvent(p))

    // Its old transcript-scraping consumer is retired — kept because it may
    // be load-bearing for multi-device liveness; removal is a separate decision.
    this.connection.call('sessions.messages.subscribe', { key }).catch(() => {})

    const agentChanged = this._currentAgent !== agentId
    this._isDraft = false
    this._draftPreviousKey = null
    if (session !== this._activeSession) this._modelSelectedAt = null
    this._activeSession = session
    this._currentAgent = agentId
    this._currentSessionName = name
    this._models = this.modelsForAgent(agentId)

    if (agentChanged && this.initialized) {
      persistLastAgent(agentId)
    }
    if (this.initialized) {
      this.lastSessionByAgent[agentId] = name
      persistLastSession(agentId, name)
    }

    session.onRunComplete = () => {
      this.refreshSessionMetadata().catch(() => {})
    }

    if (sessionName === undefined) await this.refreshActiveRow(agentId)
    else await this.refreshSessionKeys(agentId)

    this.notify()

    session.loadHistory().catch(() => {})
  }

  // Open an existing conversation for the current agent.
  selectSession(sessionName: string): Promise<void> {
    if (!this._isDraft && sessionName === this._currentSessionName) return Promise.resolve()
    return this.switchTo(this._currentAgent, sessionName)
  }

  // Makes the current chat a draft for the current agent. Nothing is created
  // until the first message is sent.
  // Makes the current chat a draft for the current agent. Nothing is created
  // until the first message is sent; the previous session's row decides whether
  // its model carries over.
  async newSession(): Promise<void> {
    if (!this._currentAgent) return
    const agent = this.agentRegistry.list().find((a) => a.id === this._currentAgent)
    if (!this._isDraft) this._draftPreviousKey = makeSessionKey(this._currentAgent, this._currentSessionName)
    this._isDraft = true
    this._draftModel = ''
    this._draftModelChosen = false
    this._modelSelectedAt = null
    this._contextTokens = null
    this._contextWindow = null
    this._currentModel = agent?.model?.primary ?? ''
    this.notify()

    const previousKey = this._draftPreviousKey
    const previousRow = previousKey ? await this.describeSession(previousKey) : null
    if (!this._isDraft || this._draftModelChosen || this._draftPreviousKey !== previousKey) return
    const carried = carryOverModel({
      previous: previousRow
        ? { model: previousRow.model ? qualify(previousRow.modelProvider, previousRow.model) : null, lastInteractionAt: previousRow.lastInteractionAt }
        : null,
      agentDefault: agent?.model?.primary ?? null,
      windowMinutes: this.prefs.carryOverMinutes,
      now: Date.now(),
    })
    if (carried) {
      this._draftModel = carried
      this._currentModel = carried
      this.notify()
    }
  }

  // Sends to the current chat, creating its session first when it is a draft.
  async send(text: string, opts?: { annotation?: VoiceAnnotation }): Promise<void> {
    if (this._isDraft) {
      this._creating ??= this.createFromDraft().finally(() => { this._creating = null })
      await this._creating
    } else if (this._creating) {
      await this._creating
    }
    const session = this._activeSession
    if (!session) return
    await session.controls.send(text, opts)
  }

  private async createFromDraft(): Promise<void> {
    const agentId = this._currentAgent
    const agent = this.agentRegistry.list().find((a) => a.id === agentId)
    const model = this._draftModel && this._draftModel !== agent?.model?.primary ? this._draftModel : undefined
    const created = (await this.connection.call('sessions.create', { agentId, ...(model && { model }) })) as { key: string }
    const prefix = `agent:${agentId}:`
    await this.switchTo(agentId, created.key.startsWith(prefix) ? created.key.slice(prefix.length) : created.key)
  }

  // Selector option keys and the gateway's models.list ids both use the qualified
  // `provider/model` form. The gateway's session row splits these into separate
  // `model` and `modelProvider` fields — refreshSession* recombines them.
  async patchModel(qualifiedModel: string): Promise<void> {
    if (!this._activeSession) return
    if (this._isDraft) {
      this._draftModel = qualifiedModel
      this._draftModelChosen = true
      this._currentModel = qualifiedModel
      this.notify()
      return
    }
    const session = this._activeSession
    this._currentModel = qualifiedModel
    this._modelPatchPending = true
    this.notify()
    try {
      await session.sendModelCommand(qualifiedModel)
      // Stays pending through the verify fetch, so a refresh landing in
      // between can't show the previous run's fallback.
      const row = await this.fetchActiveRow()
      const resolved = row?.model ? qualify(row.modelProvider, row.model) : null
      if (!resolved) {
        throw new Error('Model switch failed: gateway did not report a model')
      }
      this._modelSelectedAt = row?.snapshotAt ?? row?.endedAt ?? 0
      this._currentModel = resolved
      this._modelPatchPending = false
      this.notify()
      if (resolved !== qualifiedModel) {
        throw new Error(`Model switch failed: gateway resolved to ${resolved}`)
      }
    } catch (err) {
      this._modelPatchPending = false
      throw err
    }
  }

  private async describeSession(key: string): Promise<GatewaySessionRow | null> {
    try {
      const res = (await this.connection.call('sessions.describe', { key })) as { session?: GatewaySessionRow }
      return res?.session ?? null
    } catch {
      return null
    }
  }

  // Fetches the active session's row, without the refresh side effects. Used to
  // verify a model switch: it checks the selection (model), not activeModel.
  private fetchActiveRow(): Promise<GatewaySessionRow | null> {
    return this.describeSession(makeSessionKey(this._currentAgent, this._currentSessionName))
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot(): SessionManagerSnapshot {
    return this.snapshot
  }

  // Called when a run ends. The run's terminal chat event can reach us before
  // the gateway has closed the run on the session row and written its token
  // totals, so a row still showing an active run is read again shortly after.
  private async refreshSessionMetadata(attempt = 0): Promise<void> {
    if (this._isDraft) return
    const activeRow = await this.fetchActiveRow()
    if (!activeRow) return
    if (activeRow.hasActiveRun && attempt < METADATA_RETRY_LIMIT) {
      setTimeout(() => { this.refreshSessionMetadata(attempt + 1).catch(() => {}) }, METADATA_RETRY_MS)
    }
    this._contextTokens = activeRow.totalTokens ?? null
    this._contextWindow = activeRow.contextTokens ?? null
    const qualified = displayedModel(activeRow, this._modelSelectedAt)
    if (qualified && !this._modelPatchPending) {
      this._currentModel = qualified
    }
    this.notify()
  }

  private modelsForAgent(agentId: string): ModelCatalogEntry[] {
    const agent = this.agentRegistry.list().find((a) => a.id === agentId)
    if (!agent?.model) return this._modelCatalog

    // Dedupe: a model can be listed as both primary and a fallback (or repeated
    // across fallbacks). Each qualified id must appear once, or the selector
    // renders duplicate-keyed options. Preserve first-seen order (primary first).
    const ids: string[] = []
    const seen = new Set<string>()
    const pushUnique = (id: string) => { if (!seen.has(id)) { seen.add(id); ids.push(id) } }
    if (agent.model.primary) pushUnique(agent.model.primary)
    if (agent.model.fallbacks) agent.model.fallbacks.forEach(pushUnique)
    if (ids.length === 0) return this._modelCatalog

    // models.list returns bare ids (e.g. "qwen/qwen3.5-35b-a3b") with provider as a
    // separate field; agents reference the qualified form ("lmstudio/qwen/..."). Key
    // the lookup map by the qualified form so name/alias survive the join.
    const catalogByQualified = new Map(
      this._modelCatalog.map((m) => [m.provider ? `${m.provider}/${m.id}` : m.id, m]),
    )
    return ids.map((qualified) => {
      const entry = catalogByQualified.get(qualified)
      if (entry) return { ...entry, id: qualified }
      return { id: qualified, name: qualified, provider: '' }
    })
  }

  private rememberedSession(agentId: string): string {
    const remembered = this.lastSessionByAgent[agentId]
    return remembered && this._sessionKeys.includes(remembered) ? remembered : this.defaultSessionName
  }

  // Lists the agent's sessions across every page, minus the names the filter hides.
  // The default session is always listed.
  private async refreshSessionList(agentId: string): Promise<void> {
    try {
      const rows: GatewaySessionRow[] = []
      let offset = 0
      for (;;) {
        // Titles and previews require reading each transcript, so the gateway
        // only computes them on request.
        const res = (await this.connection.call('sessions.list', {
          agentId,
          excludeCron: true,
          excludeSystem: true,
          excludeSubagents: true,
          excludeDock: true,
          includeDerivedTitles: true,
          includeLastMessage: true,
          ...(offset > 0 && { offset }),
        })) as { sessions?: GatewaySessionRow[]; hasMore?: boolean; nextOffset?: number }
        rows.push(...(res?.sessions ?? []))
        if (!res?.hasMore || res.nextOffset == null || res.nextOffset <= offset) break
        offset = res.nextOffset
      }
      const prefix = `agent:${agentId}:`
      const visible = rows.filter((r) => {
        const name = r.key.slice(prefix.length)
        return r.key.startsWith(prefix) && (name === this.defaultSessionName || !isHiddenSession(name, this.prefs.hiddenPatterns))
      })
      this._sessionList = toSessionList(visible, prefix, this.defaultSessionName)
      this._sessionKeys = this._sessionList.map((s) => s.name)
    } catch {
      this._sessionKeys = [this.defaultSessionName]
      this._sessionList = []
    }
  }

  // Reads the effective model and context usage from the active session's row.
  private async refreshActiveRow(agentId: string): Promise<void> {
    if (this._isDraft) return
    const activeRow = await this.describeSession(makeSessionKey(agentId, this._currentSessionName))
    const qualified = activeRow ? displayedModel(activeRow, this._modelSelectedAt) : null
    if (qualified && !this._modelPatchPending) {
      this._currentModel = qualified
    }
    this._contextTokens = activeRow?.totalTokens ?? null
    this._contextWindow = activeRow?.contextTokens ?? null
  }

  private async refreshSessionKeys(agentId: string): Promise<void> {
    await this.refreshSessionList(agentId)
    await this.refreshActiveRow(agentId)
  }

  private notify() {
    this.snapshot = {
      activeSession: this._activeSession,
      currentAgent: this._currentAgent,
      currentSessionName: this._currentSessionName,
      currentModel: this._currentModel,
      contextTokens: this._contextTokens,
      contextWindow: this._contextWindow,
      agents: this.agentRegistry.list(),
      models: this._models,
      sessionKeys: this._sessionKeys,
      sessions: this._sessionList,
      isDraft: this._isDraft,
    }
    for (const listener of this.listeners) {
      listener()
    }
  }
}
