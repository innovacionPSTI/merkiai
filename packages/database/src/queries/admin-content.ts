/** HU-439 · Blog y newsletter en el panel admin (cliente admin con RLS por tenant). */
import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'
import type { Database } from '../types'

type PostRow = Database['public']['Tables']['blog_posts']['Row']
type PostInsert = Database['public']['Tables']['blog_posts']['Insert']
type PostUpdate = Database['public']['Tables']['blog_posts']['Update']
type SubscriberRow = Database['public']['Tables']['newsletter_subscribers']['Row']

// ── blog ─────────────────────────────────────────────────────────────────────

/** Posts del tenant. `order`: 'newest' (panel) u 'oldest' (export). */
export async function listAdminBlogPosts(
  db: Db,
  opts: { columns?: string; order?: 'newest' | 'oldest' } = {},
): Promise<{ data: PostRow[] | null; error: PostgrestError | null }> {
  const { data, error } = await db
    .from('blog_posts')
    .select(opts.columns ?? '*')
    .order('created_at', { ascending: opts.order === 'oldest' })
  return { data: (data as unknown as PostRow[] | null) ?? null, error }
}

export async function getAdminBlogPost(id: string | number, db: Db): Promise<PostRow | null> {
  const { data } = await db.from('blog_posts').select('*').eq('id', id as never).single()
  return (data as PostRow | null) ?? null
}

export async function listBlogSlugs(db: Db): Promise<Array<{ id: number; slug: string }>> {
  const { data } = await db.from('blog_posts').select('id, slug')
  return (data ?? []) as unknown as Array<{ id: number; slug: string }>
}

export async function insertBlogPost(row: PostInsert, db: Db): Promise<{ data: { id: number } | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('blog_posts').insert(row).select('id').single()
  return { data: (data as unknown as { id: number } | null) ?? null, error }
}

/** Alta sin devolver la fila (importación). */
export async function createBlogPost(row: PostInsert, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('blog_posts').insert(row)
  return { error }
}

export async function updateBlogPost(id: string | number, patch: PostUpdate, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('blog_posts').update(patch).eq('id', id as never)
  return { error }
}

export async function deleteBlogPost(id: string | number, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('blog_posts').delete().eq('id', id as never)
  return { error }
}

// ── newsletter ───────────────────────────────────────────────────────────────

export async function listNewsletterSubscribers(db: Db): Promise<{ data: SubscriberRow[] | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('newsletter_subscribers').select('*').order('subscribed_at', { ascending: false })
  return { data: (data as SubscriberRow[] | null) ?? null, error }
}

export async function listActiveSubscriberEmails(db: Db): Promise<{ data: Array<{ email: string }> | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('newsletter_subscribers').select('email').eq('active', true)
  return { data: (data as Array<{ email: string }> | null) ?? null, error }
}

/**
 * HU-141 · Correos de suscriptores ACTIVOS del newsletter que pertenecen a un
 * segmento (solo quien se suscribió recibe; el segmento no amplía el permiso).
 */
export async function listSegmentSubscriberEmails(db: Db, segmentId: number): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = db as any
  const { data: members } = await t.from('customer_segment_members').select('customer_id').eq('segment_id', segmentId).limit(20000)
  const ids = ((members ?? []) as Array<{ customer_id: string }>).map((m) => m.customer_id)
  if (!ids.length) return []
  const emails = new Set<string>()
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await t.from('customers').select('email').in('id', ids.slice(i, i + 500))
    for (const c of (data ?? []) as Array<{ email: string | null }>) if (c.email) emails.add(c.email.trim().toLowerCase())
  }
  const { data: subs } = await listActiveSubscriberEmails(db)
  return (subs ?? []).map((s) => s.email).filter((e) => emails.has(e.trim().toLowerCase()))
}
