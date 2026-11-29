/** Installed workbench operations; runtime registration remains a separate source of truth. */
import type { Context } from '@deepseek-ai/cordis'
import type { BundleInfo, ChangeResult } from '@deepseek-ai/dsh-api-remotes/client'
import semver from 'semver'
import { workbenchArchiveSource, type PublishedWorkbench } from '@actvero/dsh-client-account/protocol'
import { WorkbenchHostCompatibilityError } from '../../workbench-protocol.ts'
import { readWorkbenchPackage } from '../../workbench-archive.ts'

type InstallBundle = Context['remote']['pluginManager']['installBundle']
interface WorkbenchInstall {
  name: string
  path: string
  options: NonNullable<Parameters<InstallBundle>[1]>
  stillCurrent?: () => boolean
}

/** Localized outcome with optional installer diagnostics. */
export type WorkbenchNotice = 'invalidPackage' | 'desktopOnly' | 'importFailed' | 'incompatible' | 'restart'
  | 'currentVersion' | 'olderVersion' | 'wrongPackage' | 'changedElsewhere'
  | 'operationFailed' | 'overridden' | 'unknownOutcome' | 'stopFirst' | 'activeConversation' | 'sessionStateUnavailable'
  | 'platformDownloadFailed' | 'platformConflict' | 'platformDenied' | 'platformCheckFailed'
  | { kind: 'hostIncompatible'; requiredHostApi: string; currentHostApi: string }

/** Reviewed replacement, held only until the person confirms or cancels. */
export interface WorkbenchUpdate {
  name: string
  from: string
  to: string
  path: string
  enabled: boolean
}

/** Installed inventory and operation state shared by workbench views. */
export interface WorkbenchManagement {
  bundles: readonly BundleInfo[]
  refreshing: boolean
  inventoryFailed: boolean
  busy: string | null
  notice: WorkbenchNotice | null
  diagnostic: string
  pendingUpdate: WorkbenchUpdate | null
  pendingBuilds: readonly string[]
  updatedForRestart: { name: string; version: string } | null
  restart: readonly string[]
}

/** Create profile operations; failed reads retain the last list but disable writes until refreshed.
 * @param remote Host package manager facade.
 * @param publish Update the registered view state.
 * @param beforeChange Refresh linked conversation activity and reject changes while its state is running or unavailable.
 * @returns Actions and disposal for the owning client registration.
 */
