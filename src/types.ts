export type MediaType = 'movie' | 'tv'
export type Status = 'watched' | 'watching' | 'planned'
export const TOP_TIERS = ['S+', 'S', 'A', 'B', 'C', 'D', 'F'] as const
export type TopTier = typeof TOP_TIERS[number]
export type TopMove = { entryId: string; tier: TopTier | null; beforeId: string | null }
export type TopPlacement = { entry_id: string; top_tier: TopTier | null; top_position: number | null }
export type Media = {
  id: string; catalog_key: string; title: string; type: MediaType; year: number | null
  poster: string | null; genres: string[]; runtime: number | null; overview: string; creator: string
}
// Temporary recommendation metadata; these fields are never saved to media_catalog.
export type TonightSource = 'preferred' | 'adjacent' | 'explore' | 'era' | 'related' | 'crew' | 'cast'
export type TonightRequest = {
  keys: string[]
  preferred: number[]
  adjacent: number[]
  avoid: number[]
  decade: number | null
  rotation: number
}
export type TonightCandidate = Media & {
  vote_count: number
  vote_average: number
  sources: TonightSource[]
  original_title: string
  credit_name?: string
  reason?: string
  category?: 'match' | 'adjacent' | 'explore'
}
export type CreditPerson = { id: number; name: string; photo: string | null; role: string }
export type MediaExtrasData = {
  available: boolean
  backdrop?: string | null
  cast: CreditPerson[]
  crew: CreditPerson[]
  similar: Media[]
}
export type Entry = {
  id: string; user_id: string; media_id: string; status: Status; rating: number | null
  watched_date: string | null; review: string; favorite: boolean; updated_at: string; media: Media
  top_tier?: TopTier | null; top_position?: number | null
}
export type Profile = {
  id: string
  username: string
  display_name: string
  bio: string
  is_public: boolean
  avatar_path?: string | null
  allow_messages?: boolean
  share_activity?: boolean
}

// undefined = unchanged, null = removed, Blob = a new prepared JPEG.
export type AvatarChange = Blob | null | undefined
// Editing a card never writes the independently saved favorite flag.
export type EntryFields = Pick<Entry, 'status'|'rating'|'watched_date'|'review'>
export type EntryChanges = Partial<EntryFields>
export type Page = 'dashboard'|'library'|'planned'|'tonight'|'favorites'|'top'|'reviews'|'feed'|'people'|'compare'|'settings'
export const statusLabels: Record<Status,string> = {watched:'Просмотрено',watching:'Смотрю',planned:'Хочу посмотреть'}

// Старые записи фильмов со статусом ‘Смотрю’ считаем запланированными.
export function statusForMedia(type: MediaType, status: Status): Status {
  return type === 'movie' && status === 'watching' ? 'planned' : status
}

export const round = (n:number) => Math.round(n*10)/10
export const formatRating = (n:number|null) => n===null?'—':n.toFixed(1).replace('.',',')
export const today = () => new Date().toLocaleDateString('sv-SE')
