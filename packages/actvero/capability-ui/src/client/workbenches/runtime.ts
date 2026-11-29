/** Bind human navigation to native business instances and conversations. */
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { WorkbenchArchiveSource } from '@actvero/dsh-client-account/protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ActveroWorkbench, WorkbenchClientContext } from '../../contracts.ts'
import type { WorkbenchConversationOptions, WorkbenchDocument, WorkbenchId, WorkbenchInstanceId } from '../../types.ts'
import { encodeWorkbenchReference, workbenchReferenceSource, type WorkbenchReferenceInput } from '../../workbench-reference.ts'
import { WorkbenchSelections } from './selection.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { actveroWorkbenchReference: true }
}

const legacyKey = 'actvero.workbenches.project-checklist.v1'

/** Human actions for opening data and selecting a conversation environment. */
export class WorkbenchClientRuntime {
  private readonly pending = new Map<string, Promise<WorkbenchDocument | null>>()
  private readonly conversations = new Map<WorkbenchInstanceId, SessionId>()
  private readonly aiInstances = new Set<WorkbenchInstanceId>()
  private readonly selections = new WorkbenchSelections()
  private readonly selectionGenerations = new Map<SessionId, number>()

  /**
   * @param ctx Client services.
   */
  constructor(private readonly ctx: Context) {}

  /** Resolve business data while leaving UI-only workbenches usable.
   * @param id Registered workbench identifier.
   * @returns Managed document, or null for UI-only providers.
   */
  async open(id: string): Promise<WorkbenchDocument | null> {
    const pending = this.pending.get(id)
    if (pending) return pending
    const operation = this.load(id)
    this.pending.set(id, operation)
    try { return await operation } finally { this.pending.delete(id) }
  }

  private async load(id: string): Promise<WorkbenchDocument | null> {
    const catalog = await this.ctx.remote.actveroWorkbench.list()
    if (!catalog.ok) throw catalog.error
    const provider = catalog.value.find(item => item.id === id)
    if (!provider) return null
    const result = await this.ctx.remote.actveroWorkbench.open(id as WorkbenchId)
    if (!result.ok) throw result.error
    if (provider.aiEnabled) this.aiInstances.add(result.value.instanceId)
    else this.aiInstances.delete(result.value.instanceId)
    if (id !== 'builtin:project-checklist') return result.value
    // The previous built-in stored only these three booleans in the renderer.
    let legacy: unknown
    try { legacy = JSON.parse(localStorage.getItem(legacyKey) ?? '[]') } catch (_error) { legacy = [] }
    const state: unknown = JSON.parse(result.value.json)
    if (typeof state === 'object' && state !== null && 'legacyImported' in state && state.legacyImported === false) {
      const completed = Array.isArray(legacy) ? ['sampleItem1', 'sampleItem2', 'sampleItem3'].filter(item => legacy.includes(item)) : []
      const migrated = await this.ctx.remote.actveroWorkbench.action({ instanceId: result.value.instanceId,
        revision: result.value.revision, action: 'import-legacy', args: JSON.stringify({ completed }) })
      if (!migrated.ok) {
        if (migrated.error.code !== 'workbench/conflict') throw migrated.error
        const latest = await this.ctx.remote.actveroWorkbench.read({ instanceId: result.value.instanceId })
        if (!latest.ok) throw latest.error
        return latest.value
      }
      return migrated.value
    }
    return result.value
  }

  /** Inspect AI availability after open() resolves the installed provider.
   * @param instanceId Opened instance, or null for a UI-only workbench.
   * @returns Whether the provider enables native conversations.
   */
  supportsAI(instanceId: WorkbenchInstanceId | null): boolean { return instanceId !== null && this.aiInstances.has(instanceId) }

  /** Attach the chosen business instance and navigate to its native conversation.
   * @param id Workbench identity.
   * @param sessionId Existing conversation, omitted for a fresh one.
   */
  async select(id: string, sessionId?: SessionId): Promise<void> {
    const document = await this.open(id)
    if (!document) throw new Error('Workbench has no conversation provider')
    const session = await this.bind(document.instanceId, sessionId)
    this.ctx.uiWorkspace.openSession(session)
    this.ctx.layout.selectPanel(null)
  }

