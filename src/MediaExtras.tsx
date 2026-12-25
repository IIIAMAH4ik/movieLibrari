import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, ExternalLink, Film, UserRound, X,
} from 'lucide-react'
import { fetchMediaExtras } from './db'
import type { CreditPerson, Media, MediaExtrasData } from './types'

function Thumbnail({ src, person = false }: { src: string | null; person?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null)
  const Icon = person ? UserRound : Film
  // Imagery is supplied by the server from TMDB's image CDN. A failed/missing
  // photo must not hide the person's name or the movie's title.
  const allowed = src && /^https:\/\/image\.tmdb\.org\/t\/p\/(w185|w342|w500)\/[A-Za-z0-9_.-]+$/.test(src)
  return (
    <div className={'extra-thumbnail' + (person ? ' extra-person-photo' : '')}>
      {allowed && failed !== src ? (
        <img src={src!} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} />
      ) : <div className="extra-thumbnail-placeholder"><Icon size={29} aria-hidden="true" /></div>}
    </div>
  )
}

function Rail({ title, children }: { title: string; children: React.ReactNode }) {
  const list = useRef<HTMLDivElement>(null)
  const [navigation, setNavigation] = useState({ left: false, right: false })
  function sync() {
    const el = list.current
    if (!el) return
    setNavigation({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 })
  }
  useEffect(() => {
    sync()
    const el = list.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [children])
  function scroll(direction: number) {
    const el = list.current
    if (el) el.scrollBy({ left: direction * Math.max(110, el.clientWidth * 0.85), behavior: 'smooth' })
  }
  return (
    <section className="extra-section" aria-label={title}>
      <div className="extra-section-head">
        <h3>{title}</h3>
        {(navigation.left || navigation.right) && <div className="extra-rail-nav">
          <button type="button" className="icon-button" aria-label={title + ': назад'}
            disabled={!navigation.left} onClick={() => scroll(-1)}><ChevronLeft size={18} /></button>
          <button type="button" className="icon-button" aria-label={title + ': вперёд'}
            disabled={!navigation.right} onClick={() => scroll(1)}><ChevronRight size={18} /></button>
        </div>}
      </div>
      <div className="extra-rail" ref={list} onScroll={sync} tabIndex={0} aria-label={title}>
        {children}
      </div>
    </section>
  )
}

function PersonCard({ person }: { person: CreditPerson }) {
  return (
    <div className="extra-person-card">
      <Thumbnail src={person.photo} person />
      <strong title={person.name}>{person.name}</strong>
      <span title={person.role}>{person.role}</span>
    </div>
  )
}

function RelatedCard({ media, selected, onSelect }: {
  media: Media; selected: boolean; onSelect: () => void
}) {
  return (
    <button type="button" className={'extra-related-card' + (selected ? ' selected' : '')}
      aria-expanded={selected} aria-label={'Подробнее: ' + media.title} onClick={onSelect}>
      <Thumbnail src={media.poster} />
      <strong title={media.title}>{media.title}</strong>
      <small>{media.year ?? '—'} · {media.type === 'movie' ? 'Фильм' : 'Сериал'}</small>
    </button>
  )
}

function RelatedPreview({ media, onClose }: { media: Media; onClose: () => void }) {
  const match = /^tmdb:(movie|tv):([1-9][0-9]{0,11})$/.exec(media.catalog_key)
  const url = match && match[1] === media.type
    ? `https://www.themoviedb.org/${match[1]}/${match[2]}?language=ru-RU` : null
  return (
    <div className="extra-related-preview">
      <div className="extra-preview-header">
        <Thumbnail src={media.poster} />
        <div>
          <h4>{media.title}</h4>
          <p className="muted">{media.year ?? '—'} · {media.type === 'movie' ? 'Фильм' : 'Сериал'}</p>
          {media.genres.length > 0 && <p className="muted">{media.genres.join(' · ')}</p>}
          {url && <a href={url} target="_blank" rel="noreferrer" className="extra-tmdb-link">
            Открыть в TMDB <ExternalLink size={14} aria-hidden="true" />
          </a>}
        </div>
        <button type="button" className="icon-button" aria-label="Закрыть описание" onClick={onClose}><X size={18} /></button>
      </div>
      {media.overview && <p>{media.overview}</p>}
    </div>
  )
}

type LoadState =
  | { key: string; status: 'loading' }
  | { key: string; status: 'ready'; data: MediaExtrasData }
  | { key: string; status: 'error' }

export function MediaExtras({ media, enabled }: { media: Media; enabled: boolean }) {
  const key = media.type + ':' + media.catalog_key
  const [state, setState] = useState<LoadState>({ key, status: 'loading' })
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState<Media | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    setSelected(null)
    setState({ key, status: 'loading' })
    fetchMediaExtras({ catalog_key: media.catalog_key, type: media.type })
      .then(data => { if (!cancelled) setState({ key, status: 'ready', data }) })
      .catch(() => { if (!cancelled) setState({ key, status: 'error' }) })
    return () => { cancelled = true }
  }, [key, enabled, retry])

  if (!enabled) return null
  if (state.key !== key || state.status === 'loading') {
    return <div className="media-extras extra-status" role="status">Загрузка актёров и рекомендаций…</div>
  }
  if (state.status === 'error') {
    return (
      <div className="media-extras extra-status" role="status">
        <span>Дополнительные сведения временно недоступны.</span>
        <button type="button" className="text-button" onClick={() => setRetry(n => n + 1)}>Повторить</button>
      </div>
    )
  }
  const { available, cast, crew, similar } = state.data
  if (!available || (!cast.length && !crew.length && !similar.length)) {
    return <div className="media-extras extra-status">Для этой работы пока нет дополнительных сведений.</div>
  }

  return (
    <div className="media-extras">
      {cast.length > 0 && <Rail title="В ролях">
        {cast.slice(0, 12).map(person => <PersonCard key={person.id} person={person} />)}
      </Rail>}
      {crew.length > 0 && <Rail title="Съёмочная группа">
        {crew.slice(0, 10).map(person => <PersonCard key={person.id} person={person} />)}
      </Rail>}
      {similar.length > 0 && <>
        <Rail title={media.type === 'movie' ? 'Похожие фильмы' : 'Похожие сериалы'}>
          {similar.slice(0, 6).map(item => <RelatedCard key={item.catalog_key} media={item}
            selected={selected?.catalog_key === item.catalog_key}
            onSelect={() => setSelected(previous => previous?.catalog_key === item.catalog_key ? null : item)} />)}
        </Rail>
        {selected && <RelatedPreview media={selected} onClose={() => setSelected(null)} />}
      </>}
    </div>
  )
}
