import { supabase } from './db'
import type { Entry, Media, Profile, Status } from './types'

export type FeedMode = 'all' | 'news' | 'following' | 'reviews' | 'mine' | 'profile'
export type FeedPost = {
  id: string
  kind: 'activity' | 'top' | 'review'
  action: 'watched' | 'rated' | null
  author: Profile
  media: Media | null
  rating: number | null
  body: string
  spoiler: boolean
  created_at: string
  updated_at: string
  liked: boolean
  likes: number
  comments: number
}
export type NewsType = 'release' | 'upcoming' | 'trailer' | 'teaser'
export type NewsPost = {
  id: string
  kind: 'news'
  news_type: NewsType
  media: Media
  source_key: string
  backdrop: string | null
  event_date: string
  video_key: string | null
  entry_status: Status | null
  created_at: string
  updated_at: string
  liked: boolean
  likes: number
  comments: number
}
export type FeedItem = FeedPost | NewsPost
export type FeedComment = {
  id: string
  author: Profile
  body: string
  created_at: string
}
export type ReviewDraft = { mediaId: string; body: string; spoiler: boolean; reviewId?: string }
export type ReviewStats = { reviews: number; likes: number; comments: number }
export const FEED_PAGE_SIZE = 20
export const COMMENT_PAGE_SIZE = 50

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('База не подключена.')
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data as T
}

export function feedError(error: unknown): string {
  if (error && typeof error === 'object') {
    if ('code' in error && (error.code === 'PGRST202' || error.code === '42883')) {
      return 'Лента ещё не подключена. Необходимо выполнить social-feed.sql в Supabase.'
    }
    if ('message' in error && typeof error.message === 'string') return error.message
  }
  return 'Не удалось выполнить действие. Попробуй ещё раз.'
}

export const fetchFollowing = () => rpc<string[]>('social_following')
export const setFollow = (author: string, follow: boolean) =>
  rpc<boolean>('social_set_follow', { p_author: author, p_follow: follow })
export async function fetchFeed(mode: FeedMode, author?: string, before?: FeedItem): Promise<FeedItem[]> {
  const cursor = { p_before_at: before?.updated_at ?? null, p_before_id: before?.id ?? null }
  if (mode === 'all' || mode === 'news') {
    try {
      return await rpc<FeedItem[]>('news_mixed_feed', { p_mode: mode, ...cursor })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error &&
          (error.code === 'PGRST202' || error.code === '42883')) {
        throw new Error('Новости ещё не подключены. Выполни news-feed.sql в Supabase.')
      }
      throw error
    }
  }
  return rpc<FeedPost[]>('social_feed', { p_mode: mode, p_author: author ?? null, ...cursor })
}
export const fetchReviewStats = () => rpc<ReviewStats>('social_my_review_stats')
export const saveReview = (draft: ReviewDraft) =>
  rpc<string>('social_save_review', {
    p_media: draft.mediaId, p_body: draft.body.trim(), p_spoiler: draft.spoiler,
    p_review: draft.reviewId ?? null,
  })
export const deleteReview = (id: string) =>
  rpc<void>('social_delete_review', { p_post: id })
export const setReaction = (id: string, liked: boolean, news = false) =>
  rpc<{ liked: boolean; likes: number }>(news ? 'news_react' : 'social_react', { p_post: id, p_like: liked })
export const fetchComments = (id: string, offset = 0, news = false) =>
  rpc<FeedComment[]>(news ? 'news_comments_page' : 'social_comments_page', { p_post: id, p_offset: offset })
export const addComment = (id: string, body: string, news = false) =>
  rpc<string>(news ? 'news_add_comment' : 'social_add_comment', { p_post: id, p_body: body.trim() })
export const deleteComment = (id: string, news = false) =>
  rpc<void>(news ? 'news_delete_comment' : 'social_delete_comment', { p_comment: id })

export const addNewsToWatchlist = (id: string) =>
  rpc<Entry>('news_add_watchlist', { p_post: id })
