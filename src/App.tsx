import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BarChart3,
  LibraryBig,
  Bookmark,
  Heart,
  UsersRound,
  GitCompareArrows,
  Settings,
  Search,
  LogIn,
  LogOut,
  Menu,
  X,
  ChevronLeft,
  ChevronDown,
  Film,
  ShieldCheck,
  Info,
  Moon,
  Sun,
  Camera,
  Trash2,
  Trophy,
  MessageCircle,
  Rss,
  BookOpen,
  Shuffle,
} from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import {
  Avatar,
  Compare,
  Dashboard,
  EntryEditor,
  Library,
  Modal,
  People,
  ReadEntry,
  stats,
} from './components'
import { TierList, PublicTierList, applyTopPlacements, moveTopLocally } from './TierList'
import { ChatSync, MessagesPane } from './Chat'
import { Feed, FollowButton } from './Feed'
import { WatchPicker } from './WatchPicker'
import { feedError, fetchFollowing, setFollow } from './feedDb'
import { chatError, openChat } from './chatDb'
import type { ChatSnapshot } from './chatDb'
import { demoEntries, demoProfile, sampleEntries, samplePeople } from './demo'
import {
  fetchEntries,
  fetchProfile,
  fetchProfiles,
  catalogStatus,
  countCatalog,
  seedCatalogPage,
  removeEntry,
  saveEntry,
  saveEntryFavorite,
  supabase,
  superConfigured,
  updateProfile,
  prepareAvatar,
  moveTopEntry,
} from './db'
import type { AvatarChange, Entry, EntryFields, EntryChanges, Media, Page, Profile, Status, TopMove } from './types'
import { formatRating } from './types'

const nav: { id: Page; label: string; icon: typeof Film }[] = [
  { id: 'dashboard', label: 'Обзор', icon: BarChart3 },
  { id: 'library', label: 'Медиатека', icon: LibraryBig },
  { id: 'planned', label: 'Хочу посмотреть', icon: Bookmark },
  { id: 'tonight', label: 'Фильм на вечер', icon: Shuffle },
  { id: 'favorites', label: 'Избранное', icon: Heart },
  { id: 'top', label: 'Мой Топ', icon: Trophy },
  { id: 'reviews', label: 'Мои рецензии', icon: BookOpen },
  { id: 'feed', label: 'Лента', icon: Rss },
  { id: 'people', label: 'Пользователи', icon: UsersRound },
  { id: 'compare', label: 'Сравнение', icon: GitCompareArrows },
  { id: 'settings', label: 'Настройки', icon: Settings },
]
type ThemeName = 'dark' | 'light'

// Keep legacy storage keys so the rename preserves existing user preferences.
const THEME_KEY = 'cinestats-theme'
const BRAND_ICON_URL = import.meta.env.BASE_URL + 'mnemovel-icon.png'

function readTheme(): ThemeName {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function ThemeToggle({ theme, onToggle }: { theme: ThemeName; onToggle: () => void }) {
  const label = theme === 'dark'
    ? 'Переключить на светлую тему'
    : 'Переключить на тёмную тему'

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
    </button>
  )
}

function stored<T>(key: string, fallback: T): T {
  try {
    const s = localStorage.getItem(key)
    return s ? JSON.parse(s) : fallback
  } catch {
    return fallback
  }
}

function errorText(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string')
    return error.message
  return 'Произошла ошибка. Попробуйте ещё раз.'
}

function Auth({
  close,
  onMessage,
  inline = false,
  notice,
}: {
  close: () => void
  onMessage: (s: string) => void
  inline?: boolean
  notice?: string
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!supabase) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'register') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { display_name: name.trim() },
            emailRedirectTo: window.location.origin + window.location.pathname,
          },
        })
        if (error) throw error
        onMessage(data.session ? 'Аккаунт создан' : 'Проверь почту и подтверди регистрацию.')
        if (inline && !data.session) {
          setMode('login')
          setPassword('')
        }
        close()
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
        onMessage('Ты вошёл в аккаунт.')
        close()
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const title = mode === 'login' ? 'Вход в Mnemovel' : 'Создать аккаунт'
  const content = (
    <>
      {inline && notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {!supabase ? (
        <>
          <p className="notice">
            Для входа нужно подключить Supabase. Сейчас доступна локальная демонстрационная версия.
            Инструкция находится в README проекта.
          </p>
          <button className="primary full" onClick={close}>
            Продолжить демо
          </button>
        </>
      ) : (
        <>
          <div className="segmented auth-switch">
            <button
              className={mode === 'login' ? 'active' : ''}
              onClick={() => {
                setMode('login')
                setError('')
              }}
            >
              Вход
            </button>
            <button
              className={mode === 'register' ? 'active' : ''}
              onClick={() => {
                setMode('register')
                setError('')
              }}
            >
              Регистрация
            </button>
          </div>
          <form className="form-grid" onSubmit={submit}>
            {mode === 'register' && (
              <label>
                Имя
                <input
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={60}
                />
              </label>
            )}
            <label>
              Email
              <input
                required
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label>
              Пароль
              <input
                required
                minLength={6}
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button className="primary full" disabled={busy}>
              {busy ? 'Подождите…' : mode === 'login' ? 'Войти' : 'Зарегистрироваться'}
            </button>
          </form>
        </>
      )}
    </>
  )

  if (inline) {
    return (
      <section
        className="modal"
        style={{ maxHeight: 'none', overflow: 'visible' }}
        aria-labelledby="auth-heading"
      >
        <div className="modal-header auth-brand-header">
          <img className="auth-brand-icon" src={BRAND_ICON_URL} width={56} height={56} alt="" />
          <h1 id="auth-heading" style={{ fontSize: '20px', letterSpacing: '-.3px' }}>
            {title}
          </h1>
        </div>
        {content}
      </section>
    )
  }

  return (
    <Modal title={title} onClose={close}>
      {content}
    </Modal>
  )
}

