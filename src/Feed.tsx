import { useEffect, useRef, useState } from 'react'
import {
  BookOpen, ChevronDown, Heart, MessageCircle, PenLine, RefreshCw,
  Search, Star, Trash2, Trophy, UsersRound, Film, Lock, Check, UserPlus,
  Bookmark, CalendarDays, Clapperboard, Play, Newspaper,
} from 'lucide-react'
import { Avatar, Modal, Poster, MediaExtras, MediaShareButton, MediaHero } from './components'
import { fetchMediaExtras } from './db'
import {
  addNewsToWatchlist, addComment, COMMENT_PAGE_SIZE, deleteComment, deleteReview, feedError,
  FEED_PAGE_SIZE, fetchComments, fetchFeed, fetchReviewStats, saveReview, setReaction,
} from './feedDb'
import type { FeedComment, FeedMode, FeedPost, FeedItem, NewsPost, ReviewDraft, ReviewStats } from './feedDb'
import type { Entry, Media, Profile } from './types'
import { formatRating, statusForMedia, statusLabels } from './types'

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
})
const reviewPlural = new Intl.PluralRules('ru-RU')
function reviewCountLabel(count: number) {
  const form = reviewPlural.select(count)
  return form === 'one' ? 'рецензия' : form === 'few' ? 'рецензии' : 'рецензий'
}
function dateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormatter.format(date)
}

export function FollowButton({ following, busy, onClick, compact = false }: {
  following: boolean; busy: boolean; onClick: () => void; compact?: boolean
}) {
  const label = following ? 'Отписаться' : 'Подписаться'
  const Icon = following ? Check : UserPlus
  return (
    <button type="button"
      className={'secondary follow-button' + (following ? ' is-following' : '') + (compact ? ' compact' : '')}
      title={label} aria-label={label} aria-pressed={following} disabled={busy} onClick={onClick}>
      <Icon size={17} aria-hidden="true" />
      {!compact && <span>{busy ? 'Подожди…' : following ? 'Ты подписан' : 'Подписаться'}</span>}
    </button>
  )
}

