import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Film,
  Star,
  Clock,
  Heart,
  Plus,
  Search,
  X,
  ChevronRight,
  Trash2,
  MonitorPlay,
  Forward,
  Check,
  Copy,
  MessageCircle,
  Trophy,
  LibraryBig,
  GitCompareArrows,
} from 'lucide-react'
import type { Entry, EntryFields, EntryChanges, Media, MediaType, Profile, Status } from './types'
import { formatRating, statusForMedia, statusLabels, today, round } from './types'
import { demoMedia } from './demo'
import { searchCatalog, searchTmdb, resolveCatalogMedia, downloadAvatar } from './db'
import { MediaExtras } from './MediaExtras'
export { MediaExtras } from './MediaExtras'

const localPosters = new Set([
  '1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg',
  '3xnWaLQjelJDDF7LT1WBo6f4BRe.jpg',
  '49WJfeN0moxb9IPfGn8AIqMGskD.jpg',
  '63N9uy8nd9j7Eog2axPQ8lbr3Wj.jpg',
  '9cqNxx0GxF0bflZmeSMuL5tnGzr.jpg',
  '9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg',
  'bdN3gXuIZYaJP7ftKK2sU0nPtEA.jpg',
  'd5NXSklXo0qyIYkgV94XAgMIckC.jpg',
  'd5iIlFn5s0ImszYzBPb8JPIfbXD.jpg',
  'gEU2QniE6E77NI6lCU6MxlNBvIx.jpg',
  'gajva2L0rPYkEWjzgFlBXCAVBE5.jpg',
  'pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
  'ptpr0kGAckfQkJeJIt8st5dglvd.jpg',
  'qJ2tW6WMUDux911r6m7haRef0WH.jpg',
])
export function Poster({ media, className = '' }: { media: Media; className?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [media.poster])
  const file = media.poster?.split('/').pop()
  const source =
    media.poster?.startsWith('https://image.tmdb.org/t/p/') && file && localPosters.has(file)
      ? import.meta.env.BASE_URL + 'posters/' + file
      : media.poster
  return (
    <div className={'poster ' + className}>
      {source && !failed ? (
        <img src={source} alt={media.title} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <div className="poster-fallback">
          <Film size={28} />
          <span>{media.title}</span>
        </div>
      )}
    </div>
  )
}

export function Avatar({
  profile, size = 36, previewUrl,
}: {
  profile: Profile
  size?: number
  previewUrl?: string | null
}) {
  const path = profile.avatar_path
  const [downloaded, setDownloaded] = useState<{ path: string; url: string } | null>(null)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  useEffect(() => {
    setDownloaded(null)
    if (!path || previewUrl !== undefined) return
    let cancelled = false
    let objectUrl: string | undefined
    downloadAvatar(path)
      .then(blob => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setDownloaded({ path, url: objectUrl })
      })
      .catch(() => { /* Missing or private image: show initials. */ })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, previewUrl])

  const source = previewUrl !== undefined
    ? previewUrl
    : downloaded?.path === path ? downloaded?.url : null
  const initials = (profile.display_name.trim() || 'К').slice(0, 2).toUpperCase()
  return (
    <div className="avatar" style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {source && failedUrl !== source ? (
        <img src={source} alt="" onError={() => setFailedUrl(source)} />
      ) : initials}
    </div>
  )
}

// Share public TMDB pages, never CineStats user data or an API URL.
export function tmdbShareLink(media: Pick<Media, 'catalog_key' | 'type' | 'title'>) {
  const match = /^tmdb:(movie|tv):([1-9][0-9]{0,11})$/.exec(media.catalog_key)
  if (match && match[1] === media.type) {
    return {
      url: `https://www.themoviedb.org/${match[1]}/${match[2]}?language=ru-RU`,
      exact: true,
    }
  }

  // No guessing at a movie ID: an unlinked record can only share a search URL.
  const url = new URL('https://www.themoviedb.org/search')
  url.searchParams.set('query', media.title)
  url.searchParams.set('language', 'ru-RU')
  return { url: url.href, exact: false }
}

export function MediaShareButton({ media }: { media: Media }) {
  const [copied, setCopied] = useState(false)
  const [showLink, setShowLink] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const link = tmdbShareLink(media)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2400)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
      setCopyFailed(false)
      setShowLink(false)
    } catch {
      // Clipboard permission can be denied. Keep the link accessible manually.
      setCopyFailed(true)
      setShowLink(true)
    }
  }

  function share() {
    if (link.exact) void copy()
    else {
      setCopyFailed(false)
      setShowLink(true)
    }
  }

  return (
    <div className="media-share-control">
      <button
        type="button"
        className={'media-share-button' + (copied ? ' media-share-button--copied' : '')}
        title={copied ? 'Ссылка скопирована' : 'Поделиться'}
        aria-label={`Поделиться: ${media.title}`}
        onClick={share}
      >
        {copied ? <Check size={17} /> : <Forward size={19} />}
      </button>
      {copied && (
        <span className="media-share-feedback" role="status">
          Ссылка скопирована
        </span>
      )}
      {showLink && createPortal(
        <Modal title="Поделиться" onClose={() => setShowLink(false)}>
          <div className="form-grid">
            {!link.exact && (
              <p className="muted small">У этой записи нет TMDB ID. Ссылка ведёт на поиск по названию в TMDB.</p>
            )}
            {copyFailed && (
              <p className="notice">Автоматическое копирование недоступно. Можно скопировать ссылку вручную.</p>
            )}
            <label>
              Ссылка на TMDB
              <input
                aria-label="Ссылка на TMDB"
                value={link.url}
                readOnly
                autoFocus
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <div className="modal-actions">
              <a className="secondary media-share-open" href={link.url} target="_blank" rel="noopener noreferrer">
                Открыть TMDB
              </a>
              <button type="button" className="primary" onClick={() => void copy()}>
                <Copy size={16} /> Скопировать
              </button>
            </div>
          </div>
        </Modal>,
        document.body
      )}
    </div>
  )
}