function SettingsPage({
  profile,
  authenticated,
  onSave,
  onAuth,
  onLogout,
  onReset,
}: {
  profile: Profile
  authenticated: boolean
  onSave: (p: Profile, avatarChange?: AvatarChange) => Promise<void>
  onAuth: () => void
  onLogout: () => void
  onReset: () => void
}) {
  const [draft, setDraft] = useState(profile)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  useEffect(() => setDraft(profile), [profile])
  const avatarInput = useRef<HTMLInputElement>(null)
  const [avatarChange, setAvatarChange] = useState<AvatarChange>(undefined)
  const [avatarPreview, setAvatarPreview] = useState<{ blob: Blob; url: string } | null>(null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  useEffect(() => {
    if (!avatarChange) {
      setAvatarPreview(null)
      return
    }
    const url = URL.createObjectURL(avatarChange)
    setAvatarPreview({ blob: avatarChange, url })
    return () => URL.revokeObjectURL(url)
  }, [avatarChange])
  const avatarPreviewUrl = avatarChange === null ? null
    : avatarChange ? (avatarPreview?.blob === avatarChange ? avatarPreview.url : null)
      : undefined
  const hasAvatar = avatarChange !== undefined ? avatarChange !== null : Boolean(profile.avatar_path)

  async function pickAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy || avatarBusy) return
    setAvatarBusy(true)
    setAvatarError('')
    setOk('')
    try {
      setAvatarChange(await prepareAvatar(file))
    } catch (error) {
      setAvatarError(errorText(error))
    } finally {
      setAvatarBusy(false)
    }
  }

  function removeAvatar() {
    // If the user only selected an unsaved image, reset to their existing state when possible.
    setAvatarChange(profile.avatar_path ? null : undefined)
    setAvatarError('')
    setOk('')
  }

  function cancelAvatarChange() {
    setAvatarChange(undefined)
    setAvatarError('')
  }
  const [tmdbStatus, setTmdbStatus] = useState<{ configured: boolean; canSeed: boolean } | null>(null)
  const [catalogSize, setCatalogSize] = useState<number | null>(null)
  const [seedBusy, setSeedBusy] = useState(false)
  const [seedProgress, setSeedProgress] = useState(0)
  const [seedMessage, setSeedMessage] = useState('')

  useEffect(() => {
    if (!authenticated) return
    let cancelled = false
    countCatalog().then(n => { if (!cancelled) setCatalogSize(n) }).catch(() => {})
    catalogStatus()
      .then(status => { if (!cancelled) setTmdbStatus(status) })
      .catch(() => { if (!cancelled) setTmdbStatus({ configured: false, canSeed: false }) })
    return () => { cancelled = true }
  }, [authenticated])

  async function seedCatalog() {
    if (!tmdbStatus?.canSeed || seedBusy) return
    setSeedBusy(true)
    setSeedProgress(0)
    setSeedMessage('')
    let processed = 0
    try {
      for (let page = 1; page <= 15; page++) {
        processed += await seedCatalogPage(page)
        setSeedProgress(page)
      }
      setSeedMessage(`Обработано ${processed} карточек, включая уже существующие.`)
    } catch (error) {
      setSeedMessage('Импорт остановлен: ' + errorText(error) + '. Повторный запуск безопасен.')
    } finally {
      try { setCatalogSize(await countCatalog()) } catch { /* keep last count */ }
      setSeedBusy(false)
    }
  }


  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || avatarBusy) return
    setBusy(true)
    setError('')
    setOk('')
    try {
      await onSave(draft, avatarChange)
      setAvatarChange(undefined)
      setAvatarError('')
      setOk('Изменения сохранены.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Настройки</h1>
          <p>Управление профилем и приватностью.</p>
        </div>
      </div>
      <div className="settings-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Профиль</h2>
            {!authenticated && <Avatar profile={profile} size={48} />}
          </div>
          <form className="form-grid" onSubmit={submit}>
            {authenticated && (
              <div className="avatar-editor">
                <Avatar profile={draft} size={76} previewUrl={avatarPreviewUrl} />
                <div className="avatar-editor-body">
                  <div className="avatar-editor-actions">
                    <input
                      ref={avatarInput}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label="Выбрать аватарку"
                      hidden
                      disabled={busy || avatarBusy}
                      onChange={pickAvatar}
                    />
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => avatarInput.current?.click()}
                      disabled={busy || avatarBusy}
                    >
                      <Camera size={16} />
                      {avatarBusy ? 'Обработка…' : hasAvatar ? 'Заменить фото' : 'Добавить фото'}
                    </button>
                    {hasAvatar && (
                      <button type="button" className="danger" onClick={removeAvatar} disabled={busy || avatarBusy}>
                        <Trash2 size={16} /> Удалить
                      </button>
                    )}
                    {avatarChange !== undefined && (
                      <button type="button" className="text-button" onClick={cancelAvatarChange} disabled={busy || avatarBusy}>
                        Отменить
                      </button>
                    )}
                  </div>
                  <p className="muted small">JPG, PNG или WebP до 10 МБ. Фото будет обрезано по центру.</p>
                  {avatarChange !== undefined && <p className="muted small" role="status">Нажми «Сохранить изменения», чтобы применить фото.</p>}
                  {avatarError && <p className="error" role="alert">{avatarError}</p>}
                </div>
              </div>
            )}
            <label>
              Имя
              <input
                required
                maxLength={60}
                value={draft.display_name}
                onChange={(e) => setDraft((p) => ({ ...p, display_name: e.target.value }))}
              />
            </label>
            <label>
              О себе
              <textarea
                rows={3}
                maxLength={500}
                value={draft.bio}
                onChange={(e) => setDraft((p) => ({ ...p, bio: e.target.value }))}
              />
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={draft.is_public}
                onChange={(e) => setDraft((p) => ({
                  ...p, is_public: e.target.checked,
                  ...(p.share_activity !== undefined && !e.target.checked ? { share_activity: false } : {}),
                }))}
              />{' '}
              Публичный профиль и медиатека
            </label>
            <p className="muted small">
              Если снять галочку, профиль, коллекция, оценки, рецензии и активность будут скрыты. Существующие диалоги сохранятся.
            </p>
            {authenticated && draft.share_activity !== undefined && <>
              <label className="check-row">
                <input type="checkbox" checked={draft.share_activity} disabled={!draft.is_public}
                  onChange={e => setDraft(p => ({ ...p, share_activity: e.target.checked }))} />
                Делиться активностью с подписчиками
              </label>
              <p className="muted small">Новые просмотры, изменения оценок и топа появятся в ленте подписчиков. Личные мнения не публикуются. При выключении автоматические публикации удаляются; рецензии сохраняются.</p>
            </>}
            {authenticated && draft.allow_messages !== undefined && <>
              <label className="check-row">
                <input type="checkbox" checked={draft.allow_messages}
                  onChange={e => setDraft(p => ({ ...p, allow_messages: e.target.checked }))} />
                Разрешать новые диалоги
              </label>
              <p className="muted small">Новые собеседники могут написать только при публичном профиле. Существующие диалоги можно заблокировать отдельно.</p>
            </>}
            {error && <p className="error">{error}</p>}
            {ok && <p className="success">{ok}</p>}
            <button className="primary" disabled={busy || avatarBusy}>
              {busy ? 'Сохранение…' : 'Сохранить изменения'}
            </button>
          </form>
        </section>
        <section className="panel account">
          <div className="panel-head">
            <h2>Аккаунт</h2>
            <ShieldCheck size={22} />
          </div>
          <p>
            {authenticated
              ? 'Ты вошёл в свой аккаунт. Данные хранятся в облаке.'
              : 'Сейчас ты в локальном деморежиме. Изменения хранятся в этом браузере и не являются общедоступными.'}
          </p>
          <button className="secondary" onClick={authenticated ? onLogout : onAuth}>
            {authenticated ? <LogOut size={17} /> : <LogIn size={17} />}{' '}
            {authenticated ? 'Выйти' : 'Войти / зарегистрироваться'}
          </button>
          <div className="settings-status">
            <span>Supabase</span>
            <b className={superConfigured ? 'success' : 'muted'}>
              {superConfigured ? 'Подключён' : 'Не подключён'}
            </b>
          </div>
          <div className="settings-status">
            <span>TMDB</span>
            <b className={tmdbStatus?.configured ? 'success' : 'muted'}>
              {tmdbStatus?.configured ? 'Подключён' : tmdbStatus === null && authenticated ? 'Проверка…' : 'Не подключён'}
            </b>
          </div>
          {authenticated && (
            <div className="settings-status">
              <span>Общий каталог</span>
              <b>{catalogSize === null ? '—' : catalogSize.toLocaleString('ru-RU')}</b>
            </div>
          )}
          {tmdbStatus?.configured && tmdbStatus.canSeed && (
            <>
              <button className="secondary full" onClick={seedCatalog} disabled={seedBusy}>
                {seedBusy ? `Пополнение… ${seedProgress}/15` : 'Пополнить общий каталог'}
              </button>
              <p className="muted small" role="status">
                {seedMessage || 'Популярные и высокооценённые фильмы и сериалы из TMDB. Личные оценки не меняются.'}
              </p>
            </>
          )}
          {!authenticated && (
            <button className="danger" onClick={onReset}>
              Сбросить демоданные
            </button>
          )}
          <div className="tmdb-credit">
            <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">
              <img src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg"
                width="85" alt="The Movie Database (TMDB)" style={{ display: 'block', marginBottom: 8 }} />
            </a>
            This product uses the TMDB API but is not endorsed or certified by TMDB.
          </div>
        </section>
      </div>
    </>
  )
}

