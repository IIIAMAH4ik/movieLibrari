import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bookmark, Check, CheckCheck, Film, MessageCircle, MoreHorizontal, Search, Send, Star, X } from 'lucide-react'
import { Avatar, Modal, Poster, MediaExtras } from './components'
import { resolveCatalogMedia, searchCatalog, searchTmdb } from './db'
import type { Entry, Media, Profile } from './types'
import { formatRating } from './types'
import {
  addChatFilm, chatError, CHAT_PAGE_SIZE, fetchChatInbox, fetchChatMessages,
  markChatRead, sendChatMessage, setChatBlock, subscribeToChat,
} from './chatDb'
import type { ChatDialog, ChatMessage, ChatSnapshot } from './chatDb'

export function emptyChatSnapshot(owner: string): ChatSnapshot {
  return { owner, dialogs: [], unread: 0, loading: Boolean(owner), error: '' }
}

// Kept mounted across navigation so the unread badge updates outside the messenger too.
export function ChatSync({ owner, refreshKey, onChange }: {
  owner: string
  refreshKey: number
  onChange: (snapshot: ChatSnapshot) => void
}) {
  const refresh = useRef<() => void>(() => {})
  useEffect(() => {
    let disposed = false, running = false, queued = false
    let latest = emptyChatSnapshot(owner)
    let debounce: ReturnType<typeof setTimeout> | undefined
    onChange(latest)
    if (!owner) return

    async function load() {
      if (disposed) return
      if (running) { queued = true; return }
      running = true
      try {
        const data = await fetchChatInbox()
        latest = { ...data, owner, loading: false, error: '' }
      } catch (error) {
        latest = { ...latest, loading: false, error: chatError(error) }
      } finally {
        running = false
        if (!disposed) {
          onChange(latest)
          if (queued) { queued = false; void load() }
        }
      }
    }

    function schedule() {
      if (disposed) return
      clearTimeout(debounce)
      debounce = setTimeout(() => void load(), 160)
    }
    refresh.current = schedule
    let unsubscribe = () => {}
    try { unsubscribe = subscribeToChat(owner, schedule) } catch { /* polling remains available */ }
    void load()
    // Recovery after sleep, WebSocket loss, or an inactive tab.
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') schedule()
    }, 20000)
    const onVisible = () => { if (document.visibilityState === 'visible') schedule() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', schedule)
    return () => {
      disposed = true
      refresh.current = () => {}
      clearTimeout(debounce)
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', schedule)
      unsubscribe()
    }
  }, [owner, onChange])
  useEffect(() => { refresh.current() }, [refreshKey])
  return null
}

function time(value: string) {
  return new Date(value).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}
function day(value: string) {
  return new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}
function listTime(value: string | null) {
  if (!value) return ''
  const d = new Date(value), now = new Date()
  if (d.toDateString() === now.toDateString()) return time(value)
  const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1)
  return d.toDateString() === yesterday.toDateString()
    ? 'Вчера' : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
}
export function dialogPreview(dialog: ChatDialog, owner: string) {
  const text = dialog.last_body || (dialog.last_kind === 'media'
    ? dialog.last_media_title || 'Фильм' : 'Начни разговор')
  return (dialog.last_sender_id === owner ? 'Вы: ' : '') + text
}
export function mergeChatMessages(old: ChatMessage[], fresh: ChatMessage[]) {
  const map = new Map<number, ChatMessage>()
  for (const m of [...old, ...fresh]) map.set(m.id, m)
  return [...map.values()].sort((a, b) => a.id - b.id)
}

