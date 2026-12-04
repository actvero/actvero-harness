import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountError } from '../src/actvero/policy.ts'
import type { VaultData } from '../src/actvero/state.ts'

const native = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn(async () => true),
  getSelectedStorageBackend: vi.fn(() => 'keychain'),
  encryptStringAsync: vi.fn(async (text: string) => Buffer.from(text, 'utf8')),
  decryptStringAsync: vi.fn(async (bytes: Buffer) => ({ result: bytes.toString('utf8'), shouldReEncrypt: false })),
}))
vi.mock('electron', () => ({ safeStorage: native }))
const { SecureVault } = await import('../src/actvero/vault.ts')

const directories: string[] = []
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'actvero-vault-'))
  directories.push(directory)
  return { path: join(directory, 'actvero-device-account.enc'), vault: new SecureVault(join(directory, 'actvero-device-account.enc')) }
}
beforeEach(() => {
  vi.clearAllMocks()
  native.isAsyncEncryptionAvailable.mockResolvedValue(true)
  native.getSelectedStorageBackend.mockReturnValue('keychain')
  native.encryptStringAsync.mockImplementation(async (text: string) => Buffer.from(text, 'utf8'))
  native.decryptStringAsync.mockImplementation(async (bytes: Buffer) => ({ result: bytes.toString('utf8'), shouldReEncrypt: false }))
})
afterEach(async () => {
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

describe('SecureVault error classification', () => {
  it('maps rejecting isAsyncEncryptionAvailable calls to storage_unavailable', async () => {
    const { vault } = await fixture()
    native.isAsyncEncryptionAvailable.mockRejectedValueOnce(new Error('keychain init failed'))
    await expect(vault.ready()).rejects.toMatchObject({ code: 'storage_unavailable' })
    await expect(vault.ready()).resolves.toBeUndefined()
  })
  it('distinguishes temporarily unavailable decryption from invalid vault ciphertext', async () => {
    const { path, vault } = await fixture()
    const sample: VaultData = { version: 1, baseUrl: 'https://platform.example', cleanup: [] }
    await vault.save(sample)
    expect(await vault.load()).toEqual(sample)
    native.decryptStringAsync.mockRejectedValueOnce(new Error('safeStorage.decryptStringAsync is temporarily unavailable. Please try again.'))
    await expect(vault.load()).rejects.toSatisfy(error => error instanceof AccountError && error.code === 'storage_unavailable')
    native.decryptStringAsync.mockRejectedValueOnce(new Error('cipher mismatch'))
    await expect(vault.load()).rejects.toSatisfy(error => error instanceof AccountError && error.code === 'storage_invalid')
    // Preserve ciphertext untouched on decrypt failure.
    expect(await readFile(path, 'utf8')).toContain('platform.example')
  })
  it('returns undefined when no vault file exists and classifies invalid JSON as storage_invalid', async () => {
    const { path, vault } = await fixture()
    expect(await vault.load()).toBeUndefined()
    await writeFile(path, '{not-json')
    await expect(vault.load()).rejects.toMatchObject({ code: 'storage_invalid' })
  })
})