export function ReviewComposer({ entries, existing, onClose, onSaved }: {
  entries: Entry[]; existing?: FeedPost; onClose: () => void; onSaved: () => void
}) {
  const [query, setQuery] = useState('')
  const [media, setMedia] = useState<Media | null>(existing?.media ?? null)
  const [body, setBody] = useState(existing?.body ?? '')
  const [spoiler, setSpoiler] = useState(existing?.spoiler ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [limit, setLimit] = useState(30)
  const candidates = entries.filter(e => e.status === 'watched' &&
    [e.media.title, e.media.year].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!media || !body.trim() || busy) return
    setBusy(true)
    setError('')
    const draft: ReviewDraft = { mediaId: media.id, body, spoiler, reviewId: existing?.id }
    try {
      await saveReview(draft)
      onSaved()
    } catch (e) {
      setError(feedError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={existing ? 'Редактировать рецензию' : 'Написать рецензию'}
      onClose={() => { if (!busy) onClose() }}>
      <form className="form-grid" onSubmit={submit}>
        {!media ? (
          <>
            <p className="muted small">Выбери просмотренный фильм или сериал из своей медиатеки.</p>
            <label className="search-field">
              <Search size={17} />
              <input placeholder="Название или год" aria-label="Поиск просмотренного"
                value={query} onChange={e => { setQuery(e.target.value); setLimit(30) }} />
            </label>
            <div className="review-picker">
              {candidates.slice(0, limit).map(e => (
                <button type="button" className="review-pick" key={e.id}
                  onClick={() => setMedia(e.media)}>
                  <Poster media={e.media} />
                  <span><strong>{e.media.title}</strong>
                    <small>{e.media.year || '—'} · {e.media.type === 'movie' ? 'Фильм' : 'Сериал'}</small></span>
                  <span className="rating-big">{formatRating(e.rating)}</span>
                </button>
              ))}
              {!candidates.length && <p className="muted small">Нет подходящих просмотренных работ.</p>}
              {candidates.length > limit && <button type="button" className="secondary full"
                onClick={() => setLimit(n => n + 30)}>Показать ещё</button>}
            </div>
          </>
        ) : (
          <>
            <div className="selected-media">
              <Poster media={media} />
              <div><h3>{media.title}</h3><p>{media.year || '—'} · {media.type === 'movie' ? 'Фильм' : 'Сериал'}</p></div>
              {!existing && <button type="button" className="text-button" disabled={busy}
                onClick={() => setMedia(null)}>Изменить</button>}
            </div>
            <label>
              Публичная рецензия
              <textarea required rows={7} maxLength={5000} value={body}
                placeholder="Расскажи, что думаешь о фильме…" disabled={busy}
                onChange={e => setBody(e.target.value)} />
            </label>
            <div className="review-editor-meta">
              <label className="check-row">
                <input type="checkbox" checked={spoiler} disabled={busy}
                  onChange={e => setSpoiler(e.target.checked)} />
                Содержит спойлеры
              </label>
              <small className="muted">{body.length}/5000</small>
            </div>
            <p className="muted small">Рецензия появится в ленте подписчиков и в твоём публичном профиле. Личное мнение из медиатеки не публикуется.</p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="secondary" type="button" disabled={busy} onClick={onClose}>Отмена</button>
          <button className="primary" disabled={!media || !body.trim() || busy}>
            {busy ? 'Сохранение…' : existing ? 'Сохранить рецензию' : 'Опубликовать'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function CommentThread({ post, me, onCount, onProfile }: {
  post: FeedItem; me: Profile; onCount: (delta: number) => void; onProfile: (profile: Profile) => void
}) {
  const [comments, setComments] = useState<FeedComment[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<string | null>(null)
  const mounted = useRef(true)
  const request = useRef(0)
  async function load(append = false) {
    const id = ++request.current
    const offset = append ? comments.length : 0
    setLoading(true)
    setError('')
    try {
      const page = await fetchComments(post.id, offset, post.kind === 'news')
      if (!mounted.current || id !== request.current) return
      setComments(prev => append ? [...prev, ...page.filter(c => !prev.some(p => p.id === c.id))] : page)
      setMore(page.length === COMMENT_PAGE_SIZE)
    } catch (e) {
      if (mounted.current && id === request.current) setError(feedError(e))
    } finally {
      if (mounted.current && id === request.current) setLoading(false)
    }
  }
  useEffect(() => {
    mounted.current = true
    void load()
    return () => { mounted.current = false; request.current++ }
  }, [post.id])
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!draft.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await addComment(post.id, draft, post.kind === 'news')
      if (!mounted.current) return
      setDraft('')
      onCount(1)
      await load()
    } catch (error) {
      if (mounted.current) setError(feedError(error))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  async function remove(comment: FeedComment) {
    if (busy) return
    if (confirm !== comment.id) { setConfirm(comment.id); return }
    setBusy(true)
    setError('')
    try {
      await deleteComment(comment.id, post.kind === 'news')
      if (!mounted.current) return
      setConfirm(null)
      onCount(-1)
      await load()
    } catch (e) {
      if (mounted.current) setError(feedError(e))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <section className="feed-comments" aria-label="Комментарии">
      {comments.map(c => (
        <div className="feed-comment" key={c.id}>
          <Avatar profile={c.author} size={32} />
          <div className="feed-comment-body">
            <div className="feed-comment-heading">
              <button className="text-button feed-name" type="button"
                disabled={c.author.id === me.id} onClick={() => onProfile(c.author)}>{c.author.display_name}</button>
              <time className="muted small" dateTime={c.created_at}>{dateLabel(c.created_at)}</time>
              {(c.author.id === me.id || (post.kind !== 'news' && post.author.id === me.id)) &&
                <button type="button" className="text-button comment-remove" disabled={busy}
                  onClick={() => void remove(c)} title="Удалить комментарий"
                  aria-label={confirm === c.id ? 'Подтвердить удаление комментария' : 'Удалить комментарий'}>
                  {confirm === c.id ? 'Удалить?' : <Trash2 size={14} />}
                </button>}
            </div>
            <p>{c.body}</p>
          </div>
        </div>
      ))}
      {loading && <p className="muted small" role="status">Загрузка комментариев…</p>}
      {!loading && !comments.length && !error && <p className="muted small">Пока нет комментариев.</p>}
      {more && <button type="button" className="text-button" disabled={loading || busy}
        onClick={() => void load(true)}>Ещё комментарии <ChevronDown size={15} /></button>}
      {error && <div className="feed-error"><p className="error" role="alert">{error}</p>
        <button className="text-button" type="button" onClick={() => void load()} disabled={busy || loading}>Обновить</button></div>}
      {me.is_public ? (
        <form className="feed-comment-form" onSubmit={submit}>
          <textarea rows={2} maxLength={1500} required value={draft}
            aria-label="Комментарий" placeholder="Написать комментарий…" disabled={busy}
            onChange={e => setDraft(e.target.value)} />
          <button className="primary" disabled={busy || !draft.trim()}>{busy ? '…' : 'Отправить'}</button>
        </form>
      ) : <p className="muted small"><Lock size={13} /> Для комментариев нужен публичный профиль.</p>}
    </section>
  )
}

function MediaDetail({ media, onClose }: { media: Media; onClose: () => void }) {
  return (
    <Modal title={media.title} onClose={onClose} mediaDetails>
      <MediaHero media={media} />
      <MediaExtras key={media.catalog_key} media={media} enabled />
    </Modal>
  )
}

// The existing details endpoint also supplies one wide backdrop. Only request
// it near the viewport, reuse the shared details cache, and fall back to a
// normal poster when the film has no backdrop (or the network is unavailable).
function ReviewBackdrop({ media, onClick }: { media: Media; onClick: () => void }) {
  const cover = useRef<HTMLButtonElement>(null)
  const [backdrop, setBackdrop] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    let started = false
    let observer: IntersectionObserver | undefined
    setBackdrop(null)
    const load = () => {
      if (cancelled || started) return
      started = true
      observer?.disconnect()
      void fetchMediaExtras(media).then(data => {
        const src = data.backdrop
        if (!cancelled && typeof src === 'string' &&
            /^https:\/\/image\.tmdb\.org\/t\/p\/w780\/[A-Za-z0-9_.-]+$/.test(src)) setBackdrop(src)
      }).catch(() => { /* Poster remains available. */ })
    }
    if (cover.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) load()
      }, { rootMargin: '200px 0px' })
      observer.observe(cover.current)
    } else load()
    return () => { cancelled = true; observer?.disconnect() }
  }, [media.catalog_key, media.type])
  return (
    <button ref={cover} type="button" className="review-blog-cover" onClick={onClick}
      aria-label={'Открыть карточку: ' + media.title}>
      {backdrop ? <img className="review-blog-backdrop" src={backdrop}
        alt="" loading="lazy" decoding="async" onError={() => setBackdrop(null)} />
        : <div className="review-blog-cover-fallback"><Poster media={media} /></div>}
    </button>
  )
}

function PostCard({ post, me, onProfile, onTop, onMedia, onEdit, onDeleted, blog = false, onEngagement }: {
  post: FeedPost; me: Profile; onProfile: (p: Profile) => void; onTop: (p: Profile) => void
  onMedia: (m: Media) => void; onEdit: (p: FeedPost) => void; onDeleted: () => void
  blog?: boolean; onEngagement?: () => void
}) {
  const [liked, setLiked] = useState(post.liked)
  const [likes, setLikes] = useState(post.likes)
  const [comments, setComments] = useState(post.comments)
  const [thread, setThread] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const own = post.author.id === me.id
  useEffect(() => { setLiked(post.liked); setLikes(post.likes); setComments(post.comments) }, [post])
  async function react() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await setReaction(post.id, !liked)
      setLiked(result.liked)
      setLikes(result.likes)
      onEngagement?.()
    } catch (e) { setError(feedError(e)) }
    finally { setBusy(false) }
  }
  async function remove() {
    if (!confirm) { setConfirm(true); return }
    setBusy(true)
    setError('')
    try {
      await deleteReview(post.id)
      onDeleted()
    } catch (e) { setError(feedError(e)) }
    finally { setBusy(false) }
  }
  const typeLabel = post.kind === 'review' ? 'Рецензия'
    : post.kind === 'top' ? 'Обновление топа'
      : post.action === 'rated' ? 'Новая оценка' : 'Просмотрено'
  const textAndActions = <>
      {post.kind === 'review' && (post.spoiler && !revealed ? (
        <button className="feed-spoiler" type="button" onClick={() => setRevealed(true)}>
          <Lock size={17} /> Рецензия содержит спойлеры <span>Показать</span>
        </button>
      ) : <p className="feed-review-text">{post.body}</p>)}
      <div className="feed-post-actions">
        <button type="button" className={'feed-action' + (liked ? ' liked' : '')}
          aria-label={liked ? 'Убрать реакцию' : 'Нравится'} aria-pressed={liked}
          disabled={busy} onClick={() => void react()}>
          <Heart size={19} fill={liked ? 'currentColor' : 'none'} /> {likes}
        </button>
        <button type="button" className={'feed-action' + (thread ? ' active' : '')}
          aria-label="Комментарии" aria-expanded={thread} onClick={() => setThread(v => !v)}>
          <MessageCircle size={19} /> {comments}
        </button>
        {own && post.kind === 'review' && <>
          <span className="feed-action-spacer" />
          {blog && post.media && <MediaShareButton media={post.media} />}
          <button type="button" className="feed-action" disabled={busy || !me.is_public}
            onClick={() => onEdit(post)} title="Редактировать рецензию" aria-label="Редактировать рецензию"><PenLine size={17} /></button>
          <button type="button" className="feed-action" disabled={busy} onClick={() => void remove()}
            title="Удалить рецензию" aria-label={confirm ? 'Подтвердить удаление рецензии' : 'Удалить рецензию'}>
            {confirm ? 'Удалить?' : <Trash2 size={17} />}
          </button>
        </>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {thread && <CommentThread key={post.id} post={post} me={me} onProfile={onProfile}
        onCount={delta => { setComments(n => Math.max(0, n + delta)); onEngagement?.() }} />}
  </>
  if (blog && post.kind === 'review') return (
    <article className="panel feed-post review-blog-post">
      {post.media && <ReviewBackdrop key={post.media.catalog_key} media={post.media} onClick={() => onMedia(post.media!)} />}
      <div className="review-blog-content">
        <time className="review-blog-date" dateTime={post.created_at}>
          {new Date(post.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}
        </time>
        {post.media && <div className="review-blog-title-row">
          <div>
            <button type="button" className="review-blog-title" onClick={() => onMedia(post.media!)}>{post.media.title}</button>
            <p className="muted small">{post.media.year || '—'} · {post.media.type === 'movie' ? 'Фильм' : 'Сериал'}</p>
          </div>
          {post.rating !== null && <span className="feed-rating"><Star size={15} fill="currentColor" /> {formatRating(post.rating)}</span>}
        </div>}
        {textAndActions}
      </div>
    </article>
  )
  return (
    <article className="panel feed-post">
      <header className="feed-post-header">
        <button type="button" className="feed-author" onClick={() => onProfile(post.author)} disabled={own}>
          <Avatar profile={post.author} size={42} />
          <span><strong>{post.author.display_name}</strong>
            <time dateTime={post.updated_at}>{dateLabel(post.updated_at)}</time></span>
        </button>
        <span className="feed-kind">{post.kind === 'review' ? <BookOpen size={15} /> :
          post.kind === 'top' ? <Trophy size={15} /> : <Film size={15} />}{typeLabel}</span>
      </header>
      {post.media && (
        <button type="button" className="feed-media" onClick={() => onMedia(post.media!)}>
          <Poster media={post.media} />
          <span className="feed-media-info">
            <strong>{post.media.title}</strong>
            <small>{post.media.year || '—'} · {post.media.type === 'movie' ? 'Фильм' : 'Сериал'}</small>
            {post.rating !== null && <span className="feed-rating"><Star size={15} fill="currentColor" /> {formatRating(post.rating)} / 10</span>}
          </span>
        </button>
      )}
      {post.kind === 'top' && <button className="secondary feed-top" type="button" onClick={() => onTop(post.author)}>
        <Trophy size={20} /> Открыть топ
      </button>}
      {textAndActions}
    </article>
  )
}

const newsLabels = {
  release: 'Премьера', upcoming: 'Скоро', trailer: 'Трейлер', teaser: 'Тизер',
}
function newsDateLabel(value: string) {
  const date = new Date(value + 'T12:00:00Z')
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
  })
}
function NewsCard({ post, me, entries, onProfile, onMedia, onEntryAdded }: {
  post: NewsPost; me: Profile; entries: Entry[]; onProfile: (p: Profile) => void
  onMedia: (m: Media) => void; onEntryAdded?: (entry: Entry) => void
}) {
  const [liked, setLiked] = useState(post.liked)
  const [likes, setLikes] = useState(post.likes)
  const [comments, setComments] = useState(post.comments)
  const [thread, setThread] = useState(false)
  const [reacting, setReacting] = useState(false)
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState<Entry | null>(null)
  const [error, setError] = useState('')
  const [coverFailed, setCoverFailed] = useState(false)
  const busyRef = useRef(false)
  const entry = entries.find(e => e.media_id === post.media.id ||
    e.media.catalog_key === post.source_key || e.media.catalog_key === post.media.catalog_key) ?? added
  const status = entry?.status ?? post.entry_status
  const cover = !coverFailed && typeof post.backdrop === 'string' &&
    /^https:\/\/image\.tmdb\.org\/t\/p\/w780\/[A-Za-z0-9_.-]+$/.test(post.backdrop) ? post.backdrop : null
  const video = typeof post.video_key === 'string' && /^[A-Za-z0-9_-]{11}$/.test(post.video_key)
    && (post.news_type === 'trailer' || post.news_type === 'teaser')
    ? 'https://www.youtube.com/watch?v=' + post.video_key : null
  const Icon = video ? Play : post.news_type === 'upcoming' ? CalendarDays : Clapperboard
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const title = post.news_type === 'release' ? (post.event_date === today ? 'Сегодня премьера «' : 'Премьера «') + post.media.title + '»'
    : post.news_type === 'upcoming' ? 'Предстоящая премьера «' + post.media.title + '»'
      : (post.news_type === 'teaser' ? 'Новый тизер ' : 'Новый трейлер ') + '«' + post.media.title + '»'
  const shareMedia = { ...post.media, catalog_key: post.source_key }
  useEffect(() => {
    setLiked(post.liked); setLikes(post.likes); setComments(post.comments)
    setCoverFailed(false)
  }, [post])
  async function react() {
    if (reacting) return
    setReacting(true); setError('')
    try {
      const result = await setReaction(post.id, !liked, true)
      setLiked(result.liked); setLikes(result.likes)
    } catch (e) { setError(feedError(e)) }
    finally { setReacting(false) }
  }
  async function add() {
    if (busyRef.current || status) return
    busyRef.current = true
    setAdding(true); setError('')
    try {
      const saved = await addNewsToWatchlist(post.id)
      if (!saved || saved.user_id !== me.id) throw new Error('Не удалось подтвердить добавление.')
      setAdded(saved)
      onEntryAdded?.(saved)
    } catch (e) { setError(feedError(e)) }
    finally { busyRef.current = false; setAdding(false) }
  }
  const coverContent = cover ? <img className="review-blog-backdrop" src={cover}
    alt="" loading="lazy" decoding="async" onError={() => setCoverFailed(true)} />
    : <div className="review-blog-cover-fallback"><Poster media={post.media}/></div>
  return <article className="panel feed-post news-post">
    <header className="feed-post-header news-post-header">
      <div className="news-author">
        <img src={import.meta.env.BASE_URL + 'mnemovel-icon.png'} width={42} height={42} alt="" />
        <div><strong>Mnemovel</strong><time dateTime={post.created_at}>{dateLabel(post.created_at)}</time></div>
      </div>
      <span className="feed-kind"><Icon size={15}/>{newsLabels[post.news_type]}</span>
    </header>
    {video ? <a className="review-blog-cover news-cover" href={video} target="_blank" rel="noopener noreferrer"
      aria-label={'Смотреть ' + (post.news_type === 'teaser' ? 'тизер' : 'трейлер') + ': ' + post.media.title}>
      {coverContent}<span className="news-play"><Play size={25} fill="currentColor"/></span>
    </a> : <button type="button" className="review-blog-cover news-cover" onClick={() => onMedia(shareMedia)}
      aria-label={'Открыть карточку: ' + post.media.title}>{coverContent}</button>}
    <div className="news-content">
      <button type="button" className="news-title" onClick={() => onMedia(shareMedia)}>{title}</button>
      <div className="news-meta">
        <span>{post.media.type === 'tv' ? 'Сериал' : 'Фильм'}{post.media.genres.length ? ' · ' + post.media.genres.slice(0,3).join(' · ') : ''}</span>
        <span>{video ? 'Дата публикации видео' : 'Дата премьеры'}: {newsDateLabel(post.event_date)}</span>
        <a href={'https://www.themoviedb.org/' + (post.media.type === 'tv' ? 'tv/' : 'movie/') +
          post.source_key.split(':').at(-1)} target="_blank" rel="noopener noreferrer">Источник: TMDB</a>
      </div>
      {video && <a className="secondary news-video-link" href={video} target="_blank" rel="noopener noreferrer">
        <Play size={16}/> Смотреть {post.news_type === 'teaser' ? 'тизер' : 'трейлер'}</a>}
      <div className="feed-post-actions news-actions">
        <button type="button" className={'feed-action' + (liked ? ' liked' : '')}
          aria-label={liked ? 'Убрать реакцию' : 'Нравится'} aria-pressed={liked}
          disabled={reacting} onClick={() => void react()}><Heart size={19} fill={liked ? 'currentColor' : 'none'}/> {likes}</button>
        <button type="button" className={'feed-action' + (thread ? ' active' : '')}
          aria-label="Комментарии" aria-expanded={thread} onClick={() => setThread(v => !v)}><MessageCircle size={19}/> {comments}</button>
        <MediaShareButton media={shareMedia}/>
        <span className="feed-action-spacer"/>
        <button type="button" className="secondary news-watchlist" disabled={adding || Boolean(status)} onClick={() => void add()}>
          {status ? <Check size={16}/> : <Bookmark size={16}/>}
          {adding ? 'Добавление…' : status ? statusLabels[statusForMedia(post.media.type, status)] : 'Хочу посмотреть'}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {thread && <CommentThread key={post.id} post={post} me={me} onProfile={onProfile}
        onCount={delta => setComments(n => Math.max(0,n+delta))}/>}
    </div>
  </article>
}

export function Feed({ me, entries, authenticated, onPeople, onProfile, onTop, onSettings, author,
  mineOnly = false, onMyReviews, onEntryAdded }: {
  me: Profile; entries: Entry[]; authenticated: boolean; onPeople: () => void
  onProfile: (p: Profile) => void; onTop: (p: Profile) => void; onSettings: () => void
  author?: Profile; mineOnly?: boolean; onMyReviews?: () => void; onEntryAdded?: (entry: Entry) => void
}) {
  const [mode, setMode] = useState<FeedMode>('all')
  const [posts, setPosts] = useState<FeedItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const [composer, setComposer] = useState<FeedPost | 'new' | null>(null)
  const [media, setMedia] = useState<Media | null>(null)
  const [reviewStats, setReviewStats] = useState<ReviewStats | null>(null)
  const [statsVersion, setStatsVersion] = useState(0)
  const request = useRef(0)
  const activeMode = mineOnly ? 'mine' : author ? 'profile' : mode
  const refreshStats = () => setStatsVersion(n => n + 1)
  async function load(append = false) {
    if (!authenticated) return
    const id = ++request.current
    const cursor = append ? posts.at(-1) : undefined
    setLoading(true)
    setError('')
    if (!append) { setPosts([]); setHasMore(false) }
    try {
      const page = await fetchFeed(activeMode, author?.id, cursor)
      if (id !== request.current) return
      setPosts(prev => append ? [...prev, ...page.filter(p => !prev.some(x => x.id === p.id))] : page)
      setHasMore(page.length === FEED_PAGE_SIZE)
    } catch (e) {
      if (id === request.current) setError(feedError(e))
    } finally {
      if (id === request.current) setLoading(false)
    }
  }
  useEffect(() => {
    void load()
    return () => { request.current++ }
  }, [activeMode, author?.id, me.id, authenticated])
  useEffect(() => {
    if (!mineOnly || !authenticated) return
    let cancelled = false
    void fetchReviewStats().then(result => {
      if (!cancelled) setReviewStats(result)
    }).catch(() => { if (!cancelled) setReviewStats(null) })
    return () => { cancelled = true }
  }, [mineOnly, authenticated, me.id, statsVersion])
  function changeMode(next: FeedMode) {
    if (next === mode) return
    request.current++
    setPosts([])
    setLoading(true)
    setError('')
    setHasMore(false)
    setMode(next)
  }
  function saved() {
    setComposer(null)
    if (mineOnly || mode === 'mine') { void load(); refreshStats() }
    else if (onMyReviews) onMyReviews()
    else changeMode('mine')
  }
  if (!authenticated) return <div className="panel feed-empty"><UsersRound size={28} />
    <h3>{mineOnly ? 'Рецензии доступны после входа' : 'Лента доступна после входа'}</h3><button className="secondary" onClick={onSettings}>Войти</button></div>

  return (
    <section className={'feed-page' + (mineOnly ? ' review-blog-page' : '')}>
      {mineOnly && <>
        <div className="page-heading feed-heading review-blog-heading">
          <h1>Мои рецензии</h1>
          <button className="primary" type="button" disabled={!me.is_public}
            onClick={() => setComposer('new')}><PenLine size={17} /> Написать рецензию</button>
        </div>
        <div className="review-blog-author">
          <Avatar profile={me} size={60} />
          <div className="review-blog-author-name">
            <h2>{me.display_name}</h2>
            {reviewStats && <div className="review-blog-stats">
              <span><strong>{reviewStats.reviews}</strong> <span>{reviewCountLabel(reviewStats.reviews)}</span></span>
              <span aria-label={'Отметок «Нравится»: ' + reviewStats.likes}><Heart size={14} aria-hidden="true" /> <strong>{reviewStats.likes}</strong></span>
              <span aria-label={'Комментариев: ' + reviewStats.comments}><MessageCircle size={14} aria-hidden="true" /> <strong>{reviewStats.comments}</strong></span>
            </div>}
          </div>
          <button className="icon-button feed-refresh" type="button" title="Обновить рецензии"
            aria-label="Обновить рецензии" disabled={loading} onClick={() => { void load(); refreshStats() }}><RefreshCw size={18} /></button>
        </div>
        {!me.is_public && <p className="notice">Профиль закрыт. Рецензии видны только тебе. <button type="button"
          className="text-button" onClick={onSettings}>Настройки</button></p>}
      </>}
      {!mineOnly && !author && <>
        <div className="page-heading feed-heading">
          <div><h1>Лента</h1><p>Новости кино, рецензии и активность твоих подписок.</p></div>
          <button className="primary" type="button" disabled={!me.is_public}
            onClick={() => setComposer('new')}><PenLine size={17} /> Написать рецензию</button>
        </div>
        {!me.is_public && <p className="notice">Для публикаций нужен публичный профиль. <button type="button"
          className="text-button" onClick={onSettings}>Настройки</button></p>}
        <div className="feed-toolbar">
          <div className="people-tabs feed-tabs" aria-label="Фильтр ленты">
            {([['all', 'Всё'], ['following', 'Подписки'], ['reviews', 'Рецензии'], ['news', 'Новости']] as const).map(([id, text]) => (
              <button type="button" key={id} className={mode === id ? 'people-tab-active' : ''}
                aria-pressed={mode === id} onClick={() => changeMode(id)}>{text}</button>
            ))}
          </div>
          <button className="icon-button feed-refresh" type="button" title="Обновить ленту"
            aria-label="Обновить ленту" disabled={loading} onClick={() => void load()}><RefreshCw size={18} /></button>
        </div>
      </>}
      {posts.map(post => post.kind === 'news'
        ? <NewsCard key={'news:' + post.id + ':' + post.updated_at} post={post} me={me}
          entries={entries} onProfile={onProfile} onMedia={setMedia} onEntryAdded={onEntryAdded}/>
        : <PostCard post={post} key={post.id + ':' + post.updated_at} me={me}
          blog={mineOnly} onEngagement={mineOnly ? refreshStats : undefined}
          onProfile={onProfile} onTop={onTop} onMedia={setMedia} onEdit={setComposer}
          onDeleted={() => { void load(); if (mineOnly) refreshStats() }} />)}
      {error && <div className="panel feed-load-error"><p className="error" role="alert">{error}</p>
        <button type="button" className="secondary" onClick={() => void load()}>Повторить</button></div>}
      {loading && <p className="loading" role="status">Загрузка…</p>}
      {!loading && !error && !posts.length && (
        <div className="panel feed-empty">
          {activeMode === 'news' || activeMode === 'all' ? <Newspaper size={32}/> : activeMode === 'following' ? <UsersRound size={32} /> : <BookOpen size={32} />}
          <h3>{activeMode === 'mine' ? 'У тебя пока нет рецензий' : activeMode === 'profile'
            ? 'Пока нет рецензий' : activeMode === 'reviews' ? 'В подписках пока нет рецензий' : activeMode === 'news' ? 'Пока нет новых событий' : 'В ленте пока тихо'}</h3>
          {activeMode === 'following' || activeMode === 'reviews' || activeMode === 'all' ? <>
            <p className="muted">Подпишись на интересных пользователей. Здесь появятся их новые публикации.</p>
            <button type="button" className="secondary" onClick={onPeople}><UsersRound size={17} /> Найти пользователей</button>
          </> : activeMode === 'mine' && me.is_public ? <button className="secondary" type="button"
            onClick={() => setComposer('new')}><PenLine size={17} /> Написать рецензию</button> : null}
        </div>
      )}
      {hasMore && !loading && !error && <button type="button" className="secondary feed-more"
        onClick={() => void load(true)}>Показать ещё <ChevronDown size={16} /></button>}
      {composer && <ReviewComposer key={composer === 'new' ? 'new' : composer.id}
        entries={entries} existing={composer === 'new' ? undefined : composer}
        onClose={() => setComposer(null)} onSaved={saved} />}
      {media && <MediaDetail media={media} onClose={() => setMedia(null)} />}
    </section>
  )
}