export function createWorkbenchManagement(
  remote: Pick<Context['remote']['pluginManager'], 'listBundles' | 'installBundle' | 'setBundleEnabled' | 'removeBundle'>,
  publish: (state: WorkbenchManagement) => void,
  beforeChange: (name: string) => Promise<'activeConversation' | 'sessionStateUnavailable' | null>,
) {
  let state: WorkbenchManagement = {
    bundles: [], refreshing: false, inventoryFailed: false, busy: null, notice: null, diagnostic: '', pendingUpdate: null, pendingBuilds: [], restart: [], updatedForRestart: null,
  }
  let blockedInstall: WorkbenchInstall | undefined
  let disposed = false
  const isDisposed = () => disposed
  let loading: Promise<void> | undefined
  let requested = false
  const update = (patch: Partial<WorkbenchManagement>) => { state = { ...state, ...patch }; if (!disposed) publish(state) }
  const refresh = (): Promise<void> => {
    requested = true
    if (loading) return loading
    loading = (async () => {
      update({ refreshing: true })
      while (requested && !disposed) {
        requested = false
        try {
          const result = await remote.listBundles()
          if (!result.ok) { update({ inventoryFailed: true }); continue }
          update({ bundles: result.value, inventoryFailed: false })
        } catch (error) {
          console.warn('Unable to refresh installed workbenches', error)
          update({ inventoryFailed: true })
        }
      }
      update({ refreshing: false })
    })().finally(() => { loading = undefined })
    return loading
  }
  const outcome = (result: ChangeResult) => {
    let notice: WorkbenchNotice | null
    switch (result.application) {
      case 'applied': notice = null; break
      case 'restart-required': notice = 'restart'; update({ restart: [...new Set([...state.restart, result.target])] }); break
      case 'overridden': notice = 'overridden'; break
      case 'cancelled': notice = null; break
      case 'failed':
        notice = result.error?.code === 'incompatible-version' ? 'incompatible'
          : result.error?.code === 'stale-approval' ? 'changedElsewhere'
            : result.error?.code === 'stop-profile' || result.error?.code === 'bundle-in-use' ? 'stopFirst' : 'operationFailed'
        break
    }
    update({ notice, diagnostic: notice === null ? '' : result.error?.diagnostic ?? result.packageResult?.kind ?? '' })
  }
  const run = async (target: string, operation: () => ReturnType<InstallBundle>, installRequest?: WorkbenchInstall) => {
    if (state.busy || state.inventoryFailed || disposed || blockedInstall) return false
    update({ busy: target, notice: null, diagnostic: '' })
    try {
      const blocked = await beforeChange(target)
      if (isDisposed()) return
      if (blocked) { update({ notice: blocked }); return }
      const result = await operation()
      if (result.ok) {
        const pendingBuilds = result.value.pendingBuilds
        if (result.value.application === 'failed' && result.value.packageResult?.kind === 'build-blocked'
          && installRequest && pendingBuilds?.length) {
          blockedInstall = installRequest
          update({ pendingBuilds })
          return false
        }
        const replacement = installRequest?.options.replace
        if (result.value.application === 'restart-required' && replacement && installRequest?.options.enabled) {
          update({ updatedForRestart: { name: target, version: replacement.nextVersion } })
        }
        outcome(result.value)
        return result.value.application === 'applied'
      }
      update({ notice: 'unknownOutcome' })
    } catch (error) {
      console.warn('Workbench operation outcome unavailable', error)
      update({ notice: 'unknownOutcome' })
    } finally {
      await refresh()
      update({ busy: null })
    }
    return false
  }
  const install = (request: WorkbenchInstall, approvedBuilds?: string[]) => run(request.name,
    () => remote.installBundle(request.path, { ...request.options, ...(approvedBuilds ? { approvedBuilds } : {}) }), request)
  const clearBuilds = () => {
    blockedInstall = undefined
    update({ pendingBuilds: [] })
  }
  return {
    initial: state,
    async maintain(this: void, name: string, operation: () => Promise<void>) {
      if (state.busy || state.inventoryFailed || disposed || blockedInstall) return
      update({ busy: name, notice: null })
      try {
        const blocked = await beforeChange(name)
        if (blocked) { update({ notice: blocked }); return }
        await operation()
      } finally { await refresh(); update({ busy: null }) }
    },
    refresh,
    dispose: () => { disposed = true },
    report(this: void, notice: WorkbenchNotice) { update({ notice, diagnostic: '' }) },
    cancelBuilds() { if (!state.busy) clearBuilds() },
    async confirmBuilds() {
      if (!blockedInstall || state.busy || disposed) return
      const request = blockedInstall
      const names = [...state.pendingBuilds]
      clearBuilds()
      if (request.stillCurrent?.() === false) { update({ notice: 'changedElsewhere' }); return }
      await install(request, names)
    },
    async installPublished(
      this: void,
      release: PublishedWorkbench,
      scope: string,
      download: () => Promise<string>,
      stillCurrent: () => boolean,
    ) {
      if (state.busy || state.inventoryFailed || disposed || blockedInstall) return false
      update({ busy: release.packageName, notice: null, diagnostic: '', pendingUpdate: null })
      const current = state.bundles.find(bundle => bundle.name === release.packageName && bundle.installed)
      try {
        if (current) {
          const source = workbenchArchiveSource(current.source)
          if (!source || source.scope !== scope || source.workbenchId !== release.workbenchId
            || !current.removable || !current.version || !semver.valid(current.version)
            || !semver.valid(release.version) || !semver.gt(release.version, current.version)) {
            update({ notice: 'platformConflict' })
            return false
          }
        }
        let path: string
        try {
          path = await download()
        } catch {
          if (stillCurrent()) update({ notice: 'platformDownloadFailed' })
          return false
        }
        if (isDisposed() || !stillCurrent()) return false
        update({ busy: null })
        return await install({ name: release.packageName, path, stillCurrent, options: {
          enabled: true, registry: null,
          ...(current?.version ? { replace: {
            name: release.packageName,
            version: current.version,
            nextVersion: release.version,
            ...(current.source ? { source: current.source } : {}),
          } }
            : { installNew: { name: release.packageName, version: release.version } }),
        } })
      } finally {
        update({ busy: null })
      }
    },
    dismissRestart() { update({ updatedForRestart: null }) },
    offerRestart(name: string, version: string) { update({ updatedForRestart: { name, version } }) },
    cancelUpdate() { if (!state.busy) update({ pendingUpdate: null }) },
    async confirmUpdate() {
      const pending = state.pendingUpdate
      if (!pending || state.busy || blockedInstall) return
      update({ pendingUpdate: null })
      await install({ name: pending.name, path: pending.path, options: {
        enabled: pending.enabled, registry: null, replace: { name: pending.name, version: pending.from, nextVersion: pending.to },
      } })
    },
    async importFile(file: File, expectedName?: string) {
      if (state.busy || disposed || blockedInstall) return
      update({ busy: 'inspect', notice: null, diagnostic: '', pendingUpdate: null })
      try {
        const summary = await readWorkbenchPackage(file)
        if (!summary || semver.valid(summary.version) !== summary.version) { update({ notice: 'invalidPackage' }); return }
        if (expectedName && expectedName !== summary.name) { update({ notice: 'wrongPackage' }); return }
        const bridge = (globalThis as { __DSH_HOST_PATHS__?: { pathFor(file: File): string } }).__DSH_HOST_PATHS__
        const path = bridge?.pathFor(file)
        if (!path) { update({ notice: 'desktopOnly' }); return }
        await refresh()
        if (state.inventoryFailed) return
        const current = state.bundles.find(bundle => bundle.name === summary.name && bundle.installed)
        if (current) {
          if (workbenchArchiveSource(current.source)) { update({ notice: 'platformConflict' }); return }
          if (!current.version || !semver.valid(current.version) || !current.removable) { update({ notice: 'operationFailed' }); return }
          if (semver.eq(summary.version, current.version)) { update({ notice: 'currentVersion' }); return }
          if (semver.lt(summary.version, current.version)) { update({ notice: 'olderVersion' }); return }
          update({ pendingUpdate: { name: summary.name, from: current.version, to: summary.version, path, enabled: current.enabled } })
        } else if (expectedName) update({ notice: 'changedElsewhere' })
        else {
          // Transfer the inspection's write guard directly to the installer.
          update({ busy: null })
          await install({ name: summary.name, path, options: { enabled: true, registry: null } })
        }
      } catch (error) {
        if (error instanceof WorkbenchHostCompatibilityError) {
          update({ notice: { kind: 'hostIncompatible', requiredHostApi: error.requiredHostApi, currentHostApi: error.currentHostApi } })
          return
        }
        console.warn('Unable to inspect workbench archive', error)
        update({ notice: 'importFailed' })
      } finally { update({ busy: null }) }
    },
    async setEnabled(this: void, name: string, enabled: boolean) {
      return run(name, () => remote.setBundleEnabled(name, enabled))
    },
    async remove(name: string, version?: string) {
      await run(name, () => remote.removeBundle(name, version))
    },
  }
}