export function MovieCard({
  entry,
  onClick,
  readOnly = false,
  onFavorite,
  pendingFavorite,
}: {
  entry: Entry
  onClick: () => void
  readOnly?: boolean
  onFavorite?: (entry: Entry) => void
  pendingFavorite?: boolean
}) {
  const canFavorite = !readOnly && Boolean(onFavorite)
  const favorite = pendingFavorite ?? entry.favorite
  const savingFavorite = canFavorite && pendingFavorite !== undefined

  return (
    <article className="movie-card-frame">
      <button
        type="button"
        className="movie-card"
        onClick={onClick}
        disabled={savingFavorite}
        aria-label={(readOnly ? 'Открыть ' : 'Изменить ') + entry.media.title}
      >
        <div className="movie-image">
          <Poster media={entry.media} />
          {entry.rating !== null && (
            <div className="rating-pill">
              <Star size={12} fill="currentColor" />
              {formatRating(entry.rating)}
            </div>
          )}
          {!canFavorite && entry.favorite && (
            <div className="favorite-pill" aria-label="В избранном">
              <Heart size={13} fill="currentColor" />
            </div>
          )}
        </div>
        <strong title={entry.media.title}>{entry.media.title}</strong>
        <div className="movie-meta">
          {entry.media.year || '—'} <span>·</span> {entry.media.type === 'movie' ? 'Фильм' : 'Сериал'}
        </div>
      </button>
      {canFavorite && (
        <button
          type="button"
          className="movie-favorite-button"
          aria-label={'Избранное: ' + entry.media.title}
          aria-pressed={favorite}
          aria-busy={savingFavorite}
          title={favorite ? 'Убрать из избранного' : 'В избранное'}
          disabled={savingFavorite}
          onClick={(event) => {
            event.stopPropagation()
            if (!savingFavorite) onFavorite?.(entry)
          }}
        >
          <Heart size={16} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
      )}
      <div className="movie-share-layer">
        <MediaShareButton media={entry.media} />
      </div>
    </article>
  )
}

export function Empty({
  title,
  description,
  action,
  onAction,
}: {
  title: string
  description?: string
  action?: string
  onAction?: () => void
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Film size={26} />
      </div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && (
        <button className="primary" onClick={onAction}>
          <Plus size={16} />
          {action}
        </button>
      )}
    </div>
  )
}

export function stats(entries: Entry[]) {
  const watched = entries.filter((e) => e.status === 'watched')
  const rated = watched.filter(e => ratingBucket(e.rating) !== null)
  return {
    movies: watched.filter((e) => e.media.type === 'movie').length,
    series: watched.filter((e) => e.media.type === 'tv').length,
    average: rated.length ? round(rated.reduce((a, e) => a + e.rating!, 0) / rated.length) : null,
    hours: Math.round(
      watched
        .filter((e) => e.media.type === 'movie')
        .reduce((a, e) => a + (e.media.runtime ?? 0), 0) / 60
    ),
    watched,
    rated,
  }
}
const tooltipStyle = {
  background: 'var(--tooltip-bg)',
  border: '1px solid var(--line-strong)',
  borderRadius: 10,
  color: 'var(--text)',
  fontSize: 12,
}

const RATING_SCORES = Array.from({ length: 10 }, (_, i) => i + 1)

// Chart and library share the same 1–10 categories. Leave unrated and legacy
// out-of-range scores out of the distribution, without changing stored data.
function ratingBucket(rating: number | null): number | null {
  return rating === null || !Number.isFinite(rating) || rating < 1 || rating > 10
    ? null : Math.round(rating)
}

function RatingChartOutline({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
}: {
  x?: number
  y?: number
  width?: number
  height?: number
}) {
  const gradientId = `rating-hover-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const inset = Math.max(2, width * 0.045)
  if (!Number.isFinite(x + y + width + height) || width <= inset * 2 || height <= 4) return null

  // Recharts supplies the category band, centered on the bar and its axis tick.
  const center = x + width / 2
  const halfWidth = width / 2 - inset
  const left = center - halfWidth
  const right = center + halfWidth
  const top = y + 2
  const bottom = y + height
  const radius = Math.min(6, halfWidth, (bottom - top) / 2)

  // An open-bottom path with equal side margins and a vertical fade.
  const path = [
    `M ${left} ${bottom}`,
    `V ${top + radius}`,
    `Q ${left} ${top} ${left + radius} ${top}`,
    `H ${right - radius}`,
    `Q ${right} ${top} ${right} ${top + radius}`,
    `V ${bottom}`,
  ].join(' ')

  return (
    <g pointerEvents="none" aria-hidden="true">
      <defs>
        <linearGradient
          id={gradientId}
          gradientUnits="userSpaceOnUse"
          x1={center}
          y1={top}
          x2={center}
          y2={bottom}
        >
          <stop offset="0%" stopColor="var(--chart-hover)" stopOpacity={1} />
          <stop offset="55%" stopColor="var(--chart-hover)" stopOpacity={0.5} />
          <stop offset="100%" stopColor="var(--chart-hover)" stopOpacity={0.05} />
        </linearGradient>
      </defs>
      <path
        className="rating-chart-outline"
        d={path}
        fill="none"
        stroke={`url(#${gradientId})`}
        strokeWidth={1.5}
      />
    </g>
  )
}

function RatingAxisTick({
  x = 0,
  y = 0,
  payload,
  hoveredRating,
  onSelect,
}: {
  x?: number
  y?: number
  payload?: { value: string | number }
  hoveredRating: number | null
  onSelect: (rating: number) => void
}) {
  if (payload === undefined) return null
  const rating = Number(payload.value)
  if (!RATING_SCORES.includes(rating)) return null
  return (
    <g
      className={rating === hoveredRating ? 'rating-axis-tick rating-axis-tick--active' : 'rating-axis-tick'}
      role="button"
      tabIndex={0}
      aria-label={`Показать фильмы и сериалы с оценкой ${rating}`}
      onClick={(event) => {
        event.stopPropagation()
        onSelect(rating)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(rating)
        }
      }}
    >
      <rect x={x - 10} y={y - 2} width={20} height={20} rx={4} fill="transparent" />
      <text x={x} y={y} dy="0.71em" textAnchor="middle" fontSize={12}>
        {rating}
      </text>
      <line
        className="rating-axis-underline"
        x1={x - 8}
        x2={x + 8}
        y1={y + 17}
        y2={y + 17}
        pointerEvents="none"
      />
    </g>
  )
}

