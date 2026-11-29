import { useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { UsageChoice, WorkDetail } from './usage-choice.ts'
import css from './UsageSetup.module.css'

export interface UsageSetupInjected {
  hooks: { setup: ConfigForm<{ usageSetupComplete: boolean }> }
  finish(choice: UsageChoice): Promise<void>
}

/** First-run choices shown in the branded workspace after native entry. */
export function UsageSetup({ useSetup, finish, t }: InjectFace<UsageSetupInjected> & PropsLocale<'actvero.account'>) {
  const open = useSetup(form => form.status === 'ready' && form.writable && form.value?.usageSetupComplete === false)
  const [office, setOffice] = useState(false)
  const [development, setDevelopment] = useState(false)
  const [process, setProcess] = useState(false)
  const [detail, setDetail] = useState<WorkDetail>('standard')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const save = async (choice: UsageChoice) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setFailed(false)
    try { await finish(choice) }
    catch { setFailed(true) }
    finally { pending.current = false; setBusy(false) }
  }
  const next = () => {
    if (!process && development) { setFailed(false); setProcess(true); return }
    void save({ development, detail: development ? detail : 'compact' })
  }
  return <Modal open={open} className={css.dialog ?? ''} title={t(process ? 'detailTitle' : 'purposeTitle')}
    description={t(process ? 'detailDescription' : 'purposeDescription')}
    closeLabel={t('close')} onClose={() => { void save('skip') }}
    footer={<>
      {process && <Button disabled={busy} onClick={() => { setProcess(false); setFailed(false) }}>{t('back')}</Button>}
      <Button disabled={busy} onClick={() => { void save('skip') }}>{t('skipSetup')}</Button>
      <Button variant="primary" disabled={busy || (!office && !development)} onClick={next}>
        {t(!process && development ? 'next' : 'enter')}
      </Button>
    </>}>
    <div key={process ? 'detail' : 'purpose'} className={css.choices}>
      {process ? (['compact', 'standard', 'detailed'] as const).map(value =>
        <label key={value} className={css.choice}>
          <input type="radio" name="actvero-work-detail" checked={detail === value} disabled={busy} onChange={() => setDetail(value)} />
          <span><strong>{t(value)}</strong><small>{t(`${value}Hint`)}</small></span>
        </label>) : (['office', 'development'] as const).map(value =>
        <label key={value} className={css.choice}>
          <input type="checkbox" data-modal-autofocus={value === 'office' || undefined} checked={value === 'office' ? office : development} disabled={busy}
            onChange={event => (value === 'office' ? setOffice : setDevelopment)(event.target.checked)} />
          <span><strong>{t(value)}</strong><small>{t(`${value}Hint`)}</small></span>
        </label>)}
    </div>
    {failed && <p role="alert">{t('setupFailed')}</p>}
  </Modal>
}
