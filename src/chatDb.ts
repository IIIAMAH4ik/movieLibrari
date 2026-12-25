import { supabase, entrySelect } from './db'
import type { Entry, Media, Profile } from './types'

export type ChatDialog = {
  id: string
  peer: Profile
  created_at: string
  last_message_id: number | null
  last_message_at: string | null
  last_body: string
  last_kind: 'text' | 'media' | null
  last_media_title: string | null
  last_sender_id: string | null
  my_read_id: number
  peer_read_id: number
  unread_count: number
  blocked_by_me: boolean
  can_send: boolean
}
export type ChatInbox = { dialogs: ChatDialog[]; unread: number }
export type ChatSnapshot = ChatInbox & { owner: string; loading: boolean; error: string }
export type ChatMessage = {
  id: number
  conversation_id: string
  sender_id: string
  kind: 'text' | 'media'
  body: string
  media_id: string | null
  shared_rating: number | null
  created_at: string
  media: Media | null
}

export const CHAT_PAGE_SIZE = 50
const messageSelect = 'id,conversation_id,sender_id,kind,body,media_id,shared_rating,created_at,media:media_catalog(*)'

function client() {
  if (!supabase) throw new Error('Войди в аккаунт, чтобы открыть сообщения.')
  return supabase
}

export function chatError(error: unknown): string {
  const err = error as { code?: string; message?: string } | null
  if (err?.code === 'PGRST202' || err?.code === '42P01' || err?.code === 'PGRST205') {
    return 'Мессенджер ещё не подключён. Выполни SQL-скрипт messaging.sql в Supabase.'
  }
  return typeof err?.message === 'string' ? err.message : 'Не удалось подключиться. Попробуй ещё раз.'
}

export async function fetchChatInbox(): Promise<ChatInbox> {
  const { data, error } = await client().rpc('chat_inbox')
  if (error) throw error
  if (!data || !Array.isArray(data.dialogs)) throw new Error('Не удалось загрузить диалоги.')
  return { dialogs: data.dialogs, unread: Number(data.unread) || 0 }
}

export async function openChat(peerId: string): Promise<string> {
  const { data, error } = await client().rpc('chat_open', { p_peer: peerId })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('Не удалось открыть диалог.')
  return data
}

export async function fetchChatMessages(conversationId: string, before?: number): Promise<ChatMessage[]> {
  let query = client().from('chat_messages').select(messageSelect)
    .eq('conversation_id', conversationId).order('id', { ascending: false }).limit(CHAT_PAGE_SIZE)
  if (before !== undefined) query = query.lt('id', before)
  const { data, error } = await query
  if (error) throw error
  return ((data ?? []) as unknown as ChatMessage[]).reverse()
}

export async function sendChatMessage(conversationId: string, clientId: string, body: string, mediaId: string | null): Promise<number> {
  const { data, error } = await client().rpc('chat_send', {
    p_conversation: conversationId, p_client_id: clientId, p_body: body, p_media: mediaId,
  })
  if (error) throw error
  return Number(data)
}

export async function markChatRead(conversationId: string, messageId: number) {
  const { error } = await client().rpc('chat_mark_read', { p_conversation: conversationId, p_message: messageId })
  if (error) throw error
}

export async function setChatBlock(conversationId: string, blocked: boolean) {
  const { error } = await client().rpc('chat_set_block', { p_conversation: conversationId, p_block: blocked })
  if (error) throw error
}

export async function addChatFilm(messageId: number): Promise<Entry> {
  const db = client()
  const { data: id, error } = await db.rpc('chat_add_film', { p_message: messageId })
  if (error) throw error
  const { data, error: entryError } = await db.from('entries').select(entrySelect).eq('id', id).single()
  if (entryError) throw entryError
  return data as unknown as Entry
}

export function subscribeToChat(ownerId: string, onChange: () => void): () => void {
  const db = client()
  // The RLS-protected conversation row changes on every new message or receipt.
  // Subscribe to both positions of the current participant; never listen to a public room.
  const channel = db.channel('mnemovel-chat-' + ownerId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_conversations', filter: 'user_a=eq.' + ownerId }, onChange)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_conversations', filter: 'user_b=eq.' + ownerId }, onChange)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_conversations', filter: 'user_a=eq.' + ownerId }, onChange)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_conversations', filter: 'user_b=eq.' + ownerId }, onChange)
    .subscribe(status => { if (status === 'SUBSCRIBED') onChange() })
  return () => { void db.removeChannel(channel) }
}