export function Dashboard({
  entries,
  profile,
  onAdd,
  onMovie,
  onFavorite,
  pendingFavorites = {},
  onLibrary,
  onRatingSelect,
}: {
  entries: Entry[]
  profile: Profile
  onAdd: () => void
  onMovie: (e: Entry) => void
  onFavorite?: (entry: Entry) => void
  pendingFavorites?: Record<string, boolean>
  onLibrary: () => void
  onRatingSelect: (rating: number) => void
}) {
  const s = stats(entries)
  const [period, setPeriod] = useState('6')
  const [hoveredRating, setHoveredRating] = useState<number | null>(null)
  const data = useMemo(
    () =>
      Array.from({ length: Number(period) }, (_, i) => {
        const d = new Date()
        d.setDate(1)
        d.setMonth(d.getMonth() - (Number(period) - i - 1))
        const prefix = d.toLocaleDateString('sv-SE').slice(0, 7)
        const list = s.watched.filter((e) => e.watched_date?.startsWith(prefix))
        return {
          month: d.toLocaleDateString('ru', { month: 'short' }).replace('.', ''),
          Фильмы: list.filter((e) => e.media.type === 'movie').length,
          Сериалы: list.filter((e) => e.media.type === 'tv').length,
        }
      }),
    [entries, period]
  )
  const genres = useMemo(() => {
    const m: Record<string, number> = {}
    s.watched.forEach((e) => e.media.genres.forEach((g) => (m[g] = (m[g] || 0) + 1)))
    return Object.entries(m)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
  }, [entries])
  const recent = [...s.watched]
    .sort(
      (a, b) =>
        (b.watched_date || '').localeCompare(a.watched_date || '') ||
        b.updated_at.localeCompare(a.updated_at)
    )
    .slice(0, 5)
  const dist = useMemo(
    () => RATING_SCORES.map(rating => ({
      score: String(rating),
      Оценки: entries.filter(e => e.status === 'watched' && ratingBucket(e.rating) === rating).length,
    })),
    [entries]
  )
  function updateHoveredRating(state: { activeLabel?: string | number; isTooltipActive?: boolean } | null) {
    const selected = state?.isTooltipActive
      ? dist.find((d) => d.score === String(state.activeLabel))
      : undefined
    setHoveredRating(selected ? Number(selected.score) : null)
  }
  const cards = [
    { label: 'Фильмов просмотрено', value: s.movies, icon: Film, color: 'violet' },
    { label: 'Сериалов просмотрено', value: s.series, icon: MonitorPlay, color: 'blue' },
    { label: 'Средняя оценка', value: formatRating(s.average), icon: Star, color: 'gold' },
    { label: 'Часов полнометражного кино', value: s.hours, icon: Clock, color: 'green' },
  ]
  return (
    <>
      <div className="welcome">
        <div>
          <div className="eyebrow">ЛИЧНЫЙ КИНОАРХИВ</div>
          <h1>
            Твоя история кино<span>.</span>
          </h1>
          <p>Все просмотры, оценки и любимые фильмы — в одном месте.</p>
        </div>
        <button className="primary" onClick={onAdd}>
          <Plus size={19} /> Добавить фильм
        </button>
      </div>
      <div className="stats-grid">
        {cards.map((c) => (
          <div className="stat" key={c.label}>
            <div className={'stat-icon ' + c.color}>
              <c.icon size={20} />
            </div>
            <div className="stat-label">{c.label}</div>
            <strong>{c.value}</strong>
          </div>
        ))}
      </div>
      <div className="dashboard-charts">
        <section className="panel activity">
          <div className="panel-head">
            <div>
              <h2>Активность просмотров</h2>
              <p>Количество завершённых просмотров по месяцам</p>
            </div>
            <select
              aria-label="Период статистики"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              <option value="6">6 месяцев</option>
              <option value="12">12 месяцев</option>
            </select>
          </div>
          <div className="chart-legend">
            <span>
              <i className="legend violet-dot" />
              Фильмы
            </span>
            <span>
              <i className="legend blue-dot" />
              Сериалы
            </span>
          </div>
          <div className="chart">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ left: -20, right: 12, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="filmFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--chart-primary)" stopOpacity=".38" />
                    <stop offset="100%" stopColor="var(--chart-primary)" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="seriesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--chart-secondary)" stopOpacity=".28" />
                    <stop offset="100%" stopColor="var(--chart-secondary)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="4 5" />
                <XAxis
                  dataKey="month"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  itemStyle={{ color: 'var(--text-soft)' }}
                  labelStyle={{ color: 'var(--text)' }}
                />
                <Area
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="Фильмы"
                  stroke="var(--chart-primary)"
                  strokeWidth={2.5}
                  fill="url(#filmFill)"
                />
                <Area
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="Сериалы"
                  stroke="var(--chart-secondary)"
                  strokeWidth={2.5}
                  fill="url(#seriesFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="panel genres">
          <div className="panel-head">
            <div>
              <h2>Любимые жанры</h2>
              <p>По числу просмотренных работ</p>
            </div>
          </div>
          {genres.length === 0 ? (
            <p className="muted">Пока недостаточно данных</p>
          ) : (
            <div className="genre-list">
              {genres.map(([name, count], i) => (
                <div key={name}>
                  <div className="genre-label">
                    <span>{name}</span>
                    <b>{count}</b>
                  </div>
                  <div className="genre-track">
                    <div
                      style={{
                        width: (count / genres[0][1]) * 100 + '%',
                        background: ['var(--chart-primary)', 'var(--chart-genre-2)', 'var(--chart-genre-3)', 'var(--chart-genre-4)', 'var(--chart-genre-5)'][i],
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      <div className="section-heading">
        <h2>Последние просмотры</h2>
        <button className="text-button" onClick={onLibrary}>
          Вся медиатека <ChevronRight size={16} />
        </button>
      </div>
      {recent.length ? (
        <div className="movie-grid recent-grid">
          {recent.map((e) => (
            <MovieCard key={e.id} entry={e} onClick={() => onMovie(e)}
              onFavorite={onFavorite} pendingFavorite={pendingFavorites[e.id]} />
          ))}
        </div>
      ) : (
        <Empty title="Здесь появятся твои просмотры" action="Добавить фильм" onAction={onAdd} />
      )}
      <section className="panel rating-chart">
        <div className="panel-head">
          <div>
            <h2>Распределение оценок</h2>
            <p>{dist.reduce((sum, d) => sum + d.Оценки, 0)} оценённых работ · округление до целого балла</p>
          </div>
          <Star size={20} className="muted" />
        </div>
        <div className="chart small-chart rating-chart-interactive">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={dist}
              margin={{ left: -25, right: 10 }}
              style={{ cursor: 'pointer' }}
              onMouseEnter={updateHoveredRating}
              onMouseMove={updateHoveredRating}
              onMouseLeave={() => setHoveredRating(null)}
              onClick={(state) => {
                const selected = dist.find((d) => d.score === String(state?.activeLabel))
                if (selected) onRatingSelect(Number(selected.score))
              }}
            >
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 5" />
              <XAxis
                dataKey="score"
                axisLine={false}
                tickLine={false}
                interval={0}
                tick={<RatingAxisTick hoveredRating={hoveredRating} onSelect={onRatingSelect} />}
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
              />
              <Tooltip
                cursor={<RatingChartOutline />}
                contentStyle={tooltipStyle}
                itemStyle={{ color: 'var(--text-soft)' }}
                labelStyle={{ color: 'var(--text)' }}
                labelFormatter={(score) => `Оценка ${score}`}
                formatter={(count) => [count, 'Работ']}
                wrapperStyle={{ pointerEvents: 'none' }}
              />
              <Bar isAnimationActive={false} dataKey="Оценки" radius={[5, 5, 0, 0]}>
                {dist.map((d) => (
                  <Cell key={d.score} fill={Number(d.score) >= 7 ? 'var(--chart-primary)' : 'var(--chart-low)'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </>
  )
}

export function Library({
  entries,
  title,
  subtitle,
  onAdd,
  onMovie,
  onFavorite,
  pendingFavorites = {},
  readOnly = false,
  statusScope = 'all',
  ratingFilter = null,
  onRatingFilterChange,
}: {
  entries: Entry[]
  title: string
  subtitle?: string
  onAdd?: () => void
  onMovie: (entry: Entry) => void
  onFavorite?: (entry: Entry) => void
  pendingFavorites?: Record<string, boolean>
  readOnly?: boolean
  statusScope?: 'all' | 'watched' | 'planned'
  ratingFilter?: number | null
  onRatingFilterChange?: (rating: number | null) => void
}) {
  const [query, setQuery] = useState('')
  const [type, setType] = useState('all')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('recent')
  const list = useMemo(
    () =>
      entries
        .filter(
          (e) =>
            (type === 'all' || e.media.type === type) &&
            (statusScope === 'all' || (statusScope === 'watched' ? e.status === 'watched' : e.status !== 'watched')) &&
            (filter === 'all' || statusForMedia(e.media.type, e.status) === filter) &&
            (ratingFilter === null || ratingBucket(e.rating) === ratingFilter) &&
            [e.media.title, e.media.creator, ...e.media.genres]
              .join(' ')
              .toLowerCase()
              .includes(query.toLowerCase().trim())
        )
        .sort((a, b) =>
          sort === 'rating'
            ? (b.rating ?? -1) - (a.rating ?? -1)
            : sort === 'title'
              ? a.media.title.localeCompare(b.media.title, 'ru')
              : b.updated_at.localeCompare(a.updated_at)
        ),
    [entries, query, type, filter, sort, ratingFilter, statusScope]
  )
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{title}</h1>
          <p>
            {ratingFilter !== null
              ? `Оценка ${ratingFilter} из 10 · округление до целого балла`
              : subtitle || 'Твоя коллекция фильмов и сериалов'}
          </p>
        </div>
        {onAdd && (
          <button className="primary" onClick={onAdd}>
            <Plus size={18} /> Добавить
          </button>
        )}
      </div>
      <div className="filters">
        <label className="search-field">
          <Search size={17} />
          <input
            placeholder="Название, жанр, режиссёр"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="segmented">
          {[
            ['all', 'Все'],
            ['movie', 'Фильмы'],
            ['tv', 'Сериалы'],
          ].map(([v, l]) => (
            <button
              key={v}
              className={v === type ? 'active' : ''}
              onClick={() => {
                setType(v)
                if (v === 'movie' && filter === 'watching') setFilter('all')
              }}
            >
              {l}
            </button>
          ))}
        </div>
        {statusScope !== 'watched' && <select aria-label="Статус" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">Все статусы</option>
          {statusScope === 'all' && <option value="watched">Просмотрено</option>}
          {type !== 'movie' && <option value="watching">Смотрю</option>}
          <option value="planned">{statusLabels.planned}</option>
        </select>}
        {onRatingFilterChange && (
          <select
            aria-label="Оценка"
            value={ratingFilter === null ? 'all' : String(ratingFilter)}
            onChange={(event) => {
              const rating = Number(event.target.value)
              onRatingFilterChange(RATING_SCORES.includes(rating) ? rating : null)
            }}
          >
            <option value="all">Все оценки</option>
            {RATING_SCORES.map(rating => (
              <option key={rating} value={rating}>
                Оценка: {rating}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Порядок" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="recent">Сначала новые</option>
          <option value="rating">По оценке</option>
          <option value="title">По названию</option>
        </select>
      </div>
      <div className="results-count">{list.length} в коллекции</div>
      {list.length ? (
        <div className="movie-grid">
          {list.map((e) => (
            <MovieCard key={e.id} entry={e} onClick={() => onMovie(e)} readOnly={readOnly}
              onFavorite={readOnly ? undefined : onFavorite}
              pendingFavorite={readOnly ? undefined : pendingFavorites[e.id]} />
          ))}
        </div>
      ) : (
        <Empty
          title="Ничего не найдено"
          description="Попробуй изменить фильтры или добавить новый фильм."
          action={onAdd ? 'Добавить фильм' : undefined}
          onAction={onAdd}
        />
      )}
    </>
  )
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
  mediaDetails = false,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
  wide?: boolean
  mediaDetails?: boolean
}) {
  useEffect(() => {
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', f)
    return () => {
      document.body.style.overflow = old
      document.removeEventListener('keydown', f)
    }
  }, [onClose])
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={'modal ' + (wide ? 'wide' : '') + (mediaDetails ? ' media-details-modal' : '')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Закрыть">
            <X size={22} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

// Shared hero for opened movie/TV cards. Compact search and catalogue cards
// continue to use their existing poster sizes.
export function MediaHero({ media, children, actions, showMissingOverview = false }: {
  media: Media
  children?: React.ReactNode
  actions?: React.ReactNode
  showMissingOverview?: boolean
}) {
  const metadata = [
    media.year || '—',
    media.type === 'movie' ? 'Фильм' : 'Сериал',
    media.runtime ? media.runtime + ' мин.' : null,
  ].filter(Boolean).join(' · ')
  return (
    <div className="media-hero">
      <Poster media={media} className="media-hero-poster" />
      <div className="media-hero-copy">
        <div className="media-hero-heading">
          <div className="media-hero-title-row">
            <h3>{media.title}</h3>
            {actions && <div className="media-hero-actions">{actions}</div>}
          </div>
          <p className="media-hero-meta">{metadata}</p>
          {media.genres.length > 0 && <p className="media-hero-meta">{media.genres.join(' · ')}</p>}
          {media.creator && <p className="media-hero-meta">{media.creator}</p>}
        </div>
        {(media.overview || showMissingOverview) && (
          <p className="media-hero-overview">{media.overview || 'Описание отсутствует.'}</p>
        )}
        {children && <div className="media-hero-controls">{children}</div>}
      </div>
    </div>
  )
}

export function EntryEditor({
  initial,
  defaultStatus,
  onClose,
  onSave,
  onDelete,
  existing,
  authenticated,
}: {
  initial?: Entry
  defaultStatus: Status
  onClose: () => void
  onSave: (m: Media, f: EntryFields, changes: EntryChanges, existingId?: string) => Promise<Entry>
  onDelete?: (id: string) => Promise<void>
  existing: Entry[]
  authenticated: boolean
}) {
  const [media, setMedia] = useState<Media | null>(initial?.media ?? null)
  const [fields, setFields] = useState<EntryFields>(
    initial
      ? {
          status: statusForMedia(initial.media.type, initial.status),
          rating: initial.rating,
          watched_date: initial.watched_date,
          review: initial.review,
        }
      : {
          status: defaultStatus,
          rating: null,
          watched_date: defaultStatus === 'watched' ? today() : null,
          review: '',
        }
  )
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Media[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [manual, setManual] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [title, setTitle] = useState('')
  const [type, setType] = useState<MediaType>('movie')
  const [year, setYear] = useState('')
  const [genres, setGenres] = useState('')
  const [poster, setPoster] = useState('')
  const [creator, setCreator] = useState('')
  const [runtime, setRuntime] = useState('')
  const [searched, setSearched] = useState(false)
  const [catalogNote, setCatalogNote] = useState('')

  const [entryId, setEntryId] = useState(initial?.id)
  const [started, setStarted] = useState(Boolean(initial))
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')
  const [closing, setClosing] = useState(false)
  const draftRef = useRef(fields)
  const cardRef = useRef<{ media: Media | null; id?: string; started: boolean }>({
    media: initial?.media ?? null, id: initial?.id, started: Boolean(initial),
  })
  const dirty = useRef<EntryChanges>({})
  const inFlight = useRef<Promise<boolean> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)
  const closingRef = useRef(false)

  useEffect(() => {
    mounted.current = true
    const warn = (event: BeforeUnloadEvent) => {
      if (inFlight.current || Object.keys(dirty.current).length) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      mounted.current = false
      if (timer.current !== null) clearTimeout(timer.current)
      window.removeEventListener('beforeunload', warn)
    }
  }, [])

  function clearTimer() {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }

  function flush(): Promise<boolean> {
    clearTimer()
    if (inFlight.current) return inFlight.current
    if (!Object.keys(dirty.current).length) return Promise.resolve(true)
    async function run() {
      while (Object.keys(dirty.current).length) {
        const card = cardRef.current
        if (!mounted.current || !card.media) return false
        const changes = dirty.current
        dirty.current = {}
        setSaveState('saving')
        setSaveError('')
        try {
          const saved = await onSave(card.media, draftRef.current, changes, card.id)
          if (!mounted.current) return false
          card.id = saved.id
          setEntryId(saved.id)
          const next = {
            status: statusForMedia(saved.media.type, saved.status),
            rating: saved.rating,
            watched_date: saved.watched_date,
            review: saved.review,
            ...dirty.current,
          }
          draftRef.current = next
          setFields(next)
        } catch (err: unknown) {
          // Keep newer edits if a request fails, and retry only pending fields.
          dirty.current = { ...changes, ...dirty.current }
          if (mounted.current) {
            setSaveState('error')
            setSaveError(err instanceof Error ? err.message :
              (typeof err === 'object' && err && 'message' in err ? String(err.message) : 'Попробуй ещё раз.'))
          }
          return false
        }
      }
      if (mounted.current) setSaveState('saved')
      return true
    }
    const promise = run().finally(() => { inFlight.current = null })
    inFlight.current = promise
    return promise
  }

  function commit(patch: EntryChanges, delay = 0) {
    if (busy || closingRef.current || !cardRef.current.media) return
    if (!cardRef.current.started) {
      // Merely opening a movie is not adding it to the collection.
      if (patch.status === undefined) {
        patch = { ...patch, status: 'watched', watched_date: today() }
      }
      cardRef.current.started = true
      setStarted(true)
    }
    const next = { ...draftRef.current, ...patch }
    draftRef.current = next
    setFields(next)
    dirty.current = { ...dirty.current, ...patch }
    setSaveState('pending')
    setSaveError('')
    clearTimer()
    if (delay > 0) timer.current = setTimeout(() => { void flush() }, delay)
    else void flush()
  }

  async function finishEdits(action: () => void) {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    try {
      if (await flush()) action()
    } finally {
      closingRef.current = false
      if (mounted.current) setClosing(false)
    }
  }

  function requestClose() {
    if (busy && cardRef.current.media) return
    return finishEdits(onClose)
  }

  function chooseAnother() {
    void finishEdits(() => {
      cardRef.current = { media: null, started: false }
      setMedia(null)
      setStarted(false)
      setEntryId(undefined)
      setSaveState('idle')
      setSaveError('')
      setError('')
      setConfirmDelete(false)
    })
  }

  // Открываем готовую подборку из базы, даже до ввода названия.
  useEffect(() => {
    if (initial) return
    let cancelled = false
    setBusy(true)
    const initialResults = authenticated ? searchCatalog('') : Promise.resolve(demoMedia)
    initialResults
      .then(items => { if (!cancelled) setResults(items) })
      .catch(() => { if (!cancelled) setCatalogNote('Не удалось загрузить общий каталог. Попробуй поиск ещё раз.') })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [authenticated, initial])

  async function search(e: React.FormEvent) {
    e.preventDefault()
    const term = query.trim()
    setBusy(true)
    setError('')
    setCatalogNote('')
    setSearched(Boolean(term))
    try {
      if (!authenticated) {
        const normalized = term.toLocaleLowerCase('ru')
        setResults(demoMedia.filter(m => m.title.toLocaleLowerCase('ru').includes(normalized)))
        return
      }
      const [local, remote] = await Promise.allSettled([
        searchCatalog(term),
        term.length >= 2 ? searchTmdb(term) : Promise.resolve([]),
      ])
      const localItems = local.status === 'fulfilled' ? local.value : []
      const remoteItems = remote.status === 'fulfilled' ? remote.value : []
      // Карточки общего каталога имеют приоритет перед внешними результатами.
      const all = [...localItems, ...remoteItems]
      setResults(all.filter((m, i) => all.findIndex(a => a.catalog_key === m.catalog_key) === i))
      if (local.status === 'rejected') setCatalogNote('Общий каталог временно недоступен.')
      if (remote.status === 'rejected') {
        setCatalogNote(local.status === 'rejected'
          ? 'Поиск временно недоступен. Проверь подключение каталога.'
          : 'TMDB временно недоступен. Показаны результаты общего каталога.')
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Ошибка поиска')
    } finally {
      setBusy(false)
    }
  }

  function applyMedia(m: Media) {
    const match = existing.find(e => e.media.id === m.id || e.media.catalog_key === m.catalog_key)
    const selectedMedia = authenticated ? m : match?.media ?? m
    setMedia(selectedMedia)
    const status = statusForMedia(selectedMedia.type, match?.status ?? defaultStatus)
    const next: EntryFields = {
      status,
      rating: match?.rating ?? null,
      watched_date: match ? match.watched_date : (status === 'watched' ? today() : null),
      review: match?.review ?? '',
    }
    cardRef.current = { media: selectedMedia, id: match?.id, started: Boolean(match) }
    draftRef.current = next
    setFields(next)
    setEntryId(match?.id)
    setStarted(Boolean(match))
    setSaveState('idle')
    setSaveError('')
    setError('')
    setConfirmDelete(false)
    setManual(false)
  }

  async function choose(m: Media) {
    const needsDetails = m.catalog_key.startsWith('tmdb:') && (!m.runtime || !m.creator)
    if (!authenticated || (!m.id.startsWith('tmdb:') && !needsDetails)) {
      applyMedia(m)
      return
    }
    setBusy(true)
    setError('')
    try {
      // Сначала получаем канонический UUID, чтобы не перезаписать случайно
      // существующую личную оценку при совпадении с записью Кинопоиска.
      applyMedia(await resolveCatalogMedia(m))
    } catch (err: unknown) {
      if (!m.id.startsWith('tmdb:')) applyMedia(m)
      else setError(err instanceof Error ? err.message : 'Не удалось открыть карточку')
    } finally {
      setBusy(false)
    }
  }

  function createManual(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) return
    const cleanTitle = title.trim()
    const yr = year ? Number(year) : null
    applyMedia({
      id: crypto.randomUUID(),
      catalog_key: 'manual:' + type + ':' + cleanTitle.toLocaleLowerCase('ru') + ':' + (yr ?? ''),
      title: cleanTitle,
      type,
      year: yr,
      genres: genres
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      poster: poster.trim() || null,
      creator: creator.trim(),
      runtime: runtime ? Number(runtime) : null,
      overview: '',
    })
  }

  async function del() {
    if (!cardRef.current.id || !onDelete || busy || closingRef.current) return
    setBusy(true)
    setError('')
    try {
      if (!await flush()) return
      await onDelete(cardRef.current.id)
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить запись.')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <Modal title={entryId ? 'Редактировать' : 'Добавить в коллекцию'} onClose={requestClose} wide mediaDetails={Boolean(media)}>
      {!media && !manual && (
        <>
          <form className="search-row" onSubmit={search}>
            <label className="search-field">
              <Search size={18} />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Название фильма или сериала"
                maxLength={120}
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? 'Поиск…' : 'Найти'}
            </button>
          </form>
          {catalogNote && <p className="notice" role="status">{catalogNote}</p>}
          {!searched && !busy && results.length > 0 && (
            <p className="muted small">{authenticated ? 'Из общего каталога' : 'Встроенные примеры'}</p>
          )}
          <div className="search-results">
            {results.map((m) => (
              <button className="search-result" key={m.catalog_key} disabled={busy} onClick={() => choose(m)}>
                <Poster media={m} />
                <div>
                  <strong>{m.title}</strong>
                  <p>
                    {m.year || '—'} · {m.type === 'movie' ? 'Фильм' : 'Сериал'}
                    {m.genres.length > 0 ? ' · ' + m.genres.slice(0, 2).join(', ') : ''}
                  </p>
                  {existing.filter(e => e.media.catalog_key === m.catalog_key).slice(0, 1).map(e =>
                    <span className="success small" key={e.id}>{statusLabels[statusForMedia(e.media.type, e.status)]}</span>)}
                </div>
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
          {searched && !busy && !results.length && <p className="muted">Совпадений нет.</p>}
          <button
            className="secondary full"
            disabled={busy}
            onClick={() => {
              setManual(true)
              setTitle(query)
            }}
          >
            <Plus size={17} /> Добавить вручную
          </button>
        </>
      )}
      {!media && manual && (
        <form className="form-grid" onSubmit={createManual}>
          <label>
            Название
            <input
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="form-row">
            <label>
              Тип
              <select value={type} onChange={(e) => setType(e.target.value as MediaType)}>
                <option value="movie">Фильм</option>
                <option value="tv">Сериал</option>
              </select>
            </label>
            <label>
              Год
              <input
                type="number"
                min="1888"
                max="2100"
                value={year}
                onChange={(e) => setYear(e.target.value)}
              />
            </label>
          </div>
          <label>
            Жанры через запятую
            <input
              value={genres}
              onChange={(e) => setGenres(e.target.value)}
              placeholder="Драма, фантастика"
            />
          </label>
          <div className="form-row">
            <label>
              Режиссёр / создатель
              <input value={creator} onChange={(e) => setCreator(e.target.value)} />
            </label>
            <label>
              Длительность (мин)
              <input
                type="number"
                min="1"
                max="10000"
                value={runtime}
                onChange={(e) => setRuntime(e.target.value)}
              />
            </label>
          </div>
          <label>
            Ссылка на постер (необязательно)
            <input
              type="url"
              value={poster}
              onChange={(e) => setPoster(e.target.value)}
              placeholder="https://..."
            />
          </label>
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={() => setManual(false)}>
              Назад
            </button>
            <button className="primary">Продолжить</button>
          </div>
        </form>
      )}
      {media && (
        <div className="form-grid">
          <MediaHero media={media} actions={<>
            <MediaShareButton media={media} />
            {!initial && (
              <button
                type="button"
                className="icon-button"
                onClick={chooseAnother}
                disabled={busy || closing}
                aria-label="Выбрать другое"
              >
                <X size={18} />
              </button>
            )}
          </>}>
            <label>
              Статус
              <select
                value={started ? fields.status : ''}
                disabled={busy || closing}
                onChange={(e) => {
                  if (!e.target.value) return
                  const status = statusForMedia(media.type, e.target.value as Status)
                  commit({
                    status,
                    watched_date: status === 'watched' ? draftRef.current.watched_date || today() : null,
                  })
                }}
              >
                {!started && <option value="" disabled>Не добавлено</option>}
                {Object.entries(statusLabels)
                  .filter(([v]) => media.type === 'tv' || v !== 'watching')
                  .map(([v, l]) => (
                    <option value={v} key={v}>
                      {l}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Оценка{' '}
              <span className="rating-big">
                {formatRating(fields.rating)} {fields.rating !== null && '/ 10'}
              </span>
              <div className="rating-buttons">
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                  <button
                    type="button"
                    key={n}
                    className={(fields.rating ?? 0) >= n ? 'rated' : ''}
                    disabled={busy || closing}
                    onClick={() => commit({ rating: n })}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="rating-controls">
                <input
                  aria-label="Точная оценка"
                  type="range"
                  min="1"
                  max="10"
                  step=".1"
                  disabled={busy || closing}
                  value={Math.max(1, fields.rating ?? 1)}
                  onChange={(e) => commit({ rating: Number(e.target.value) }, 350)}
                  onPointerUp={() => { void flush() }}
                  onKeyUp={() => { void flush() }}
                  onBlur={() => { void flush() }}
                />
                <button
                  className="text-button"
                  type="button"
                  disabled={!started || fields.rating === null || busy || closing}
                  onClick={() => commit({ rating: null })}
                >
                  Убрать оценку
                </button>
              </div>
            </label>
            <div className={'entry-autosave' + (saveState === 'error' ? ' entry-autosave-error' : '')} role="status">
              {saveState === 'pending' || saveState === 'saving' ? 'Сохранение…' :
                saveState === 'saved' ? <><Check size={14} /> Сохранено</> :
                saveState === 'error' ? <>
                  <span>Не удалось сохранить. {saveError}</span>
                  <button type="button" className="text-button" disabled={busy || closing} onClick={() => { void flush() }}>Повторить</button>
                  <button type="button" className="text-button" disabled={busy || closing} onClick={() => {
                    clearTimer()
                    dirty.current = {}
                    onClose()
                  }}>Закрыть без несохранённых изменений</button>
                </> : started ? 'Сохраняется автоматически' : 'Выбери статус или поставь оценку.'}
            </div>
          </MediaHero>
          <MediaExtras key={media.catalog_key} media={media} enabled={authenticated} />
          {started && fields.status === 'watched' && (
            <label>
              Дата просмотра
              <input
                type="date"
                value={fields.watched_date ?? ''}
                disabled={busy || closing}
                onChange={(e) => commit({ watched_date: e.target.value || null })}
              />
            </label>
          )}
          {started && <label>
            Личное мнение (только для тебя)
            <textarea
              rows={3}
              maxLength={3000}
              placeholder="Что понравилось? Что запомнилось?"
              value={fields.review}
              disabled={busy || closing}
              onChange={(e) => commit({ review: e.target.value }, 600)}
              onBlur={() => { void flush() }}
            />
          </label>}
          {entryId && onDelete && <div className="modal-actions entry-editor-actions">
            <button
              className="danger"
              type="button"
              onClick={() => (confirmDelete ? del() : setConfirmDelete(true))}
              disabled={busy || closing}
            >
              <Trash2 size={16} />
              {confirmDelete ? 'Подтвердить удаление' : 'Удалить'}
            </button>
          </div>}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}

export function ReadEntry({ entry, onClose, authenticated = false }: {
  entry: Entry; onClose: () => void; authenticated?: boolean
}) {
  return (
    <Modal title={entry.media.title} onClose={onClose} mediaDetails>
      <MediaHero media={entry.media} actions={<MediaShareButton media={entry.media} />}>
        <p>
          <span className="muted">Статус:</span> {statusLabels[statusForMedia(entry.media.type, entry.status)]}
        </p>
        <div className="rating-big">
          <Star size={17} /> {formatRating(entry.rating)} {entry.rating !== null && '/ 10'}
        </div>
      </MediaHero>
      <MediaExtras key={entry.media.catalog_key} media={entry.media} enabled={authenticated} />
      {entry.watched_date && (
        <p className="media-hero-watched-date">
          <span className="muted">Дата просмотра:</span> {entry.watched_date}
        </p>
      )}
    </Modal>
  )
}

export function People({
  profiles,
  onOpen,
  onOpenTop,
  onCompare,
  onMessage,
  messageBusyId,
  renderFollow,
  showHeading = true,
  me,
  demo,
}: {
  profiles: Profile[]
  onOpen: (p: Profile) => void
  onOpenTop?: (p: Profile) => void
  onCompare: (p: Profile) => void
  onMessage?: (p: Profile) => void
  messageBusyId?: string | null
  renderFollow?: (p: Profile) => React.ReactNode
  showHeading?: boolean
  me: Profile
  demo: boolean
}) {
  const [query, setQuery] = useState('')
  const list = profiles.filter(
    (p) =>
      p.id !== me.id && p.is_public &&
      [p.display_name, p.bio].join(' ').toLowerCase().includes(query.toLowerCase())
  )
  return (
    <>
      {showHeading && <div className="page-heading">
        <div>
          <h1>Пользователи</h1>
          <p>Знакомься с чужими коллекциями и сравнивай оценки.</p>
        </div>
      </div>}
      {demo && (
        <p className="notice">
          Демонстрационные профили. Реальные пользователи появятся после подключения Supabase.
        </p>
      )}
      <label className="search-field people-search">
        <Search size={18} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск по имени"
        />
      </label>
      <div className="people-grid">
        {list.map((p) => (
          <div className="panel person" key={p.id}>
            <div className="person-card-header">
              <Avatar profile={p} size={54} />
              {renderFollow?.(p)}
            </div>
            <div>
              <h3>{p.display_name}</h3>
            </div>
            <p className="person-bio">{p.bio || 'Кинолюбитель'}</p>
            <div className="person-actions">
              <div className="person-action-row">
                <button type="button" className="secondary person-action-icon"
                  aria-label="Открыть медиатеку" title="Открыть медиатеку" onClick={() => onOpen(p)}>
                  <LibraryBig size={19} aria-hidden="true" />
                </button>
                <button type="button" className="secondary person-action-icon"
                  aria-label="Сравнить оценки" title="Сравнить оценки" onClick={() => onCompare(p)}>
                  <GitCompareArrows size={19} aria-hidden="true" />
                </button>
                {onOpenTop && <button type="button" className="secondary person-action-icon"
                  aria-label="Открыть топ" title="Открыть топ" onClick={() => onOpenTop(p)}>
                  <Trophy size={19} aria-hidden="true" />
                </button>}
              </div>
              {onMessage && <button type="button" className="secondary person-message"
                disabled={Boolean(messageBusyId)} onClick={() => onMessage(p)}>
                <MessageCircle size={16} /> {messageBusyId === p.id ? 'Открытие…' : 'Написать'}
              </button>}
            </div>
          </div>
        ))}
      </div>
      {!list.length && <Empty title="Пользователи не найдены" />}
    </>
  )
}

export function Compare({
  entries,
  otherEntries,
  other,
  profiles,
  me,
  onSelect,
}: {
  entries: Entry[]
  otherEntries: Entry[]
  other: Profile | null
  profiles: Profile[]
  me: Profile
  onSelect: (p: Profile) => void
}) {
  const common = entries
    .filter(e => e.status === 'watched' && e.rating !== null)
    .map((e) => ({
      mine: e,
      other: otherEntries.find(
        (o) => o.status === 'watched' && o.media.catalog_key === e.media.catalog_key && o.rating !== null
      ),
    }))
    .filter((p): p is { mine: Entry; other: Entry } => Boolean(p.other))
  const distance = common.length
    ? common.reduce((a, p) => a + Math.abs(p.mine.rating! - p.other.rating!), 0) / common.length
    : null
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Сравнение вкусов</h1>
          <p>Твои оценки и оценки другого пользователя.</p>
        </div>
        <select
          aria-label="Выбрать пользователя"
          value={other?.id || ''}
          onChange={(e) => {
            const p = profiles.find((p) => p.id === e.target.value)
            if (p) onSelect(p)
          }}
        >
          <option value="" disabled>
            Выбрать пользователя
          </option>
          {profiles
            .filter((p) => p.id !== me.id)
            .map((p) => (
              <option value={p.id} key={p.id}>
                {p.display_name}
              </option>
            ))}
        </select>
      </div>
      {other ? (
        <>
          <div className="compare-summary">
            <div className="panel">
              <div className="muted">Общие оценки</div>
              <strong className="big-number">{common.length}</strong>
            </div>
            <div className="panel">
              <div className="muted">Средняя разница оценок</div>
              <strong className="big-number">
                {distance === null ? '—' : formatRating(distance)}
              </strong>
            </div>
            <div className="panel">
              <div className="muted">Условное совпадение вкусов</div>
              <strong className="big-number">
                {distance === null ? '—' : Math.round((1 - distance / 10) * 100) + '%'}
              </strong>
            </div>
          </div>
          <section className="panel">
            <div className="comparison-table">
              <div className="comparison-row header">
                <span>Фильм / сериал</span>
                <span>{me.display_name}</span>
                <span>{other.display_name}</span>
                <span>Разница</span>
              </div>
              {common.map(({ mine, other: o }) => (
                <div className="comparison-row" key={mine.id}>
                  <div className="comparison-film">
                    <Poster media={mine.media} />
                    <span>{mine.media.title}</span>
                  </div>
                  <b>{formatRating(mine.rating)}</b>
                  <b>{formatRating(o.rating)}</b>
                  <span>{formatRating(Math.abs(mine.rating! - o.rating!))}</span>
                </div>
              ))}
            </div>
            {!common.length && <Empty title="Пока нет общих оценённых работ" />}
          </section>
          <p className="muted small">
            Совпадение — 100% минус средняя абсолютная разница оценок, приведённая к шкале 0–100%.
            Это простой показатель, а не прогноз рекомендаций.
          </p>
        </>
      ) : (
        <Empty
          title="Выбери пользователя"
          description="Мы покажем фильмы и сериалы, которые вы оба оценили."
        />
      )}
    </>
  )
}
