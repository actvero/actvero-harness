import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'

export type WorkDetail = 'compact' | 'standard' | 'detailed'
export type UsageChoice = { development: boolean; detail: WorkDetail } | 'skip'

function hasOverride(user: unknown, field: string): boolean {
  return typeof user === 'object' && user !== null && Object.hasOwn(user, field)
}

/** Apply display preferences before allowing the caller to mark setup complete. */
export async function applyUsageChoice(choice: UsageChoice, chat: Pick<ConfigForm<unknown>, 'getSnapshot' | 'mutate'>,
  developer: Pick<ConfigForm<unknown>, 'getSnapshot'>, setDeveloperTools: (enabled: boolean) => Promise<void>): Promise<void> {
  const skipped = choice === 'skip'
  const development = !skipped && choice.development
  const fields = {
    transcriptView: skipped ? 'standard' : choice.detail,
    performanceUsage: development ? 'detailed' : 'compact',
  }
  const ops = Object.entries(fields)
    .filter(([key]) => !skipped || !hasOverride(chat.getSnapshot().user, key))
    .map(([key, value]) => ({ op: 'set' as const, path: [key], value }))
  if (ops.length && !await chat.mutate(ops)) throw new Error('Could not save chat preferences')
  if (!skipped || !hasOverride(developer.getSnapshot().user, 'enabled')) await setDeveloperTools(development)
}
