/** Device-local first-run state. Native Main owns all credentials. */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'

export interface Config {
  usageSetupComplete: Volatile<boolean>
}
export const Config = z.object({ usageSetupComplete: z.boolean().default(false).volatile() })

/** Expose the first-run marker through Host settings. */
export function apply(ctx: Context): void {
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
