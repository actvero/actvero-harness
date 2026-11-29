import { useLayoutEffect, useRef, useState } from 'react'
import {
  Button, FileTypeIcon, IconArchiveCheckOutlineRegular, IconBranchOutlineRegular, IconCheckOutlineRegular,
  IconChevronLeftOutlineRegular, IconCodeOutlineRegular, IconFlatListOutlineRegular, IconListPenOutlineRegular, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { UsageChoice, WorkDetail } from './usage-choice.ts'
import css from './UsageSetup.module.css'

export interface UsageSetupInjected {
  hooks: { setup: ConfigForm<{ usageSetupComplete: boolean }> }
  finish(choice: UsageChoice): Promise<void>
}

type SetupProps = InjectFace<UsageSetupInjected> & PropsLocale<'actvero.account'>
const purposeOptions = [
  { id: 'office', icon: IconListPenOutlineRegular, files: ['word', 'ppt', 'excel', 'pdf', 'image'] },
  { id: 'development', icon: IconCodeOutlineRegular, files: ['typescript', 'javascript', 'sql', 'python', 'cpp'] },
] as const
const detailOptions = [
  { id: 'compact', icon: IconArchiveCheckOutlineRegular },
  { id: 'standard', icon: IconFlatListOutlineRegular },
  { id: 'detailed', icon: IconBranchOutlineRegular },
] as const

/** Open the device's first-run introduction once Host settings have loaded. */
export function UsageSetup({ useSetup, finish, t }: SetupProps) {
  const open = useSetup(form => form.status === 'ready' && form.writable && form.value?.usageSetupComplete === false)
  return open ? <UsageGuide finish={finish} t={t} /> : null
}

/** Revisit the same guide without clearing a completed profile or resetting preferences on cancellation. */
export function UsageSetupSettings({ useSetup, finish, t }: SetupProps) {
  const [open, setOpen] = useState(false)
  const canReview = useSetup(form => form.writable && form.value?.usageSetupComplete === true)
  if (!canReview) return null
  return <div className={css.settingsRow}>
    <span>{t('workPurpose')}</span>
    <Button variant="outline" size="sm" onClick={() => setOpen(true)}>{t('reviewSetup')}</Button>
    {open && <UsageGuide review t={t} finish={async (choice) => {
      if (choice !== 'skip') await finish(choice)
      setOpen(false)
    }} />}
  </div>
}

function UsageGuide({ finish, t, review = false }: Pick<SetupProps, 'finish' | 't'> & { review?: boolean }) {
  const [office, setOffice] = useState(false)
  const [development, setDevelopment] = useState(false)
  const [process, setProcess] = useState(false)
  const [detail, setDetail] = useState<WorkDetail>('standard')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }) }, [process])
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
  const title = t(process ? 'detailTitle' : 'purposeTitle')
  return <Modal open headless backdropBlur={false} className={css.page ?? ''} title={title} onClose={() => { void save('skip') }}>
    <div className={css.content} data-step={process ? 'detail' : 'purpose'}>
      <header className={css.heading}>
        <h1 ref={heading} data-modal-autofocus tabIndex={-1}>{title}</h1>
        <p>{t(process ? 'detailDescription' : 'purposeDescription')}</p>
      </header>
      <div className={css.cards} role={process ? 'radiogroup' : 'group'} aria-label={title}>
        {process ? detailOptions.map(({ id, icon: Icon }) => <label key={id} className={css.card} data-choice={id}>
          <input type="radio" name="actvero-work-detail" aria-label={t(id)} checked={detail === id} disabled={busy} onChange={() => setDetail(id)} />
          <span className={css.art} aria-hidden="true"><Icon size={40} /></span>
          <strong>{t(id)}</strong><small>{t(`${id}Hint`)}</small>
        </label>) : purposeOptions.map(({ id, icon: Icon, files }) => {
          const selected = id === 'office' ? office : development
          return <label key={id} className={css.card} data-choice={id}>
            <input type="checkbox" aria-label={t(id)} checked={selected} disabled={busy}
              onChange={event => (id === 'office' ? setOffice : setDevelopment)(event.target.checked)} />
            <span className={css.check} aria-hidden="true">{selected && <IconCheckOutlineRegular size={18} />}</span>
            <span className={css.art} aria-hidden="true">{selected
              ? files.map(kind => <FileTypeIcon key={kind} kind={kind} size={28} />)
              : <Icon size={40} />}</span>
            <strong>{t(id)}</strong><small>{t(`${id}Hint`)}</small>
          </label>
        })}
      </div>
      <div className={css.actions}>
        {(office || development) && <Button variant="primary" disabled={busy} onClick={next}>
          {t(!process && development ? 'next' : review ? 'save' : 'enter')}
        </Button>}
        {failed && <p role="alert">{t('setupFailed')}</p>}
      </div>
    </div>
    <footer className={css.navigation}>
      {process && <Button disabled={busy} icon={<IconChevronLeftOutlineRegular />} onClick={() => { setProcess(false); setFailed(false) }}>{t('back')}</Button>}
      <Button disabled={busy} onClick={() => { void save('skip') }}>{t(review ? 'cancel' : 'skipSetup')}</Button>
    </footer>
  </Modal>
}
