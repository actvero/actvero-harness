// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { UsageSetup, UsageSetupSettings } from '../src/client/UsageSetup.tsx'
import { applyUsageChoice, type UsageChoice } from '../src/client/usage-choice.ts'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
function snapshot(complete = false, user: unknown = {}) {
  return { status: 'ready' as const, value: { usageSetupComplete: complete }, writable: true, revision: 1, base: {}, user }
}
function mount(finish = vi.fn(async (_choice: UsageChoice) => {}), complete = false) {
  return render(<UsageSetup t={makeTranslate(en)} useSetup={select => select(snapshot(complete))} finish={finish} />)
}
it('enters directly for office and keeps a failed save retryable', async () => {
  const finish = vi.fn(async (_choice: UsageChoice) => {}).mockRejectedValueOnce(new Error('offline'))
  mount(finish)
  fireEvent.click(screen.getByRole('checkbox', { name: /Office and creative/ }))
  fireEvent.click(screen.getByRole('button', { name: en.enter }))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: en.enter }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(finish.mock.calls).toEqual([[{ development: false, detail: 'compact' }], [{ development: false, detail: 'compact' }]])
})
it('keeps both choices on Back and allows development with compact details', async () => {
  const finish = vi.fn(async (_choice: UsageChoice) => {})
  mount(finish)
  fireEvent.click(screen.getByRole('checkbox', { name: /Office and creative/ }))
  fireEvent.click(screen.getByRole('checkbox', { name: /Coding and development/ }))
  fireEvent.click(screen.getByRole('button', { name: en.next }))
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: en.next }))
  fireEvent.click(screen.getByRole('radio', { name: /Focus on results/ }))
  fireEvent.click(screen.getByRole('button', { name: en.enter }))
  await waitFor(() => expect(finish).toHaveBeenCalledWith({ development: true, detail: 'compact' }))
})
it('leaves a completed installation alone on the next launch', () => {
  mount(undefined, true)
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('reopens the guide in Settings and cancels without applying any preferences', async () => {
  const finish = vi.fn(async (_choice: UsageChoice) => {})
  render(<UsageSetupSettings t={makeTranslate(en)} useSetup={select => select(snapshot(true))} finish={finish} />)
  fireEvent.click(screen.getByRole('button', { name: en.reviewSetup }))
  fireEvent.click(screen.getByRole('checkbox', { name: en.development }))
  fireEvent.click(screen.getByRole('button', { name: en.next }))
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(finish).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.reviewSetup }))
  fireEvent.click(screen.getByRole('checkbox', { name: en.office }))
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(finish).toHaveBeenCalledWith({ development: false, detail: 'compact' })
})
it.each([
  ['skip', 'standard', 'compact', false],
  [{ development: false, detail: 'compact' }, 'compact', 'compact', false],
  [{ development: true, detail: 'compact' }, 'compact', 'detailed', true],
  [{ development: true, detail: 'detailed' }, 'detailed', 'detailed', true],
] as const)('writes the shared preferences for %j', async (choice, mode, usage, enabled) => {
  const chat = { getSnapshot: snapshot, mutate: vi.fn(async () => true) }
  const setDeveloper = vi.fn(async () => {})
  await applyUsageChoice(choice, chat, chat, setDeveloper)
  expect(chat.mutate).toHaveBeenCalledWith([
    { op: 'set', path: ['transcriptView'], value: mode },
    { op: 'set', path: ['performanceUsage'], value: usage },
  ])
  expect(setDeveloper).toHaveBeenCalledWith(enabled)
})
it('preserves existing preferences on skip and surfaces rejected writes', async () => {
  const chat = { getSnapshot: () => snapshot(false, { transcriptView: 'detailed', performanceUsage: 'compact' }), mutate: vi.fn(async () => false) }
  const setDeveloper = vi.fn(async () => {})
  await applyUsageChoice('skip', chat, { getSnapshot: () => snapshot(false, { enabled: true }) }, setDeveloper)
  expect(chat.mutate).not.toHaveBeenCalled()
  expect(setDeveloper).not.toHaveBeenCalled()
  await expect(applyUsageChoice({ development: false, detail: 'compact' }, chat, chat, setDeveloper)).rejects.toThrow()
  expect(setDeveloper).not.toHaveBeenCalled()
})
