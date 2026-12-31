import { useEffect, useRef, useState } from 'react'
import type { AiProfile, AiProviderKind, AiTestResult, ChatGptStatus } from '@shared/ai-types'
import { AI_PRESETS, keyPage, presetLabel } from '@renderer/lib/ai-presets'
import { SuggestInput } from '@renderer/components/common/SuggestInput'
import { useT } from '@renderer/lib/i18n'
import { ipcErrorText } from '@renderer/lib/ipc-error'
import { Icon } from '@renderer/components/common/Icon'
import { useFrameDim } from '@renderer/lib/frame-dim'

/** Where ChatGPT users review this app's usage and limits. */
const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage'
const PRIVACY_URL = 'https://leditor.app/privacy.html'

interface AiProfileEditorProps {
  profile: AiProfile
  /** The profile is not in settings yet (a cancelled editor leaves nothing). */
  isNew?: boolean
  /** Save the profile; key=null — keep the key, '' — clear it, otherwise — the new key. */
  onSave: (profile: AiProfile, key: string | null) => void
  onCancel: () => void
}

interface ModelOption {
  id: string
  label?: string
}

export function AiProfileEditor({ profile, isNew = false, onSave, onCancel }: AiProfileEditorProps): JSX.Element {
  // The OS-drawn window frame cannot be covered by the backdrop: darken it too.
  useFrameDim(true, 0.45)
  const t = useT()
  const [name, setName] = useState(profile.name)
  const [kind, setKind] = useState<AiProviderKind>(profile.kind)
  const [baseUrl, setBaseUrl] = useState(profile.baseUrl)
  const [model, setModel] = useState(profile.model)
  const [apiKey, setApiKey] = useState('')
  const [hasStoredKey, setHasStoredKey] = useState(false)

  const [models, setModels] = useState<ModelOption[]>([])
  const [busy, setBusy] = useState<'test' | 'models' | null>(null)
  const [test, setTest] = useState<AiTestResult | null>(null)

  // ChatGPT plan: sign-in state of this profile (no secrets reach here).
  const [account, setAccount] = useState<ChatGptStatus | null>(null)
  const [signing, setSigning] = useState(false)
  const [accountMsg, setAccountMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [signedOut, setSignedOut] = useState(false)
  const [welcome, setWelcome] = useState(false)
  const signedInHere = useRef(false)

  const isChatgpt = kind === 'chatgpt-plan'

  useEffect(() => {
    window.api.ai.keyStatus(profile.id).then(setHasStoredKey).catch(() => undefined)
    // A local read only: opening the editor sends nothing to OpenAI.
    window.api.ai.chatgpt.status(profile.id).then(setAccount).catch(() => undefined)
  }, [profile.id])

  // Closing the editor while the browser is open stops waiting for it.
  useEffect(() => () => void window.api.ai.chatgpt.cancelSignIn().catch(() => undefined), [])

  const applyPreset = (presetId: string): void => {
    const preset = AI_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    setKind(preset.kind)
    setBaseUrl(preset.baseUrl)
    if (preset.model || preset.kind === 'chatgpt-plan') setModel(preset.model)
    setModels([])
    setTest(null)
  }

  const draft = (): Parameters<typeof window.api.ai.test>[0] => ({
    kind,
    baseUrl: isChatgpt ? '' : baseUrl,
    model,
    apiKey: isChatgpt ? undefined : apiKey || undefined,
    profileId: profile.id
  })

  const handleTest = async (): Promise<void> => {
    setBusy('test')
    setTest(null)
    try {
      setTest(await window.api.ai.test(draft()))
    } catch (err) {
      setTest({ ok: false, error: ipcErrorText(err) })
    } finally {
      setBusy(null)
    }
  }

  const handleLoadModels = async (): Promise<void> => {
    setBusy('models')
    try {
      const list = await window.api.ai.listModels(draft())
      setModels(list)
      // The server's order is kept; nothing is picked silently in place of
      // the user's model, only an empty field gets the first one offered.
      if (isChatgpt && !model && list[0]) setModel(list[0].id)
    } catch (err) {
      setTest({ ok: false, error: ipcErrorText(err) })
    } finally {
      setBusy(null)
    }
  }

  const handleSignIn = async (): Promise<void> => {
    setSigning(true)
    setAccountMsg(null)
    setSignedOut(false)
    try {
      const result = await window.api.ai.chatgpt.signIn(profile.id)
      signedInHere.current = true
      setAccount(result)
      if (result.firstPlanUse) setWelcome(true)
    } catch (err) {
      setAccountMsg({ ok: false, text: ipcErrorText(err) })
      window.api.ai.chatgpt.status(profile.id).then(setAccount).catch(() => undefined)
    } finally {
      setSigning(false)
    }
  }

  const handleSignOut = async (): Promise<void> => {
    setAccountMsg(null)
    try {
      const { revoked } = await window.api.ai.chatgpt.signOut(profile.id)
      setAccountMsg({ ok: revoked, text: revoked ? t('ai.chatgptSignedOut') : t('ai.chatgptRevokeUnconfirmed') })
      setSignedOut(true)
    } catch (err) {
      setAccountMsg({ ok: false, text: ipcErrorText(err) })
    }
    setModels([])
    setTest(null)
    window.api.ai.chatgpt.status(profile.id).then(setAccount).catch(() => undefined)
  }

  const handleCancel = (): void => {
    // A profile that was never saved must not leave a live session behind.
    if (isNew && signedInHere.current) void window.api.ai.chatgpt.signOut(profile.id).catch(() => undefined)
    onCancel()
  }

  const handleSave = (): void => {
    const updated: AiProfile = {
      id: profile.id,
      name: name.trim() || t('ai.profileFallbackName'),
      kind,
      baseUrl: isChatgpt ? '' : baseUrl,
      model
    }
    onSave(updated, !isChatgpt && apiKey ? apiKey : null)
  }

  const ready = !!account?.signedIn && account.planEnabled
  const accountLine = (): string => {
    if (!account?.signedIn) return account?.needsSignIn ? t('ai.chatgptNeedsSignIn') : t('ai.chatgptNotSignedIn')
    if (!account.planEnabled) return t('ai.chatgptPlanDisabled')
    // The line under it says the plan is in use; the address alone reads best.
    return account.email ?? t('ai.chatgptSignedInNoEmail')
  }
  const getKey = keyPage(kind, baseUrl)
  const modelOptions: ModelOption[] =
    model && !models.some((m) => m.id === model) ? [{ id: model }, ...models] : models

  return (
    <div className="ai-editor__backdrop" onMouseDown={handleCancel}>
      <div
        className="ai-editor"
        role="dialog"
        aria-modal="true"
        aria-label={t('ai.profileTitle')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="ai-editor__header">
          <h3>{t('ai.profileTitle')}</h3>
          <button type="button" className="settings__close" onClick={handleCancel} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </header>

        <div className="ai-editor__body">
          <label className="ai-editor__field">
            <span>{t('ai.name')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('ai.namePlaceholder')} />
          </label>

          <label className="ai-editor__field">
            <span>{t('ai.preset')}</span>
            <select defaultValue="" onChange={(e) => applyPreset(e.target.value)}>
              <option value="" disabled>
                {t('ai.choosePreset')}
              </option>
              {AI_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {presetLabel(p, t)}
                </option>
              ))}
            </select>
          </label>

          <label className="ai-editor__field">
            <span>{t('ai.type')}</span>
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as AiProviderKind)
                setModels([])
                setTest(null)
              }}
            >
              <option value="anthropic">{t('ai.kindAnthropic')}</option>
              <option value="openai">{t('ai.kindOpenai')}</option>
              <option value="chatgpt-plan">{t('ai.kindChatgpt')}</option>
            </select>
          </label>

          {kind === 'openai' && (
            <label className="ai-editor__field">
              <span>Base URL</span>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://localhost:1234/v1"
              />
            </label>
          )}

          {isChatgpt && (
            <div className="ai-editor__account">
              <span className="ai-editor__label">{t('ai.chatgptAccount')}</span>
              {account && !account.storageAvailable ? (
                <p className="ai-editor__result is-err">{t('ai.chatgptStorageUnavailable')}</p>
              ) : (
                <>
                  <div className="ai-editor__account-row">
                    <div className="ai-editor__who">
                      <span className="ai-editor__status" title={account?.email}>
                        {accountLine()}
                      </span>
                      {signing ? (
                        <span className="ai-editor__sub">{t('ai.chatgptWaiting')}</span>
                      ) : (
                        ready && <span className="ai-editor__sub">{t('chat.usingPlan')}</span>
                      )}
                    </div>
                    {signing ? (
                      <button
                        type="button"
                        className="settings__minor-btn"
                        onClick={() => void window.api.ai.chatgpt.cancelSignIn()}
                      >
                        {t('ai.chatgptCancel')}
                      </button>
                    ) : (
                      <>
                        {!ready && (
                          <button type="button" className="settings__minor-btn" onClick={handleSignIn}>
                            {t('ai.chatgptContinue')}
                          </button>
                        )}
                        {account?.signedIn && (
                          <button
                            type="button"
                            className="settings__minor-btn"
                            onClick={handleSignOut}
                            title={t('ai.chatgptSignOutNote')}
                          >
                            {t('ai.chatgptSignOut')}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  {accountMsg && (
                    <p className={`ai-editor__result ${accountMsg.ok ? 'is-ok' : 'is-err'}`}>{accountMsg.text}</p>
                  )}
                  {welcome && (
                    <div className="ai-editor__notice" role="status">
                      <strong>{t('ai.chatgptWelcomeTitle')}</strong>
                      <span>{t('ai.chatgptWelcomeBody')}</span>
                      <button type="button" className="settings__minor-btn" onClick={() => setWelcome(false)}>
                        {t('ai.chatgptGotIt')}
                      </button>
                    </div>
                  )}
                  <p className="ai-editor__hint">
                    {t('ai.chatgptUsageNote')}{' '}
                    <a href={CHATGPT_USAGE_URL} target="_blank" rel="noreferrer">
                      {t('ai.chatgptManageUsage')}
                    </a>
                  </p>
                  <p className="ai-editor__hint">
                    {t('ai.chatgptPrivacy')}{' '}
                    <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
                      {t('ai.privacyPage')}
                    </a>
                  </p>
                  {signedOut && !account?.signedIn && <p className="ai-editor__hint">{t('ai.chatgptSignOutNote')}</p>}
                </>
              )}
            </div>
          )}

          <label className="ai-editor__field">
            <span>{t('ai.model')}</span>
            {isChatgpt ? (
              <select value={model} onChange={(e) => setModel(e.target.value)} disabled={modelOptions.length === 0}>
                {!model && (
                  <option value="" disabled>
                    {t('ai.chooseModel')}
                  </option>
                )}
                {modelOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label ?? m.id}
                  </option>
                ))}
              </select>
            ) : (
              <SuggestInput
                value={model}
                onChange={setModel}
                options={models.map((m) => m.id)}
                placeholder={kind === 'anthropic' ? 'claude-opus-5-5' : t('ai.modelPlaceholder')}
                label={t('ai.model')}
              />
            )}
          </label>

          {!isChatgpt && (
            <label className="ai-editor__field">
              <span>
                {t('ai.apiKey')} {hasStoredKey && <em className="ai-editor__saved">{t('ai.keySaved')}</em>}
              </span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={hasStoredKey ? t('ai.keyPlaceholderStored') : t('ai.keyPlaceholder')}
                autoComplete="off"
              />
            </label>
          )}
          {!isChatgpt && getKey && (
            <p className="ai-editor__hint">
              <a href={getKey} target="_blank" rel="noreferrer">
                {t('ai.whereKey')}
              </a>
            </p>
          )}

          <div className="ai-editor__actions">
            <button
              type="button"
              className="settings__minor-btn"
              onClick={handleTest}
              disabled={busy !== null || (isChatgpt && (!ready || !model))}
              title={isChatgpt && !ready ? t('ai.chatgptSignInFirst') : undefined}
            >
              {busy === 'test' ? t('ai.testing') : t('ai.test')}
            </button>
            <button
              type="button"
              className="settings__minor-btn"
              onClick={handleLoadModels}
              disabled={busy !== null || (isChatgpt && !ready)}
              title={isChatgpt && !ready ? t('ai.chatgptSignInFirst') : undefined}
            >
              {busy === 'models' ? t('ai.loading') : t('ai.loadModels')}
            </button>
          </div>

          {test && (
            <p className={`ai-editor__result ${test.ok ? 'is-ok' : 'is-err'}`}>
              {test.ok ? t('ai.testOk', { reply: test.reply ?? '' }) : `✕ ${test.error}`}
            </p>
          )}
        </div>

        <footer className="ai-editor__footer">
          <button type="button" className="settings__minor-btn" onClick={handleCancel}>
            {t('common.cancel')}
          </button>
          <button type="button" className="settings__done" onClick={handleSave} disabled={signing}>
            {t('common.save')}
          </button>
        </footer>
      </div>
    </div>
  )
}
