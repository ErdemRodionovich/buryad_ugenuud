import { StrictMode, useEffect, useState, useContext, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { PollContext, PollProvider } from './PollContext'
import { Polls } from './Polls'
import { IPCContext, IPCProvider } from './IPCContext'
import { ActiveLanguageContext, ActiveLanguageProvider } from './ActiveLanguageContext'
import { MediaFields } from './Media'
import { Profile } from './Profile'
import { Pairing } from './Pairing'
import { LanguageRoles } from './LanguageRoles'
import { UserPage } from './UserPage'
import { Notifications, notificationMessage } from './Notifications'
import { TranslateWord } from './TranslateWord'
import {
  TranslationAPI_Context,
  TranslationAPI_Provider
} from './Translation/TranslationAPI_Context'
import { TranslationAPI_Details } from './Translation/TranslationAPI_Details'
import { SaveTranslation } from './SaveTranslation'
import {
  TranslationCreationContext,
  TranslationCreationProvider
} from './TranslationCreationContext'
import { SearchTranslationContext, SearchTranslationProvider } from './SearchTranslationContext'
import { ISO_languages } from './ISO_languages'
import { I18nProvider, useI18n } from './I18nContext'

const decoder = new TextDecoder('utf-8')

function App() {
  const { locale, setLocale, t, plural, languageName: getLanguageName } = useI18n()
  const [version] = useState(() => window.bridge.pkg().version)
  const [status, setStatus] = useState(`v${version}`)
  const [peerCount, setPeerCount] = useState(0)
  const [languages, setLanguages] = useState([])
  const [languageRoles, setLanguageRoles] = useState([])
  const [rolesLanguageId, setRolesLanguageId] = useState(null)
  const [languageMembers, setLanguageMembers] = useState([])
  const [membersLanguageId, setMembersLanguageId] = useState(null)
  const [accountKey, setAccountKey] = useState(null)
  const [profile, setProfile] = useState({ nickname: '', avatar: null })
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [page, setPage] = useState('languages')
  const [menuOpen, setMenuOpen] = useState(false)
  const [selectedUser, setSelectedUser] = useState(null)
  const [pairingStatus, setPairingStatus] = useState(null)
  const [pairingRequestCode, setPairingRequestCode] = useState('')
  const [pairingApprovalCode, setPairingApprovalCode] = useState('')
  const [pairingConnectionStatuses, setPairingConnectionStatuses] = useState({})
  const [notifications, setNotifications] = useState([])
  const [languageName, setLanguageName] = useState('')
  const [languageDescription, setLanguageDescription] = useState('')
  const [joinKey, setJoinKey] = useState('')
  const [question, setQuestion] = useState({ text: '', media: [] })
  const [options, setOptions] = useState([
    { text: '', media: [] },
    { text: '', media: [] }
  ])
  const [pollKind, setPollKind] = useState('standard')
  const [translationPoll, setTranslationPoll] = useState({ language: '', words: [''] })
  const createPollPanel = useRef(null)

  const [updateReady, setUpdateReady] = useState(false)
  const [updating, setUpdating] = useState(false)

  const { workerSpecifier, send, request, notice, setNotice } = useContext(IPCContext)
  const { activeLanguageId, setActiveLanguageId, setIsOwnerOfLanguage } =
    useContext(ActiveLanguageContext)
  const { setPolls, setCommentsByPoll, setSelectedPollId, resetRefresher, clearRefresherTimeout } =
    useContext(PollContext)
  const activeLanguageIdRef = useRef(activeLanguageId)
  activeLanguageIdRef.current = activeLanguageId
  const translateRef = useRef(t)
  translateRef.current = t

  const activeLanguage = findActiveLanguage()
  const currentRoles =
    rolesLanguageId === activeLanguageId
      ? languageRoles.find((user) => user.userKey === accountKey)?.roles || []
      : []
  const canManageLanguage = Boolean(
    activeLanguage?.isOwner || currentRoles.includes('administrator')
  )
  const canCreateWords = canManageLanguage || currentRoles.includes('word-creator')
  const canCreatePolls = canManageLanguage || !currentRoles.includes('banned-create-vote')

  const { setYKey, setYFolderID, setGKey, setGProjectID } = useContext(TranslationAPI_Context)
  const { setFoundTranslations } = useContext(SearchTranslationContext)
  const {
    setTranslationID,
    setSourcePollId,
    setLanguageOfWordForTranslation,
    setWordsForTranslation,
    setTranslations
  } = useContext(TranslationCreationContext)

  const interfaceLanguagePicker = (className, showLabel = false) => (
    <label className={className}>
      <span className={showLabel ? undefined : 'visually-hidden'}>{t('Interface language')}</span>
      <select
        aria-label={t('Interface language')}
        value={locale}
        onChange={(event) => setLocale(event.target.value)}
      >
        <option value='en'>English</option>
        <option value='bua'>Буряад</option>
        <option value='ru'>Русский</option>
      </select>
    </label>
  )

  useEffect(() => {
    window.bridge.startWorker(workerSpecifier)
    const offStdout = window.bridge.onWorkerStdout(workerSpecifier, (data) =>
      console.log('worker stdout', '[', workerSpecifier, ']:', decoder.decode(data))
    )
    const offStderr = window.bridge.onWorkerStderr(workerSpecifier, (data) =>
      console.error('worker stderr', '[', workerSpecifier, ']:', decoder.decode(data))
    )
    const offIpc = window.bridge.onWorkerIPC(workerSpecifier, (data) => {
      const message = decoder.decode(data)
      let parsed
      try {
        parsed = JSON.parse(message)
      } catch {
        if (message === 'updating') setStatus('UPDATING...')
        if (message === 'updated') setUpdateReady(true)
      }
      if (parsed?.type === 'languages') {
        setLanguages(parsed.data)
        if (parsed.active && activeLanguageIdRef.current !== parsed.active) {
          selectLanguage(parsed.active)
        }
        const lang = parsed.data.find((language) => language.id === parsed.active)
        setIsOwnerOfLanguage(lang ? lang.isOwner : false)
      }
      if (parsed?.type === 'language-roles') {
        setLanguageRoles(parsed.roles)
        setRolesLanguageId(parsed.languageId)
        setAccountKey(parsed.accountKey)
        const current = parsed.roles.find((user) => user.userKey === parsed.accountKey)
        const admin = Boolean(current?.roles.includes('administrator'))
        setLanguages((items) =>
          items.map((language) =>
            language.id === parsed.languageId ? { ...language, isOwner: admin } : language
          )
        )
      }
      if (parsed?.type === 'language-members') {
        setLanguageMembers(parsed.members)
        setMembersLanguageId(parsed.languageId)
      }
      if (parsed?.type === 'polls') setPolls(Object.values(parsed.data))
      if (parsed?.type === 'poll-comments') {
        setCommentsByPoll((current) => ({
          ...current,
          [`${parsed.languageId}/${parsed.pollId}`]: parsed.data
        }))
      }
      if (parsed?.type === 'notifications') setNotifications(parsed.data)
      if (parsed?.type === 'native-notification') {
        const body = notificationMessage(parsed.data, translateRef.current)
        if (body) {
          window.bridge
            .showNativeNotification({ title: translateRef.current('Notifications'), body })
            .catch((error) => console.error('Failed to show native notification:', error))
        }
      }
      if (parsed?.type === 'error') setNotice(parsed.data)
      if (parsed?.type === 'peers') setPeerCount(parsed.data)
      if (parsed?.type === 'profile') {
        setProfile(parsed.data)
        setProfileLoaded(true)
        if (parsed.data.nickname) {
          setPage((current) =>
            current === 'pairing' || current === 'welcome' ? 'languages' : current
          )
        }
      }
      if (parsed?.type === 'pairing-status') setPairingStatus(parsed.data)
      if (parsed?.type === 'device-data-reset') {
        window.bridge.restartApp().catch((error) => setNotice(error.message))
      }
      if (parsed?.type === 'pairing-request') setPairingRequestCode(parsed.data)
      if (parsed?.type === 'pairing-approval') setPairingApprovalCode(parsed.data)
      if (parsed?.type === 'pairing-connection-status') {
        setPairingConnectionStatuses((current) => ({
          ...current,
          [parsed.data.requestId]: parsed.data.status
        }))
      }
      if (parsed?.type === 'translation-api-details') {
        setYKey(parsed.data.yKey)
        setYFolderID(parsed.data.yFolderID)
        setGKey(parsed.data.gKey)
        setGProjectID(parsed.data.gProjectID)
      }
      if (parsed?.type === 'found-translations') {
        setFoundTranslations(parsed.data)
      }
      if (parsed?.type === 'translation-for-edit') {
        setTranslationID(parsed.data.translationID)
        setSourcePollId(parsed.data.sourcePollId || '')
        setTranslations(parsed.data.translations)
        setLanguageOfWordForTranslation(parsed.data.languageOfWordForTranslation)
        setWordsForTranslation(parsed.data.wordsForTranslation)
      }
    })
    const offExit = window.bridge.onWorkerExit(workerSpecifier, (code) => {
      console.log('Worker exited with code', code)
      offStdout()
      offStderr()
      offIpc()
      offExit()
    })
    return () => {
      clearRefresherTimeout()
      offStdout()
      offStderr()
      offIpc()
      offExit()
    }
  }, [])

  useEffect(() => {
    send({ type: 'profile', data: { cmd: 'get' } })
    send({ type: 'pairing', data: { cmd: 'status' } })
    send({ type: 'language', data: { cmd: 'list' } })
    send({ type: 'notifications', data: { cmd: 'get' } })
  }, [])

  useEffect(() => {
    if (activeLanguageId && canManageLanguage) {
      setLanguageMembers([])
      setMembersLanguageId(activeLanguageId)
      send({ type: 'language', data: { cmd: 'get-members', languageId: activeLanguageId } })
    } else {
      setLanguageMembers([])
      setMembersLanguageId(null)
    }
  }, [activeLanguageId, canManageLanguage])

  async function applyUpdate() {
    setUpdating(true)
    setStatus('Updating...')
    try {
      await window.bridge.applyUpdate()
      await window.bridge.appAfterUpdate()
    } catch (error) {
      setStatus(t('Update failed: {message}', { message: error.message }))
      setUpdateReady(false)
      setUpdating(false)
    }
  }

  function createPoll(event) {
    event.preventDefault()
    request({
      type: 'poll',
      data: {
        cmd: 'create',
        languageId: activeLanguageId,
        poll: {
          question: question.text,
          questionMedia: question.media,
          options,
          kind: pollKind,
          ...(pollKind === 'translation'
            ? {
                translationDetails: {
                  languageOfWordForTranslation: translationPoll.language,
                  wordsForTranslation: translationPoll.words
                }
              }
            : {})
        }
      }
    })
    resetRefresher()
    setQuestion({ text: '', media: [] })
    setOptions([
      { text: '', media: [] },
      { text: '', media: [] }
    ])
    setPollKind('standard')
    setTranslationPoll({ language: '', words: [''] })
  }

  function suggestTranslation({ word, sourceLanguage, translations: suggestions }) {
    const cleanWord = word.trim()
    if (!cleanWord) return
    const translationOptions = [...new Set(suggestions.map((item) => item.trim()).filter(Boolean))]
      .slice(0, 10)
      .map((text) => ({ text, media: [] }))
    while (translationOptions.length < 2) {
      translationOptions.push({ text: '', media: [] })
    }
    setPollKind('translation')
    setQuestion({
      text: t('Suggest a translation for: {word}', { word: cleanWord }),
      media: []
    })
    setOptions(translationOptions)
    setTranslationPoll({ language: sourceLanguage, words: [cleanWord] })
    requestAnimationFrame(() => createPollPanel.current?.scrollIntoView({ behavior: 'smooth' }))
  }

  function makeTranslation(poll, option) {
    setTranslationID('')
    setSourcePollId(poll.id)
    setLanguageOfWordForTranslation(poll.translationDetails.languageOfWordForTranslation)
    setWordsForTranslation([...poll.translationDetails.wordsForTranslation])
    setTranslations([
      {
        translation: typeof option === 'string' ? option : option?.text || '',
        description: '',
        media: []
      }
    ])
    setPage('add-translation')
  }

  function createLanguage(event) {
    event.preventDefault()
    request({
      type: 'language',
      data: { cmd: 'create', name: languageName, description: languageDescription }
    })
    setLanguageName('')
    setLanguageDescription('')
  }

  function joinLanguage(event) {
    event.preventDefault()
    request({ type: 'language', data: { cmd: 'join', key: joinKey } })
    setJoinKey('')
  }

  function selectLanguage(id) {
    activeLanguageIdRef.current = id
    setActiveLanguageId(id)
    setPage('language')
    const lang = findActiveLanguage(id)
    setIsOwnerOfLanguage(lang ? lang.isOwner : false)
    setPolls([])
    setCommentsByPoll({})
    setSelectedPollId(null)
    send({ type: 'language', data: { cmd: 'select', id } })
  }

  function findActiveLanguage(id = activeLanguageId) {
    return languages.find((language) => language.id === id)
  }

  function navigateToPage(nextPage) {
    if (nextPage === 'add-translation') setSourcePollId('')
    setPage((currentPage) => (currentPage === nextPage && activeLanguage ? 'language' : nextPage))
  }

  function openNotification(notification) {
    request({
      type: 'notifications',
      data: { cmd: 'mark-read', notificationId: notification.id }
    })
    if (notification.languageId) {
      selectLanguage(notification.languageId)
      if (notification.pollId) setSelectedPollId(notification.pollId)
      return
    }
    setPage('notifications')
  }

  const unreadNotificationCount = notifications.filter((notification) => !notification.read).length

  return (
    <main className='container'>
      <header className='topbar'>
        {profileLoaded && profile.nickname ? (
          <button
            className='menu-toggle'
            type='button'
            aria-label={t(menuOpen ? 'Close menu' : 'Open menu')}
            aria-expanded={menuOpen}
            aria-controls='main-navigation'
            onClick={() => setMenuOpen((open) => !open)}
          >
            ☰ {t('Menu')}
          </button>
        ) : (
          interfaceLanguagePicker('locale-picker')
        )}
        <div>
          <p className='eyebrow'>Buryad Ugenuud</p>
          <h1>
            {updateReady
              ? t('Update ready!')
              : selectedUser?.nickname ||
                (page === 'language' ? activeLanguage?.name : null) ||
                t('Language library')}
          </h1>
        </div>
        <span
          className='status'
          role='status'
          aria-label={`${peerCount} ${plural('peer', peerCount)} ${t('connected')} · ${
            status === 'UPDATING...' || status === 'Updating...' ? t('Updating...') : status
          }`}
        >
          <svg className='peer-count-icon' viewBox='0 0 20 20' aria-hidden='true' focusable='false'>
            <path
              d='M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM2 16v-1a5 5 0 0 1 10 0v1M13 4.2a3 3 0 0 1 0 5.7m1.5 1.6a4.5 4.5 0 0 1 3.5 4.4v.1'
              fill='none'
              stroke='currentColor'
              strokeLinecap='round'
              strokeLinejoin='round'
              strokeWidth='1.6'
            />
          </svg>
          <span>{peerCount}</span>
          <span className='status-divider' aria-hidden='true'>
            ·
          </span>
          <span className='status-version' aria-hidden='true'>
            {status === 'UPDATING...'
              ? t('Updating...')
              : status === 'Updating...'
                ? t('Updating...')
                : status}
          </span>
        </span>
        {profileLoaded && profile.nickname && (
          <button
            className='notification-toggle'
            type='button'
            aria-label={t('Notifications with unread count: {count}', {
              count: unreadNotificationCount
            })}
            onClick={() => setPage('notifications')}
          >
            <svg
              className='notification-icon'
              viewBox='0 0 24 24'
              aria-hidden='true'
              focusable='false'
            >
              <path
                d='M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4'
                fill='none'
                stroke='currentColor'
                strokeLinecap='round'
                strokeLinejoin='round'
                strokeWidth='1.8'
              />
            </svg>
            {unreadNotificationCount > 0 && (
              <span className='notification-count'>{unreadNotificationCount}</span>
            )}
          </button>
        )}
      </header>
      {menuOpen && (
        <>
          <button
            className='menu-backdrop'
            type='button'
            aria-label={t('Close menu')}
            onClick={() => setMenuOpen(false)}
          />
          <aside className='menu-drawer' id='main-navigation' aria-label={t('Main menu')}>
            <div className='menu-drawer-heading'>
              <h2>{t('Menu')}</h2>
              <button
                className='quiet'
                type='button'
                aria-label={t('Close menu')}
                onClick={() => setMenuOpen(false)}
              >
                ×
              </button>
            </div>
            <nav className='app-menu'>
              <button
                className={page === 'notifications' ? 'active' : ''}
                type='button'
                onClick={() => {
                  setPage('notifications')
                  setMenuOpen(false)
                }}
              >
                {t('Notifications')}
                {unreadNotificationCount > 0 ? ` (${unreadNotificationCount})` : ''}
              </button>
              <button
                className={page === 'profile' ? 'active' : ''}
                type='button'
                onClick={() => {
                  navigateToPage('profile')
                  setMenuOpen(false)
                }}
              >
                {t('Profile')}
              </button>
              <button
                className={page === 'pairing' ? 'active' : ''}
                type='button'
                onClick={() => {
                  navigateToPage('pairing')
                  setMenuOpen(false)
                }}
              >
                {t('Pairing')}
              </button>
              <button
                className={page === 'languages' ? 'active' : ''}
                type='button'
                onClick={() => {
                  navigateToPage('languages')
                  setMenuOpen(false)
                }}
              >
                {t('Languages')}
              </button>
              {activeLanguage && canManageLanguage && (
                <>
                  <button
                    className={page === 'language-api' ? 'active' : ''}
                    type='button'
                    onClick={() => {
                      navigateToPage('language-api')
                      setMenuOpen(false)
                    }}
                  >
                    {t('Translation API details')}
                  </button>
                  <button
                    className={page === 'language-members' ? 'active' : ''}
                    type='button'
                    onClick={() => {
                      navigateToPage('language-members')
                      setMenuOpen(false)
                    }}
                  >
                    {t('Language members')}
                  </button>
                </>
              )}
              {activeLanguage && canCreateWords && (
                <button
                  className={page === 'add-translation' ? 'active' : ''}
                  type='button'
                  onClick={() => {
                    navigateToPage('add-translation')
                    setMenuOpen(false)
                  }}
                >
                  {t('Add new translation')}
                </button>
              )}
            </nav>
            {interfaceLanguagePicker('menu-locale-picker', true)}
          </aside>
        </>
      )}
      {notice && (
        <p className='notice' role='alert'>
          {notice}
        </p>
      )}
      {updateReady && (
        <button onClick={applyUpdate} disabled={updating}>
          {updating ? t('Updating...') : t('Apply update')}
        </button>
      )}
      {!profileLoaded ? (
        <p className='empty'>{t('Loading your profile…')}</p>
      ) : !profile.nickname ? (
        <section className='welcome-panel'>
          <p className='eyebrow'>{t('Welcome')}</p>
          <h2>{t('Set up your profile or pair this device')}</h2>
          <p>
            {t(
              'Create a profile for this device, or connect it to a profile you already use on another device.'
            )}
          </p>
          <div className='welcome-actions'>
            <button className='primary' type='button' onClick={() => setPage('profile')}>
              {t('Set up profile')}
            </button>
            <button className='quiet' type='button' onClick={() => setPage('pairing')}>
              {t('Pair this device')}
            </button>
          </div>
          {page === 'profile' && (
            <Profile
              profile={profile}
              onSave={(data) => {
                setPage('languages')
                request({ type: 'profile', data: { cmd: 'save', ...data } })
              }}
              onError={(error) => setNotice(error.message)}
            />
          )}
          {page === 'pairing' && pairingStatus && (
            <Pairing
              status={pairingStatus}
              requestCode={pairingRequestCode}
              requestOnStart={true}
              approvalCode={pairingApprovalCode}
              connectionStatuses={pairingConnectionStatuses}
              onCreateRequest={() => request({ type: 'pairing', data: { cmd: 'create-request' } })}
              onApprove={(code) => request({ type: 'pairing', data: { cmd: 'approve', code } })}
              onComplete={(code) => request({ type: 'pairing', data: { cmd: 'complete', code } })}
              onRevoke={(deviceKey) =>
                request({ type: 'pairing', data: { cmd: 'revoke', deviceKey } })
              }
              onError={(error) => setNotice(error.message)}
            />
          )}
        </section>
      ) : (
        <>
          {activeLanguage && page !== 'language' && !selectedUser && (
            <button className='quiet route-back' type='button' onClick={() => setPage('language')}>
              ← {t('Back to language')}
            </button>
          )}
          <div className={selectedUser ? 'route-content hidden' : 'route-content'}>
            {page === 'notifications' && (
              <Notifications
                items={notifications}
                onMarkAllRead={() =>
                  request({ type: 'notifications', data: { cmd: 'mark-all-read' } })
                }
                onOpen={openNotification}
              />
            )}
            {page === 'profile' && (
              <Profile
                profile={profile}
                onSave={(data) => request({ type: 'profile', data: { cmd: 'save', ...data } })}
                onError={(error) => setNotice(error.message)}
              />
            )}
            {page === 'pairing' && pairingStatus && (
              <Pairing
                status={pairingStatus}
                requestCode={pairingRequestCode}
                requestOnStart={false}
                approvalCode={pairingApprovalCode}
                connectionStatuses={pairingConnectionStatuses}
                onCreateRequest={() =>
                  request({ type: 'pairing', data: { cmd: 'create-request' } })
                }
                onApprove={(code) => request({ type: 'pairing', data: { cmd: 'approve', code } })}
                onComplete={(code) => request({ type: 'pairing', data: { cmd: 'complete', code } })}
                onRevoke={(deviceKey) =>
                  request({ type: 'pairing', data: { cmd: 'revoke', deviceKey } })
                }
                onError={(error) => setNotice(error.message)}
              />
            )}
            {page === 'languages' && (
              <section className='language-home'>
                <div className='language-intro'>
                  <p className='eyebrow'>{t('Shared study spaces')}</p>
                  <h2>{t('Your languages')}</h2>
                  <p>{t('Create a language or join one with a shared key.')}</p>
                </div>
                <div className='language-forms'>
                  <form className='language-form' onSubmit={createLanguage}>
                    <h2>{t('Create a language')}</h2>
                    <input
                      value={languageName}
                      onChange={(event) => setLanguageName(event.target.value)}
                      placeholder={t('Language name')}
                      required
                    />
                    <textarea
                      value={languageDescription}
                      onChange={(event) => setLanguageDescription(event.target.value)}
                      placeholder={t('Short description')}
                      rows='3'
                    />
                    <button className='primary' type='submit'>
                      {t('Create language')}
                    </button>
                  </form>
                  <form className='language-form' onSubmit={joinLanguage}>
                    <h2>{t('Join a language')}</h2>
                    <input
                      value={joinKey}
                      onChange={(event) => setJoinKey(event.target.value)}
                      placeholder={t('Paste language key')}
                      pattern='[0-9a-fA-F]{64}'
                      title={t('Use the 64-character language key')}
                      required
                    />
                    <button className='primary' type='submit'>
                      {t('Join language')}
                    </button>
                  </form>
                </div>
                {languages.length > 0 && (
                  <div className='joined-list'>
                    <h2>{t('Your languages')}</h2>
                    {languages.map((language) => (
                      <button
                        className='language-row'
                        key={language.id}
                        onClick={() => selectLanguage(language.id)}
                      >
                        <strong>{language.name}</strong>
                        <span>{language.description || t('No description')}</span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}
            {page === 'language-api' && activeLanguage && canManageLanguage && (
              <>
                <div className='language-bar'>
                  <div>
                    <p className='eyebrow'>{t('Language')}</p>
                    <h2>{activeLanguage.name}</h2>
                  </div>
                </div>
                <TranslationAPI_Details canEdit={canManageLanguage} />
              </>
            )}
            {page === 'language-members' && activeLanguage && canManageLanguage && (
              <>
                <div className='language-bar'>
                  <div>
                    <p className='eyebrow'>{t('Language members')}</p>
                    <h2>{activeLanguage.name}</h2>
                  </div>
                </div>
                <LanguageRoles
                  accountKey={rolesLanguageId === activeLanguageId ? accountKey : null}
                  canManage={canManageLanguage}
                  members={membersLanguageId === activeLanguageId ? languageMembers : []}
                  roles={rolesLanguageId === activeLanguageId ? languageRoles : []}
                  onOpenUser={setSelectedUser}
                  onAssign={(target, role, enabled) =>
                    request({
                      type: 'language',
                      data: { cmd: 'set-role', languageId: activeLanguageId, target, role, enabled }
                    })
                  }
                />
              </>
            )}
            {page === 'add-translation' && activeLanguage && canCreateWords && (
              <>
                <div className='language-bar'>
                  <div>
                    <p className='eyebrow'>{t('Add new translation')}</p>
                    <h2>{activeLanguage.name}</h2>
                  </div>
                </div>
                <SaveTranslation />
              </>
            )}
            {page === 'language' && activeLanguage && (
              <>
                <TranslateWord
                  canEdit={canCreateWords}
                  canSuggest={canCreatePolls}
                  onSuggestTranslation={suggestTranslation}
                />
                <Polls
                  canComment={canManageLanguage || !currentRoles.includes('banned-comment')}
                  canManageLanguage={canManageLanguage}
                  canMakeTranslation={canCreateWords}
                  onMakeTranslation={makeTranslation}
                  onOpenUser={setSelectedUser}
                />
                {canCreatePolls && (
                  <form className='create-panel' onSubmit={createPoll} ref={createPollPanel}>
                    <div>
                      <p className='eyebrow'>{t('New poll')}</p>
                      <h2>{t('Ask the community')}</h2>
                    </div>
                    <select
                      value={pollKind}
                      onChange={(event) => setPollKind(event.target.value)}
                      aria-label={t('Poll kind')}
                    >
                      <option value='standard'>{t('Standard poll')}</option>
                      <option value='translation'>{t('Translation poll')}</option>
                    </select>
                    {pollKind === 'translation' && (
                      <div className='translation-poll-fields'>
                        <label>
                          {t('Source language')}
                          <select
                            value={translationPoll.language}
                            onChange={(event) =>
                              setTranslationPoll((current) => ({
                                ...current,
                                language: event.target.value
                              }))
                            }
                            required
                          >
                            <option value='' disabled>
                              {t('Select source language')}
                            </option>
                            {ISO_languages().map(({ code, name }) => (
                              <option key={code} value={code}>
                                {getLanguageName(code, name)}
                              </option>
                            ))}
                          </select>
                        </label>
                        {translationPoll.words.map((word, index) => (
                          <div className='translation-poll-word' key={index}>
                            <input
                              value={word}
                              onChange={(event) =>
                                setTranslationPoll((current) => ({
                                  ...current,
                                  words: current.words.map((item, itemIndex) =>
                                    itemIndex === index ? event.target.value : item
                                  )
                                }))
                              }
                              placeholder={t('Word to translate')}
                              required
                            />
                            {index > 0 && (
                              <button
                                type='button'
                                onClick={() =>
                                  setTranslationPoll((current) => ({
                                    ...current,
                                    words: current.words.filter(
                                      (_, itemIndex) => itemIndex !== index
                                    )
                                  }))
                                }
                              >
                                {t('Remove word')}
                              </button>
                            )}
                          </div>
                        ))}
                        <button
                          type='button'
                          onClick={() =>
                            setTranslationPoll((current) => ({
                              ...current,
                              words: [...current.words, '']
                            }))
                          }
                        >
                          {t('Add another word')}
                        </button>
                      </div>
                    )}
                    <input
                      value={question.text}
                      onChange={(event) =>
                        setQuestion((current) => ({ ...current, text: event.target.value }))
                      }
                      placeholder={t('What should we decide together?')}
                      required
                    />
                    <MediaFields
                      value={question.media}
                      onChange={(media) => setQuestion((current) => ({ ...current, media }))}
                      onError={(error) => setNotice(error.message)}
                      label={t('Question media')}
                    />
                    {options.map((option, index) => (
                      <div className='option-fields' key={index}>
                        <input
                          value={option.text}
                          onChange={(event) =>
                            setOptions((current) =>
                              current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, text: event.target.value } : item
                              )
                            )
                          }
                          placeholder={t('Option {number}', { number: index + 1 })}
                          required
                        />
                        <MediaFields
                          value={option.media}
                          onChange={(media) =>
                            setOptions((current) =>
                              current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, media } : item
                              )
                            )
                          }
                          onError={(error) => setNotice(error.message)}
                          label={t('Option {number} media', { number: index + 1 })}
                        />
                      </div>
                    ))}
                    <button
                      type='button'
                      onClick={() => setOptions((current) => [...current, { text: '', media: [] }])}
                    >
                      {t('Add option')}
                    </button>
                    <button className='primary' type='submit'>
                      {t('Publish poll')}
                    </button>
                  </form>
                )}
                <div className='language-bar'>
                  <div>
                    <p className='eyebrow'>{t('Language')}</p>
                    <h2>{activeLanguage.name}</h2>
                    <p>{activeLanguage.description}</p>
                  </div>
                  <div className='language-actions'>
                    <button className='quiet' onClick={() => setPage('languages')}>
                      {t('All languages')}
                    </button>
                    <button
                      className='share-key'
                      onClick={() => navigator.clipboard?.writeText(activeLanguage.key)}
                    >
                      {t('Copy key')}
                    </button>
                    <code>{activeLanguage.key}</code>
                  </div>
                </div>
              </>
            )}
          </div>
          {selectedUser && (
            <UserPage
              user={selectedUser}
              canManage={canManageLanguage}
              roles={
                canManageLanguage && rolesLanguageId === activeLanguageId
                  ? languageRoles.find(
                      (user) => user.userKey.toLowerCase() === selectedUser.userKey
                    )?.roles || []
                  : []
              }
              onBack={() => setSelectedUser(null)}
              onRoleChange={(target, role, enabled) =>
                request({
                  type: 'language',
                  data: { cmd: 'set-role', languageId: activeLanguageId, target, role, enabled }
                })
              }
            />
          )}
        </>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <I18nProvider>
      <IPCProvider>
        <ActiveLanguageProvider>
          <TranslationAPI_Provider>
            <PollProvider>
              <TranslationCreationProvider>
                <SearchTranslationProvider>
                  <App />
                </SearchTranslationProvider>
              </TranslationCreationProvider>
            </PollProvider>
          </TranslationAPI_Provider>
        </ActiveLanguageProvider>
      </IPCProvider>
    </I18nProvider>
  </StrictMode>
)