  /** Reuse an associated conversation or create one without selecting a UI panel.
   * @param instanceId Business instance.
   * @param sessionId Existing associated conversation; omission prefers this Client's last one.
   * @param options Explicit object choice; only matching conversations may be reused.
   * @returns Native conversation identity after its binding is ready.
   */
  async conversation(instanceId: WorkbenchInstanceId, sessionId?: SessionId, options?: WorkbenchConversationOptions): Promise<SessionId> {
    const choice = options ? { ...options } : undefined
    let target = sessionId ?? this.conversations.get(instanceId)
    if (choice?.fresh) return this.bind(instanceId, undefined, choice)
    if (choice || !target) {
      await this.ctx.sessions.refresh()
      const sessions = this.ctx.sessions.list.getSnapshot()
      const matches = (id: SessionId) => {
        const binding = sessions.byId[id]?.projectionValues?.actveroWorkbench
        return binding?.instanceId === instanceId && (!choice || (binding.object?.id ?? null) === choice.objectId)
      }
      if (!target || !matches(target)) target = sessions.ids.find(matches)
    }
    return this.bind(instanceId, target, choice)
  }

  private async bind(instanceId: WorkbenchInstanceId, sessionId?: SessionId, options?: WorkbenchConversationOptions): Promise<SessionId> {
    const result = await this.ctx.remote.actveroWorkbench.bind({ instanceId, ...(sessionId ? { sessionId } : {}),
      ...(options ? { objectId: options.objectId, ...(sessionId ? { expectedObjectId: options.objectId } : {}) } : {}) })
    if (!result.ok) throw result.error
    this.conversations.set(instanceId, result.value.sessionId)
    await this.ctx.sessions.refresh()
    return result.value.sessionId
  }

  /** Capture business data before preparing an addressed native composer; never sends a message.
   * @param instanceId Business instance supplying the reference.
   * @param sessionId Explicit conversation, otherwise the associated conversation is resolved once.
   * @param selection Author-owned snapshot of the selected object.
   * @param reveal Retain the visible composer or reject if navigation was superseded.
   * @param signal Cancel preparation when the user navigates elsewhere.
   * @returns Conversation whose draft accepted the reference.
   */
  async reference(instanceId: WorkbenchInstanceId | null, sessionId: SessionId | null, selection: WorkbenchReferenceInput,
    reveal: (id: SessionId) => Promise<void>, signal: AbortSignal): Promise<SessionId> {
    const captured = { ...selection }
    const target = sessionId ?? (instanceId ? this.conversations.get(instanceId) : undefined)
    signal.throwIfAborted()
    if (!instanceId) throw new RemoteError('workbench/reference', 'Workbench has no conversation provider', { status: 'unavailable' })
    const bound = await this.conversation(instanceId, target)
    signal.throwIfAborted()
    const document = await this.ctx.remote.actveroWorkbench.read({ instanceId })
    if (!document.ok) throw document.error
    signal.throwIfAborted()
    const ref = encodeWorkbenchReference({ ...captured, schemaVersion: 1, workbenchId: document.value.id, instanceId })
    return this.ctx.sessions.using(bound, { source: 'actveroWorkbenchReference', signal }, async (reference) => {
      await reveal(bound)
      signal.throwIfAborted()
      const input = this.ctx.conversation.input.for(reference.binding.ctx)
      const span = input.captureInsertion()
      if (!input.insertReference({ source: workbenchReferenceSource, ref, label: captured.label, appearance: 'file', clipboardText: ref }, span)) {
        throw new RemoteError('workbench/reference', 'Conversation input is busy; insert the reference again after submission completes.', { status: 'busy' })
      }
      input.focus()
      return bound
    })
  }