function FilmPicker({ entries, onPick, onClose }: {
  entries: Entry[]
  onPick: (film: Media) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Media[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; request.current++ } }, [])
  const term = query.trim().toLocaleLowerCase('ru')
  const own = entries.filter(e => e.media.title.toLocaleLowerCase('ru').includes(term)).map(e => e.media)
  const seen = new Set<string>()
  const films = [...own, ...results].filter(m => {
    if (seen.has(m.catalog_key)) return false
    seen.add(m.catalog_key); return true
  }).slice(0, 80)

  async function search(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !query.trim()) return
    const token = ++request.current
    setBusy(true); setError('')
    const [local, remote] = await Promise.allSettled([searchCatalog(query), searchTmdb(query)])
    if (!alive.current || request.current !== token) return
    setResults([...(local.status === 'fulfilled' ? local.value : []),
      ...(remote.status === 'fulfilled' ? remote.value : [])])
    if (local.status === 'rejected' && remote.status === 'rejected')
      setError('Поиск недоступен. Можно выбрать фильм из своей медиатеки.')
    else if (remote.status === 'rejected') setError('Внешний поиск недоступен. Показан локальный каталог.')
    setBusy(false)
  }

  async function choose(media: Media) {
    if (busy) return
    setBusy(true); setError('')
    try {
      const canonical = media.id.startsWith('tmdb:') ? await resolveCatalogMedia(media) : media
      if (alive.current) onPick(canonical)
    } catch (err) {
      if (alive.current) setError(chatError(err))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return (
    <Modal title="Отправить фильм или сериал" onClose={onClose} wide>
      <form className="search-row" onSubmit={search}>
        <label className="search-field">
          <Search size={18} />
          <input autoFocus value={query} maxLength={120} onChange={e => {
            setQuery(e.target.value); setResults([])
          }} placeholder="Название фильма или сериала" disabled={busy} />
        </label>
        <button type="submit" className="primary" disabled={busy || !query.trim()}>Найти</button>
      </form>
      <p className="muted small">Вместе с фильмом будет отправлена твоя оценка, если она есть.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="chat-film-results">
        {films.map(film => (
          <button className="chat-film-result" key={film.catalog_key} disabled={busy} onClick={() => void choose(film)}>
            <Poster media={film} />
            <span><strong>{film.title}</strong><small>{film.year || '—'} · {film.type === 'tv' ? 'Сериал' : 'Фильм'}</small></span>
            <Check size={16} />
          </button>
        ))}
        {!films.length && <p className="muted">{busy ? 'Поиск…' : 'Найди фильм в общем каталоге.'}</p>}
      </div>
    </Modal>
  )
}

function SharedFilm({ message, entries, onAdd, onDetails }: {
  message: ChatMessage
  entries: Entry[]
  onAdd: (id: number) => Promise<void>
  onDetails: (media: Media) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const film = message.media
  if (!film) return <p className="muted">Карточка фильма недоступна.</p>
  const exists = entries.some(e => e.media_id === film.id || e.media.catalog_key === film.catalog_key)
  async function add() {
    if (busy || exists) return
    setBusy(true); setError('')
    try { await onAdd(message.id) }
    catch (err) { setError(chatError(err)) }
    finally { setBusy(false) }
  }
  return (
    <div className="chat-shared-film">
      <button className="chat-shared-cover" onClick={() => onDetails(film)} aria-label={'Открыть: ' + film.title}>
        <Poster media={film} />
      </button>
      <div className="chat-shared-info">
        <button className="chat-film-title" onClick={() => onDetails(film)}>{film.title}</button>
        <span className="muted small">{film.year || '—'} · {film.type === 'tv' ? 'Сериал' : 'Фильм'}</span>
        {message.shared_rating !== null && (
          <span className="chat-shared-rating" title="Оценка отправителя на момент отправки">
            <Star size={15} fill="currentColor" /> {formatRating(message.shared_rating)}
          </span>
        )}
        <button className="secondary chat-add-film" disabled={busy || exists} onClick={() => void add()}>
          {exists ? <Check size={15} /> : <Bookmark size={15} />}
          {busy ? 'Добавление…' : exists ? 'В медиатеке' : 'Хочу посмотреть'}
        </button>
        {error && <span className="error small" role="alert">{error}</span>}
      </div>
    </div>
  )
}

function Conversation({ owner, dialog, entries, onBack, onProfile, onRefresh, onEntryAdded }: {
  owner: string
  dialog: ChatDialog
  entries: Entry[]
  onBack: () => void
  onProfile: (p: Profile) => void
  onRefresh: () => void
  onEntryAdded: (entry: Entry) => void
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [older, setOlder] = useState(false)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [body, setBody] = useState('')
  const [attachment, setAttachment] = useState<Media | null>(null)
  const [picker, setPicker] = useState(false)
  const [details, setDetails] = useState<Media | null>(null)
  const [sending, setSending] = useState(false)
  const [menu, setMenu] = useState(false)
  const [blocking, setBlocking] = useState(false)
  const [nearBottom, setNearBottom] = useState(true)
  const scroll = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const request = useRef(0)
  const sent = useRef(false)
  const marking = useRef(0)
  const first = useRef(true)
  const jumpToBottom = useRef(true)
  const restoreScroll = useRef<{ height: number; top: number } | null>(null)
  const retry = useRef<{ body: string; mediaId: string | null; clientId: string } | null>(null)
  const messageRef = useRef<ChatMessage[]>([])
  const refreshRef = useRef(onRefresh)
  refreshRef.current = onRefresh

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; request.current++ }
  }, [])

  async function loadLatest() {
    const token = ++request.current
    try {
      const page = await fetchChatMessages(dialog.id)
      if (!alive.current || request.current !== token) return
      const current = messageRef.current
      // If a long offline period exceeded a whole page, don't hide the gap.
      const overlap = current.length && page.some(m => m.id === current[current.length - 1].id)
      const disjoint = current.length && page.length === CHAT_PAGE_SIZE
        && page[0].id > current[current.length - 1].id && !overlap
      const fresh = disjoint || first.current ? page : mergeChatMessages(current, page)
      if (disjoint || first.current) setMore(page.length === CHAT_PAGE_SIZE)
      if (first.current || nearBottom || sent.current) jumpToBottom.current = true
      first.current = false
      messageRef.current = fresh
      setMessages(fresh); setError('')
    } catch (err) {
      if (alive.current && request.current === token) setError(chatError(err))
    } finally {
      if (alive.current && request.current === token) setLoading(false)
    }
  }

  useEffect(() => { void loadLatest() }, [dialog.id, dialog.last_message_id])

  useEffect(() => {
    const node = scroll.current
    if (!node) return
    if (restoreScroll.current) {
      node.scrollTop = restoreScroll.current.top + node.scrollHeight - restoreScroll.current.height
      restoreScroll.current = null
    } else if (jumpToBottom.current) {
      node.scrollTop = node.scrollHeight
      jumpToBottom.current = false
      setNearBottom(true)
    }
  }, [messages])

  function checkRead() {
    if (document.visibilityState !== 'visible' || !nearBottom || !messages.length) return
    const latest = messages[messages.length - 1].id
    if (latest <= dialog.my_read_id || latest <= marking.current) return
    marking.current = latest
    void markChatRead(dialog.id, latest).then(() => {
      if (alive.current) refreshRef.current()
    }).catch(() => { if (marking.current === latest) marking.current = 0 })
  }
  useEffect(() => {
    checkRead()
    document.addEventListener('visibilitychange', checkRead)
    window.addEventListener('online', checkRead)
    return () => {
      document.removeEventListener('visibilitychange', checkRead)
      window.removeEventListener('online', checkRead)
    }
  }, [messages, nearBottom, dialog.my_read_id])

  async function loadOlder() {
    if (older || !messages.length) return
    setOlder(true); setError('')
    try {
      const page = await fetchChatMessages(dialog.id, messages[0].id)
      if (!alive.current) return
      const node = scroll.current
      if (node) restoreScroll.current = { height: node.scrollHeight, top: node.scrollTop }
      const merged = mergeChatMessages(messageRef.current, page)
      messageRef.current = merged; setMessages(merged); setMore(page.length === CHAT_PAGE_SIZE)
    } catch (err) {
      if (alive.current) setError(chatError(err))
    } finally {
      if (alive.current) setOlder(false)
    }
  }

  async function send(event?: React.FormEvent) {
    event?.preventDefault()
    const text = body.trim(), mediaId = attachment?.id ?? null
    if (sent.current || !dialog.can_send || (!text && !mediaId)) return
    if (text.length > 2000) { setError('Сообщение не должно превышать 2000 символов.'); return }
    const prior = retry.current
    const clientId = prior?.body === text && prior.mediaId === mediaId ? prior.clientId : crypto.randomUUID()
    retry.current = { body: text, mediaId, clientId }
    sent.current = true; setSending(true); setError('')
    try {
      await sendChatMessage(dialog.id, clientId, text, mediaId)
      if (alive.current) {
        setBody(''); setAttachment(null); retry.current = null
        jumpToBottom.current = true
        await loadLatest()
      }
      refreshRef.current()
    } catch (err) {
      if (alive.current) setError(chatError(err))
    } finally {
      sent.current = false
      if (alive.current) setSending(false)
    }
  }

  async function changeBlock() {
    if (blocking) return
    setMenu(false); setBlocking(true); setError('')
    try { await setChatBlock(dialog.id, !dialog.blocked_by_me); refreshRef.current() }
    catch (err) { if (alive.current) setError(chatError(err)) }
    finally { if (alive.current) setBlocking(false) }
  }

  async function addFilm(id: number) {
    const e = await addChatFilm(id)
    onEntryAdded(e)
  }

  return (
    <section className="chat-conversation" aria-label={'Диалог с ' + dialog.peer.display_name}>
      <header className="chat-header">
        <button className="icon-button chat-back" onClick={onBack} aria-label="К диалогам"><ArrowLeft size={20} /></button>
        <Avatar profile={dialog.peer} size={39} />
        <div className="chat-user-name"><strong>{dialog.peer.display_name}</strong></div>
        {dialog.peer.is_public && (
          <button className="secondary chat-open-profile" onClick={() => onProfile(dialog.peer)}>Открыть профиль</button>
        )}
        <div className="chat-menu-wrap">
          <button className="icon-button" aria-label="Действия с диалогом" aria-expanded={menu}
            onClick={() => setMenu(v => !v)} disabled={blocking}><MoreHorizontal size={21} /></button>
          {menu && <div className="chat-menu">
            <button type="button" onClick={() => void changeBlock()}>
              {dialog.blocked_by_me ? 'Разблокировать пользователя' : 'Заблокировать пользователя'}
            </button>
          </div>}
        </div>
      </header>
      <div className="chat-history" ref={scroll} onScroll={() => {
        const node = scroll.current
        if (node) setNearBottom(node.scrollHeight - node.scrollTop - node.clientHeight < 80)
      }} aria-label="История сообщений">
        {loading && <div className="chat-empty muted">Загрузка сообщений…</div>}
        {!loading && !messages.length && !error && <div className="chat-empty"><MessageCircle size={30} /><span>Начни разговор</span></div>}
        {more && <button className="text-button chat-older" disabled={older} onClick={() => void loadOlder()}>
          {older ? 'Загрузка…' : 'Загрузить предыдущие сообщения'}
        </button>}
        {messages.map((message, i) => {
          const mine = message.sender_id === owner
          const date = day(message.created_at)
          return (
            <div className="chat-message-group" key={message.id}>
              {(i === 0 || day(messages[i - 1].created_at) !== date) && <div className="chat-date">{date}</div>}
              <div className={'chat-message-row' + (mine ? ' chat-mine' : '')}>
                {!mine && <Avatar profile={dialog.peer} size={29} />}
                <div className="chat-message-bubble">
                  {message.body && <div className="chat-message-text">{message.body}</div>}
                  {message.kind === 'media' && <SharedFilm message={message} entries={entries} onAdd={addFilm} onDetails={setDetails} />}
                  <div className="chat-message-time">
                    <time dateTime={message.created_at}>{time(message.created_at)}</time>
                    {mine && (message.id <= dialog.peer_read_id
                      ? <CheckCheck size={15} aria-label="Прочитано" />
                      : <Check size={15} aria-label="Отправлено" />)}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {error && <div className="chat-error"><span role="alert">{error}</span>
        <button className="text-button" onClick={() => void loadLatest()}>Обновить</button></div>}
      {dialog.can_send ? (
        <form className="chat-composer" onSubmit={send}>
          {attachment && <div className="chat-attachment">
            <Poster media={attachment} />
            <div><strong>{attachment.title}</strong><small>Карточка фильма и твоя оценка</small></div>
            <button type="button" className="icon-button" disabled={sending} onClick={() => setAttachment(null)} aria-label="Убрать фильм"><X size={18} /></button>
          </div>}
          <div className="chat-compose-row">
            <button type="button" className="secondary chat-film-button" title="Отправить фильм" aria-label="Выбрать фильм"
              disabled={sending} onClick={() => setPicker(true)}><Film size={21} /></button>
            <textarea aria-label="Сообщение" rows={1} maxLength={2000} value={body}
              disabled={sending} placeholder="Написать сообщение..." onChange={e => setBody(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                  e.preventDefault(); void send()
                }
              }} />
            <button className="primary chat-send" type="submit" aria-label="Отправить сообщение"
              disabled={sending || (!body.trim() && !attachment)}><Send size={19} /></button>
          </div>
        </form>
      ) : <div className="chat-composer chat-blocked">
        {dialog.blocked_by_me ? 'Пользователь заблокирован.' : 'Отправка сообщений недоступна.'}
        {dialog.blocked_by_me && <button className="text-button" disabled={blocking} onClick={() => void changeBlock()}>Разблокировать</button>}
      </div>}
      {picker && <FilmPicker entries={entries} onPick={film => { setAttachment(film); setPicker(false) }} onClose={() => setPicker(false)} />}
      {details && <Modal title={details.title} onClose={() => setDetails(null)} mediaDetails>
        <div className="selected-media"><Poster media={details} /><div>
          <h3>{details.title}</h3><p>{details.year || '—'} · {details.type === 'tv' ? 'Сериал' : 'Фильм'}</p>
          <p>{details.genres.join(' · ')}</p><p>{details.creator}</p></div></div>
        <p>{details.overview || 'Описание отсутствует.'}</p>
        <MediaExtras key={details.catalog_key} media={details} enabled />
      </Modal>}
    </section>
  )
}

export function MessagesPane({ snapshot, owner, activeId, entries, onSelect, onProfile, onRefresh, onEntryAdded }: {
  snapshot: ChatSnapshot
  owner: string
  activeId: string | null
  entries: Entry[]
  onSelect: (id: string | null) => void
  onProfile: (p: Profile) => void
  onRefresh: () => void
  onEntryAdded: (entry: Entry) => void
}) {
  const [query, setQuery] = useState('')
  const active = snapshot.dialogs.find(d => d.id === activeId)
  const filtered = snapshot.dialogs.filter(d => d.peer.display_name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')))
  return (
    <div className={'chat-workspace' + (active ? ' chat-open' : '')}>
      <section className="chat-dialogs" aria-label="Диалоги">
        <div className="chat-search"><label className="search-field"><Search size={17} />
          <input aria-label="Найти диалог" placeholder="Найти диалог" value={query} onChange={e => setQuery(e.target.value)} />
        </label></div>
        {snapshot.error && <div className="chat-inbox-error"><p className="error" role="alert">{snapshot.error}</p>
          <button className="secondary" onClick={onRefresh}>Повторить</button></div>}
        <div className="chat-dialog-list">
          {filtered.map(dialog => (
            <button key={dialog.id} className={'chat-dialog' + (dialog.id === activeId ? ' chat-dialog-active' : '')}
              onClick={() => onSelect(dialog.id)} aria-label={'Диалог: ' + dialog.peer.display_name}>
              <Avatar profile={dialog.peer} size={44} />
              <span className="chat-dialog-content">
                <span className="chat-dialog-line"><strong>{dialog.peer.display_name}</strong><small>{listTime(dialog.last_message_at)}</small></span>
                <span className="chat-dialog-line"><span className="chat-dialog-preview">{dialogPreview(dialog, owner)}</span>
                  {dialog.unread_count > 0 && <span className="chat-unread">{dialog.unread_count > 99 ? '99+' : dialog.unread_count}</span>}
                </span>
              </span>
            </button>
          ))}
          {!filtered.length && !snapshot.error && <div className="chat-dialog-empty muted">
            {snapshot.loading ? 'Загрузка диалогов…' : query ? 'Ничего не найдено.' : 'Открой сообщество и напиши пользователю.'}
          </div>}
        </div>
      </section>
      {active ? <Conversation key={owner + ':' + active.id} owner={owner} dialog={active} entries={entries}
        onBack={() => onSelect(null)} onProfile={onProfile} onRefresh={onRefresh} onEntryAdded={onEntryAdded} />
        : <section className="chat-conversation chat-placeholder"><div className="chat-empty"><MessageCircle size={35} />
          <span>{activeId && snapshot.loading ? 'Открытие диалога…' : 'Выбери диалог'}</span></div></section>}
    </div>
  )
}
