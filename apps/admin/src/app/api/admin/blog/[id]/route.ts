import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { updateBlogPost, deleteBlogPost } from '@merkiai/database'

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: rawId } = await params
    const id = parseInt(rawId, 10)
    const body = await request.json()
    const {
      title, slug, excerpt, content, cover_image,
      category, published, published_at, seo_title, seo_desc,
    } = body

    if (!title?.trim() || !slug?.trim()) {
      return NextResponse.json({ error: 'title y slug son requeridos' }, { status: 400 })
    }

    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const supabase = getAdminDb(adminUser.tenantId)
    const { error } = await updateBlogPost(id, {
        title:       title.trim(),
        slug:        slug.trim(),
        excerpt:     excerpt     ?? null,
        content:     content     ?? null,
        cover_image: cover_image ?? null,
        category:    category    ?? null,
        published:   published   ?? false,
        published_at: published_at ?? null,
        seo_title:   seo_title   ?? null,
        seo_desc:    seo_desc    ?? null,
      }, supabase)

    if (error) {
      console.error('[blog PATCH]', error)
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Ya existe un artículo con ese slug' }, { status: 409 })
      }
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[blog PATCH]', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: rawId } = await params
    const id = parseInt(rawId, 10)
    const adminUser = await getAdminUser()
    if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const supabase = getAdminDb(adminUser.tenantId)
    const { error } = await deleteBlogPost(id, supabase)

    if (error) {
      console.error('[blog DELETE]', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[blog DELETE]', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