  /** Build view callbacks without exposing credentials or service objects.
   * @param instanceId Managed business identity, absent for a UI-only workbench.
   * @param sessionId Conversation whose workbench is being previewed.
   * @param showConversation Render the associated conversation if its view is still active.
   * @param display Apply host presentation choices for this instance.
   * @param displayState Read the mounted presentation.
   * @param reference Insert a fixed snapshot while retaining the addressed composer.
   * @param isCurrent Whether the caller's view is still mounted and its provider loaded.
   * @param descriptor Registered package and version, with its organization scope for platform installs.
   * @returns Capabilities bound to this instance.
   */
  context(instanceId: WorkbenchInstanceId | null, sessionId: SessionId | null,
    showConversation: (id: SessionId) => Promise<void>,
    display: WorkbenchClientContext['display'], displayState: WorkbenchClientContext['displayState'],
    reference: WorkbenchClientContext['reference'], isCurrent: () => boolean = () => true,
    descriptor?: Pick<ActveroWorkbench, 'id' | 'version'> & { source?: WorkbenchArchiveSource }): WorkbenchClientContext {
    return {
      instanceId, sessionId, display, displayState, reference, location: null,
      selection: async (selection) => {
        const captured = selection ? { ...selection } : null
        const target = sessionId ?? (instanceId ? this.conversations.get(instanceId) : undefined)
        if (!instanceId || !target || !isCurrent()) return 'inactive'
        const generation = (this.selectionGenerations.get(target) ?? 0) + 1
        this.selectionGenerations.set(target, generation)
        const binding = this.ctx.sessions.list.getSnapshot().byId[target]?.projectionValues?.actveroWorkbench
        if (binding?.instanceId !== instanceId) return 'inactive'
        const objectId = binding.object?.id ?? null
        return this.ctx.sessions.using(target, { source: 'actveroWorkbenchReference' }, (retained) => {
          const latest = this.ctx.sessions.list.getSnapshot().byId[target]?.projectionValues?.actveroWorkbench
          if (!isCurrent() || this.selectionGenerations.get(target) !== generation
            || latest?.instanceId !== instanceId || (latest.object?.id ?? null) !== objectId) return 'inactive'
          return this.selections.update(this.ctx.conversation.input.for(retained.binding.ctx),
            captured ? { ...captured, schemaVersion: 1, workbenchId: binding.id, instanceId } : null)
        })
      },
      object: sessionId ? this.ctx.sessions.list.getSnapshot().byId[sessionId]?.projectionValues?.actveroWorkbench?.object ?? null : null,
      resourceAddress: instanceId ? `dsh-resource://actvero-workbench/${instanceId}` : null,
      environment: async () => {
        if (!instanceId) return null
        const result = await this.ctx.remote.actveroWorkbench.environment({ instanceId })
        if (!result.ok) throw result.error
        return result.value
      },
      account: async () => {
        const account = await window.actveroAccount?.snapshot()
        if (account?.phase !== 'ready' || !account.user) return null
        return { user: { id: account.user.id, name: account.user.name }, organization: account.organization
          ? { tenantId: account.organization.tenantId, name: account.organization.name } : null }
      },
      models: async () => {
        if (!instanceId) throw new Error('Workbench has no platform provider')
        const result = await this.ctx.remote.actveroWorkbenchPlatform.models({ instanceId })
        if (!result.ok) throw result.error
        return result.value
      },
      config: async () => {
        const bridge = window.actveroAccount
        if (!descriptor || !bridge?.workbenchConfig) throw new Error('workbench_config_unavailable')
        return bridge.workbenchConfig({ packageName: descriptor.id, version: descriptor.version,
          ...(descriptor.source ? { scope: descriptor.source.scope } : {}),
        })
      },
      backend: async ({ path, method, body }) => {
        const bridge = window.actveroAccount
        if (!descriptor?.source || !bridge?.workbenchBackend) throw new Error('workbench_backend_unavailable')
        return bridge.workbenchBackend({ ...descriptor.source, path, method, body })
      },
      conversation: async (options) => {
        if (!instanceId) throw new Error('Workbench has no conversation provider')
        const target = sessionId ?? this.conversations.get(instanceId)
        const bound = await this.conversation(instanceId, target, options)
        await showConversation(bound)
      },
      action: async (revision, action, args) => {
        if (!instanceId) throw new Error('Workbench has no business instance')
        const result = await this.ctx.remote.actveroWorkbench.action({ instanceId, revision, action, args })
        if (!result.ok) throw result.error
        return result.value
      },
    }
  }
}