export default function App() {
  const [page, setPage] = useState<Page>('dashboard')
  const [ratingFilter, setRatingFilter] = useState<number | null>(null)
  const [mobile, setMobile] = useState(false)
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [guestEntries, setGuestEntries] = useState<Entry[]>(() =>
    stored('cinestats-demo-entries-v1', demoEntries)
  )
  const [guestProfile, setGuestProfile] = useState<Profile>(() =>
    stored('cinestats-demo-profile-v1', demoProfile)
  )
  const [cloudEntries, setCloudEntries] = useState<Entry[]>([])
  const [cloudProfile, setCloudProfile] = useState<Profile | null>(null)
  const [cloudPeople, setCloudPeople] = useState<Profile[]>([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [globalError, setGlobalError] = useState('')
  const [auth, setAuth] = useState(false)
  const [edit, setEdit] = useState<Entry | null | undefined>(undefined)
  const [read, setRead] = useState<Entry | null>(null)
  const [reset, setReset] = useState(false)
  const [selected, setSelected] = useState<Profile | null>(null)
  const [otherEntries, setOtherEntries] = useState<Entry[]>([])
  const [other, setOther] = useState<Profile | null>(null)
  const [compareEntries, setCompareEntries] = useState<Entry[]>([])
  const [otherBusy, setOtherBusy] = useState(false)
  const authenticated = Boolean(session)
  const me = authenticated
    ? (cloudProfile ?? {
        id: session!.user.id,
        username: 'user',
        display_name: 'Мой профиль',
        bio: '',
        is_public: false,
      })
    : guestProfile
  const entries = authenticated ? cloudEntries : guestEntries
  const profiles = authenticated ? cloudPeople : samplePeople
  const [defaultStatus, setDefaultStatus] = useState<Status>('watched')
  const [theme, setTheme] = useState<ThemeName>(readTheme)
  const [pendingFavorites, setPendingFavorites] = useState<Record<string, boolean>>({})
  const [peopleTab, setPeopleTab] = useState<'community' | 'messages'>('community')
  const [chatId, setChatId] = useState<string | null>(null)
  const [chatBusyId, setChatBusyId] = useState<string | null>(null)
  const [chatInbox, setChatInbox] = useState<ChatSnapshot | null>(null)
  const [chatRefreshKey, setChatRefreshKey] = useState(0)
  const [personView, setPersonView] = useState<'library' | 'top' | 'reviews'>('library')
  const [personBusy, setPersonBusy] = useState(false)
  const [personError, setPersonError] = useState('')
  const personRequest = useRef(0)
  const chatOwner = session?.user.id ?? ''
  const chatOwnerRef = useRef(chatOwner)
  const entriesRef = useRef(entries)
  entriesRef.current = entries
  chatOwnerRef.current = chatOwner
  const chatSnapshot: ChatSnapshot = chatInbox?.owner === chatOwner ? chatInbox
    : { owner: chatOwner, dialogs: [], unread: 0, loading: Boolean(chatOwner), error: '' }
  const refreshChats = useCallback(() => setChatRefreshKey(n => n + 1), [])
  const [followSnapshot, setFollowSnapshot] = useState<{ owner: string; ids: string[] } | null>(null)
  const [followBusyId, setFollowBusyId] = useState<string | null>(null)
  const [followError, setFollowError] = useState('')
  const [followRefresh, setFollowRefresh] = useState(0)
  const followRequest = useRef(0)
  const followingIds = followSnapshot?.owner === chatOwner ? followSnapshot.ids : []
  const followingReady = followSnapshot?.owner === chatOwner && !followError



  async function toggleFollow(p: Profile) {
    if (!chatOwner || !followingReady || followBusyId || p.id === chatOwner) return
    setFollowBusyId(p.id)
    followRequest.current++
    try {
      const followed = await setFollow(p.id, !followingIds.includes(p.id))
      if (chatOwnerRef.current !== chatOwner) return
      setFollowSnapshot(previous => ({
        owner: chatOwner,
        ids: [...(previous?.owner === chatOwner ? previous.ids : []).filter(id => id !== p.id), ...(followed ? [p.id] : [])],
      }))
      setNotice(followed ? 'Подписка оформлена.' : 'Ты отписался от пользователя.')
    } catch (error) {
      if (chatOwnerRef.current === chatOwner) setNotice(feedError(error))
    } finally {
      if (chatOwnerRef.current === chatOwner) {
        setFollowBusyId(null)
        setFollowRefresh(n => n + 1)
      }
    }
  }

  function renderFollow(p: Profile, compact = true) {
    if (!authenticated || p.id === chatOwner) return null
    return <FollowButton following={followingIds.includes(p.id)}
      busy={!followingReady || Boolean(followBusyId)} compact={compact} onClick={() => void toggleFollow(p)} />
  }

  const toggleTheme = () => setTheme((current) => current === 'dark' ? 'light' : 'dark')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content', theme === 'light' ? '#F0F3F7' : '#10182B',
    )
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      // Switching still works when storage is unavailable.
    }
  }, [theme])
  useEffect(() => {
    if (!chatOwner || (page !== 'people' && page !== 'feed')) return
    const request = ++followRequest.current
    setFollowError('')
    fetchFollowing().then(ids => {
      if (request === followRequest.current && chatOwnerRef.current === chatOwner)
        setFollowSnapshot({ owner: chatOwner, ids })
    }).catch(error => {
      if (request === followRequest.current && chatOwnerRef.current === chatOwner)
        setFollowError(feedError(error))
    })
    return () => { followRequest.current++ }
  }, [chatOwner, page, followRefresh])
  const closeEdit = useCallback(() => setEdit(undefined), [])
  const closeAuth = useCallback(() => setAuth(false), [])
  const closeRead = useCallback(() => setRead(null), [])
  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setAuthReady(true)
    })
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      setAuthReady(true)
    })
    return () => subscription.unsubscribe()
  }, [])
  useEffect(() => {
    localStorage.setItem('cinestats-demo-entries-v1', JSON.stringify(guestEntries))
  }, [guestEntries])
  useEffect(() => {
    localStorage.setItem('cinestats-demo-profile-v1', JSON.stringify(guestProfile))
  }, [guestProfile])
  useEffect(() => {
    closePerson()
    setOther(null)
    setCompareEntries([])
    setEdit(undefined)
    setRead(null)
    setPendingFavorites({})
    setPeopleTab('community')
    setChatId(null)
    setChatBusyId(null)
    setChatInbox(null)
    setFollowSnapshot(null)
    setFollowBusyId(null)
    setFollowError('')
    if (!session?.user.id) {
      setCloudEntries([])
      setCloudProfile(null)
      setCloudPeople([])
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setGlobalError('')
    Promise.all([fetchEntries(session.user.id), fetchProfile(session.user.id), fetchProfiles()])
      .then(([e, p, people]) => {
        if (cancelled) return
        if (!p) throw new Error('Профиль не найден. Проверьте, выполнен ли SQL-скрипт.')
        setCloudEntries(e)
        setCloudProfile(p)
        setCloudPeople(people)
      })
      .catch((e) => {
        if (!cancelled) setGlobalError(errorText(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [session?.user.id])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 4300)
    return () => clearTimeout(t)
  }, [notice])

  function navigate(p: Page, rating: number | null = null) {
    setRatingFilter(p === 'library' ? rating : null)
    setPage(p)
    setMobile(false)
    closePerson()
    window.scrollTo({ top: 0, behavior: 'instant' })
    if (p === 'people' && authenticated)
      fetchProfiles()
        .then(setCloudPeople)
        .catch((e) => setGlobalError(errorText(e)))
  }

  function openAdd() {
    setDefaultStatus(page === 'planned' ? 'planned' : 'watched')
    setEdit(null)
  }

  async function save(media: Media, fields: EntryFields, changes: EntryChanges, existingId?: string): Promise<Entry> {
    const owner = me.id
    if (authenticated) {
      const e = await saveEntry(owner, media, fields, changes, existingId)
      if (chatOwnerRef.current !== owner) throw new Error('Аккаунт изменился.')
      setCloudEntries(previous => {
        const prev = previous.find(p => p.id === e.id)
        // Heart updates own that flag even if they complete concurrently.
        const next = prev ? { ...e, favorite: prev.favorite } : e
        return [next, ...previous.filter(p => p.id !== e.id)]
      })
      return e
    }
    const prev = entriesRef.current.find(e => e.id === existingId || e.media.catalog_key === media.catalog_key)
    const personal = prev ? {
      status: prev.status, rating: prev.rating, watched_date: prev.watched_date, review: prev.review,
      ...changes,
    } : fields
    const e: Entry = {
      ...personal,
      favorite: prev?.favorite ?? false,
      id: prev?.id ?? crypto.randomUUID(),
      media_id: media.id,
      user_id: owner,
      media,
      updated_at: new Date().toISOString(),
      top_tier: personal.status === 'watched' ? prev?.top_tier ?? null : null,
      top_position: personal.status === 'watched' ? prev?.top_position ?? null : null,
    }
    entriesRef.current = [e, ...entriesRef.current.filter(p => p.id !== e.id && p.media.catalog_key !== media.catalog_key)]
    setGuestEntries(old => {
      const latest = old.find(p => p.id === e.id)
      const next = latest ? { ...e, favorite: latest.favorite } : e
      return [next, ...old.filter(p => p.id !== e.id && p.media.catalog_key !== media.catalog_key)]
    })
    return e
  }

  async function toggleFavorite(entry: Entry) {
    // Only the owner's ordinary movie cards can change a favorite flag.
    const current = entries.find(e => e.id === entry.id && e.user_id === me.id)
    if (!current || pendingFavorites[current.id] !== undefined) return
    const favorite = !current.favorite
    setPendingFavorites(pending => ({ ...pending, [current.id]: favorite }))
    try {
      if (authenticated) {
        const updated = await saveEntryFavorite(me.id, current.media, favorite, current.id)
        setCloudEntries(previous => previous.map(e =>
          e.id === updated.id && e.user_id === me.id ? { ...e, favorite: updated.favorite } : e
        ))
      } else {
        setGuestEntries(previous => previous.map(e =>
          e.id === current.id ? { ...e, favorite } : e
        ))
      }
      setNotice(favorite ? 'Добавлено в избранное.' : 'Удалено из избранного.')
    } catch (error) {
      setNotice('Не удалось изменить избранное. Попробуй ещё раз.')
      console.warn('Favorite update failed:', errorText(error))
    } finally {
      // The confirmed entry remains unchanged on failure, so the heart rolls back.
      setPendingFavorites(pending => {
        const next = { ...pending }
        delete next[current.id]
        return next
      })
    }
  }

  async function del(id: string) {
    if (pendingFavorites[id] !== undefined) throw new Error('Дождись сохранения избранного.')
    if (authenticated) {
      await removeEntry(id)
      setCloudEntries((prev) => prev.filter((e) => e.id !== id))
    } else setGuestEntries((prev) => prev.filter((e) => e.id !== id))
    setNotice('Удалено из медиатеки.')
  }

  async function moveTop(move: TopMove) {
    if (authenticated) {
      const owner = me.id
      const updates = await moveTopEntry(move)
      setCloudEntries(current => applyTopPlacements(current, owner, updates))
    } else {
      setGuestEntries(current => moveTopLocally(current, move))
    }
  }

  async function writeTo(p: Profile) {
    if (!chatOwner || chatBusyId || p.id === chatOwner) return
    setChatBusyId(p.id)
    try {
      const id = await openChat(p.id)
      if (chatOwnerRef.current !== chatOwner) return
      setPage('people')
      setMobile(false)
      closePerson()
      setPeopleTab('messages')
      setChatId(id)
      refreshChats()
      window.scrollTo({ top: 0, behavior: 'instant' })
    } catch (error) {
      if (chatOwnerRef.current === chatOwner) setNotice(chatError(error))
    } finally {
      if (chatOwnerRef.current === chatOwner) setChatBusyId(null)
    }
  }

  function openChatProfile(p: Profile) {
    if (!p.is_public) return
    setPeopleTab('community')
    void openPerson(cloudPeople.find(person => person.id === p.id) ?? p)
  }

  function onChatEntryAdded(entry: Entry) {
    if (entry.user_id !== chatOwnerRef.current) return
    setCloudEntries(previous => entry.user_id !== chatOwnerRef.current || previous.some(e => e.id === entry.id || e.media.catalog_key === entry.media.catalog_key)
      ? previous : [entry, ...previous])
    setNotice(entry.status === 'watched' ? 'Фильм уже в медиатеке.' : 'Фильм в списке «Хочу посмотреть».')
  }

  function closePerson() {
    personRequest.current++
    setSelected(null)
    setOtherEntries([])
    setPersonBusy(false)
    setPersonError('')
  }

  async function openPerson(p: Profile, view: 'library' | 'top' | 'reviews' = 'library') {
    if (!p.is_public) return
    const request = ++personRequest.current
    const owner = chatOwner
    const current = () => personRequest.current === request && chatOwnerRef.current === owner
    setPeopleTab('community')
    setPersonView(view)
    setSelected(p)
    setOtherEntries([])
    setPersonBusy(true)
    setPersonError('')
    setGlobalError('')
    window.scrollTo({ top: 0, behavior: 'instant' })
    try {
      const result = authenticated ? await fetchEntries(p.id, true) : sampleEntries(p.id)
      if (current()) setOtherEntries(result.filter(entry => entry.user_id === p.id))
    } catch (e) {
      if (current()) setPersonError(errorText(e))
    } finally {
      if (current()) setPersonBusy(false)
    }
  }

  function feedProfile(p: Profile, view: 'library' | 'top' = 'library') {
    if (p.id === me.id) { navigate(view === 'top' ? 'top' : 'library'); return }
    setPage('people')
    setMobile(false)
    void openPerson(p, view)
  }

  function feedPeople() {
    setPeopleTab('community')
    navigate('people')
  }

  async function chooseCompare(p: Profile) {
    setPage('compare')
    closePerson()
    setOther(p)
    setCompareEntries([])
    setOtherBusy(true)
    setGlobalError('')
    try {
      setCompareEntries(authenticated ? await fetchEntries(p.id, true) : sampleEntries(p.id))
    } catch (e) {
      setGlobalError(errorText(e))
    } finally {
      setOtherBusy(false)
    }
  }

  async function saveProfile(p: Profile, avatarChange?: AvatarChange) {
    if (authenticated) {
      const saved = await updateProfile(p, avatarChange)
      setCloudProfile(saved)
      setCloudPeople((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)])
    } else setGuestProfile(p)
  }

  async function logout() {
    try {
      const { error } = await supabase!.auth.signOut()
      if (error) throw error
      setNotice('Ты вышел из аккаунта.')
    } catch (e) {
      setGlobalError(errorText(e))
    }
  }
  if (superConfigured && !authReady) {
    return <div className="loading">Загрузка...</div>
  }

  if (superConfigured && !authenticated) {
    return (
      <main className="auth-screen">
        <div className="auth-theme-toggle">
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
        </div>
        <Auth inline close={closeAuth} onMessage={setNotice} notice={notice} />
      </main>
    )
  }
  const currentLabel = nav.find((n) => n.id === page)?.label || 'Обзор'
  return (
    <div className="app">
      {authenticated && <ChatSync key={chatOwner} owner={chatOwner} refreshKey={chatRefreshKey} onChange={setChatInbox} />}
      {mobile && <div className="mobile-shade" onClick={() => setMobile(false)} />}
      <aside className={'sidebar ' + (mobile ? 'mobile-open' : '')}>
        <button className="brand" onClick={() => navigate('dashboard')}>
          <img className="brand-icon" src={BRAND_ICON_URL} width={40} height={40} alt="" />
          <span>
            Mnemo<span>vel</span>
          </span>
        </button>
        <div className="nav-section">КОЛЛЕКЦИЯ</div>
        <nav>
          {nav.slice(0, 7).map((n) => (
            <button
              key={n.id}
              onClick={() => navigate(n.id)}
              className={page === n.id ? 'nav-active' : ''}
            >
              <n.icon size={19} />
              <span>{n.label}</span>
              {n.id === 'planned' && (
                <small>{entries.filter(e => e.status !== 'watched').length}</small>
              )}
            </button>
          ))}
        </nav>
        <div className="nav-section social-section">СООБЩЕСТВО</div>
        <nav>
          {nav.filter((n) => n.id === 'people' || n.id === 'feed').map((n) => (
            <button
              key={n.id}
              onClick={() => navigate(n.id)}
              className={page === n.id || (n.id === 'people' && page === 'compare') ? 'nav-active' : ''}
            >
              <n.icon size={19} />
              <span>{n.label}</span>
              {n.id === 'people' && chatSnapshot.unread > 0 && <span className="chat-nav-unread" aria-label={'Непрочитанных сообщений: ' + chatSnapshot.unread}>{chatSnapshot.unread > 99 ? '99+' : chatSnapshot.unread}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <nav>
            <button
              onClick={() => navigate('settings')}
              className={page === 'settings' ? 'nav-active' : ''}
            >
              <Settings size={19} />
              Настройки
            </button>
          </nav>
          <button
            className="sidebar-profile"
            onClick={() => (authenticated ? navigate('settings') : setAuth(true))}
          >
            <Avatar profile={me} />
            <div>
              <strong>{me.display_name}</strong>
              <span>{authenticated ? 'Мой профиль' : 'Демо-профиль'}</span>
            </div>
            <ChevronDown size={16} />
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button menu-toggle"
              aria-label="Меню"
              onClick={() => setMobile(true)}
            >
              <Menu size={23} />
            </button>
            <span>{currentLabel}</span>
            {selected && (
              <>
                <span className="muted">/</span>
                {selected.display_name}
              </>
            )}
          </div>
          <div className="top-actions">
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <button className="top-search" onClick={openAdd}>
              <Search size={18} />
              <span>Найти фильм</span>
            </button>
            {!authenticated && (
              <button className="secondary login-btn" onClick={() => setAuth(true)}>
                <LogIn size={16} /> Войти
              </button>
            )}
            <button
              className="top-avatar"
              aria-label="Профиль"
              onClick={() => navigate('settings')}
            >
              <Avatar profile={me} size={35} />
            </button>
          </div>
        </header>
        <main className="content">
          {!authenticated && (
            <div className="demo-banner">
              <Info size={15} />
              <span>
                {superConfigured
                  ? 'Деморежим — войди, чтобы сохранить собственный архив в облаке.'
                  : 'Деморежим — данные сохраняются в этом браузере.'}
              </span>
              <button onClick={() => setAuth(true)}>
                {superConfigured ? 'Войти' : 'Подключить аккаунты'} <span>→</span>
              </button>
            </div>
          )}
          {globalError && (
            <div className="error global-error">
              <span>{globalError}</span>
              <button className="icon-button" onClick={() => setGlobalError('')}>
                <X size={16} />
              </button>
            </div>
          )}
          {!authReady || loading ? (
            <div className="loading">Загрузка коллекции…</div>
          ) : (
            <>
              {page === 'dashboard' && (
                <Dashboard
                  entries={entries}
                  profile={me}
                  onAdd={openAdd}
                  onMovie={setEdit}
                  onFavorite={toggleFavorite}
                  pendingFavorites={pendingFavorites}
                  onLibrary={() => navigate('library')}
                  onRatingSelect={(rating) => navigate('library', rating)}
                />
              )}
              {page === 'library' && (
                <Library
                  key="library"
                  entries={entries.filter(e => e.status === 'watched')}
                  statusScope="watched"
                  title="Моя медиатека"
                  ratingFilter={ratingFilter}
                  onRatingFilterChange={setRatingFilter}
                  onAdd={openAdd}
                  onMovie={setEdit}
                  onFavorite={toggleFavorite}
                  pendingFavorites={pendingFavorites}
                />
              )}
              {page === 'planned' && (
                <Library
                  key="planned"
                  entries={entries.filter(e => e.status !== 'watched')}
                  statusScope="planned"
                  title="Хочу посмотреть"
                  subtitle="Список будущих и текущих просмотров"
                  onAdd={openAdd}
                  onMovie={setEdit}
                  onFavorite={toggleFavorite}
                  pendingFavorites={pendingFavorites}
                />
              )}
              {page === 'tonight' && (
                <WatchPicker key={me.id} ownerId={me.id} entries={entries} authenticated={authenticated}
                  onOpenEntry={setEdit} onWatchlist={() => navigate('planned')}
                  keyboardEnabled={edit === undefined && !read && !auth && !reset} />
              )}
              {page === 'favorites' && (
                <Library
                  key="favorites"
                  entries={entries.filter((e) => e.favorite)}
                  title="Избранное"
                  subtitle="Фильмы и сериалы, которые хочется сохранить"
                  onAdd={openAdd}
                  onMovie={setEdit}
                  onFavorite={toggleFavorite}
                  pendingFavorites={pendingFavorites}
                />
              )}
              {page === 'top' && (
                <TierList key={me.id} entries={entries} onMove={moveTop} />
              )}
              {page === 'reviews' && (
                <Feed key={'reviews:' + me.id} mineOnly me={me} entries={entries} authenticated={authenticated}
                  onPeople={feedPeople} onProfile={feedProfile} onTop={p => feedProfile(p, 'top')}
                  onSettings={() => navigate('settings')} />
              )}
              {page === 'feed' && (
                <Feed key={me.id} me={me} entries={entries} authenticated={authenticated}
                  onPeople={feedPeople} onProfile={feedProfile} onTop={p => feedProfile(p, 'top')}
                  onMyReviews={() => navigate('reviews')} onEntryAdded={onChatEntryAdded}
                  onSettings={() => navigate('settings')} />
              )}
              {page === 'people' && (
                <div className={'people-page' + (peopleTab === 'messages' && chatId && chatSnapshot.dialogs.some(d => d.id === chatId) ? ' people-chat-open' : '')}>
                  <div className="people-page-header">
                    <div className="page-heading"><div><h1>Пользователи</h1></div></div>
                    <div className="people-tabs" aria-label="Разделы сообщества">
                      <button type="button" className={peopleTab === 'community' ? 'people-tab-active' : ''}
                        aria-pressed={peopleTab === 'community'} onClick={() => { setPeopleTab('community'); closePerson() }}>Сообщество</button>
                      {authenticated && <button type="button" className={peopleTab === 'messages' ? 'people-tab-active' : ''}
                        aria-pressed={peopleTab === 'messages'} onClick={() => { setPeopleTab('messages'); closePerson(); refreshChats() }}>
                        Сообщения {chatSnapshot.unread > 0 && <span className="chat-unread">{chatSnapshot.unread > 99 ? '99+' : chatSnapshot.unread}</span>}
                      </button>}
                    </div>
                  </div>
                  {peopleTab === 'community' && authenticated && followError && (
                    <div className="notice follow-load-error" role="alert">
                      {followError} <button className="text-button" type="button" onClick={() => setFollowRefresh(n => n + 1)}>Повторить</button>
                    </div>
                  )}
                  {peopleTab === 'messages' && authenticated ? (
                    <MessagesPane key={chatOwner} snapshot={chatSnapshot} owner={chatOwner} activeId={chatId}
                      entries={entries} onSelect={setChatId} onProfile={openChatProfile}
                      onRefresh={refreshChats} onEntryAdded={onChatEntryAdded} />
                  ) : selected ? (
                    <>
                      <button className="text-button back" onClick={closePerson}>
                        <ChevronLeft size={18} /> Все пользователи
                      </button>
                      <div className="profile-header panel">
                        <Avatar profile={selected} size={65} />
                        <div>
                          <h2>{selected.display_name}</h2>
                          {selected.bio && <p>{selected.bio}</p>}
                        </div>
                        <div className="profile-community-actions">
                          {renderFollow(selected, false)}
                          {authenticated && <button className="secondary" disabled={Boolean(chatBusyId)} onClick={() => void writeTo(selected)}>
                            <MessageCircle size={17} /> {chatBusyId === selected.id ? 'Открытие…' : 'Написать'}
                          </button>}
                          <button className="secondary" onClick={() => chooseCompare(selected)}>
                            <GitCompareArrows size={17} /> Сравнить оценки
                          </button>
                        </div>
                      </div>
                      <div className="segmented profile-view-tabs" aria-label="Коллекция пользователя">
                        <button type="button" className={personView === 'library' ? 'active' : ''}
                          aria-pressed={personView === 'library'} onClick={() => setPersonView('library')}>Медиатека</button>
                        <button type="button" className={personView === 'top' ? 'active' : ''}
                          aria-pressed={personView === 'top'} onClick={() => setPersonView('top')}><Trophy size={16} /> Топ</button>
                        {authenticated && <button type="button" className={personView === 'reviews' ? 'active' : ''}
                          aria-pressed={personView === 'reviews'} onClick={() => setPersonView('reviews')}><BookOpen size={16} /> Рецензии</button>}
                      </div>
                      {personView === 'reviews' ? (
                        <Feed key={selected.id} author={selected} me={me} entries={entries} authenticated={authenticated}
                          onPeople={feedPeople} onProfile={feedProfile} onTop={p => feedProfile(p, 'top')}
                          onSettings={() => navigate('settings')} />
                      ) : personBusy ? (
                        <div className="loading">{personView === 'top' ? 'Загрузка топа…' : 'Загрузка медиатеки…'}</div>
                      ) : personError ? (
                        <div className="panel profile-load-error" role="alert">
                          <span>{personError}</span>
                          <button type="button" className="secondary" onClick={() => void openPerson(selected, personView)}>Повторить</button>
                        </div>
                      ) : personView === 'top' ? (
                        <PublicTierList key={selected.id} entries={otherEntries} onMovie={setRead} />
                      ) : (
                        <Library key={selected.id} entries={otherEntries.filter(e => e.status === 'watched')} statusScope="watched" title="Медиатека"
                          subtitle={stats(otherEntries).watched.length + ' просмотров · Средняя оценка ' + formatRating(stats(otherEntries).average)}
                          onMovie={setRead} readOnly />
                      )}
                    </>
                  ) : (
                    <People profiles={profiles} me={me} onOpen={openPerson} onOpenTop={p => void openPerson(p, 'top')} onCompare={chooseCompare}
                      demo={!authenticated} showHeading={false} renderFollow={authenticated ? renderFollow : undefined} onMessage={authenticated ? writeTo : undefined} messageBusyId={chatBusyId} />
                  )}
                </div>
              )}
              {page === 'compare' &&
                (otherBusy ? (
                  <div className="loading">Загрузка оценок…</div>
                ) : (
                  <Compare
                    profiles={profiles}
                    me={me}
                    entries={entries}
                    other={other}
                    otherEntries={compareEntries}
                    onSelect={chooseCompare}
                  />
                ))}
              {page === 'settings' && (
                <SettingsPage
                  profile={me}
                  authenticated={authenticated}
                  onSave={saveProfile}
                  onAuth={() => setAuth(true)}
                  onLogout={logout}
                  onReset={() => setReset(true)}
                />
              )}
            </>
          )}
          <footer>
            Mnemovel <span>·</span> Личный киноархив
          </footer>
        </main>
      </div>
      {auth && <Auth close={closeAuth} onMessage={setNotice} />}
      {edit !== undefined && (
        <EntryEditor
          key={edit?.id || 'new'}
          initial={edit ?? undefined}
          defaultStatus={defaultStatus}
          onClose={closeEdit}
          onSave={save}
          onDelete={del}
          existing={entries}
          authenticated={authenticated}
        />
      )}
      {read && <ReadEntry entry={read} onClose={closeRead} authenticated={authenticated} />}
      {reset && (
        <Modal title="Сбросить демоданные?" onClose={() => setReset(false)}>
          <p>Все изменения локальной демонстрационной коллекции будут удалены.</p>
          <div className="modal-actions">
            <button className="secondary" onClick={() => setReset(false)}>
              Отмена
            </button>
            <button
              className="danger"
              onClick={() => {
                setGuestEntries(demoEntries)
                setGuestProfile(demoProfile)
                setReset(false)
                setNotice('Демоданные восстановлены.')
              }}
            >
              Сбросить
            </button>
          </div>
        </Modal>
      )}
      {notice && (
        <div className="toast" role="status">
          <div className="toast-dot" /> {notice}
          <button className="icon-button" onClick={() => setNotice('')}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  )
}
