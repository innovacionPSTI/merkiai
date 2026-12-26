import { requireAdminDb } from '@/lib/admin-context'
import Link from 'next/link'
import type { Metadata } from 'next'
import { PageHeader, Icon } from '@merkiai/ui'
import CsvImportModal from '@/components/CsvImportModal'
import { formatDate } from '@merkiai/i18n'
import { T } from '@merkiai/ui'
import { getAdminTx } from '@/lib/ui-locale'
import { listAdminBlogPosts } from '@merkiai/database'
import { EmptyList, buttonClass } from '@merkiai/ui'

export const metadata: Metadata = { title: 'Blog' }
export const dynamic = 'force-dynamic'

export default async function BlogAdminPage() {
  const tx = await getAdminTx()
  const { db: supabase } = await requireAdminDb()
  const { data: posts } = await listAdminBlogPosts(supabase)

  return (
    <div>
      <div className="mb-8">
        <PageHeader
          title={tx("Blog")}
          description="Publica y administra los artículos de tu tienda."
          action={
            <div className="flex items-center gap-3">
              <a href="/api/admin/blog/export" className="border border-brand-primary/20 text-brand-primary rounded-xl px-4 py-2 font-brand text-sm hover:bg-brand-cream transition-colors inline-flex items-center gap-2">
                <Icon name="external" size={16} /> <T>Exportar CSV</T>
              </a>
              <CsvImportModal endpoint="/api/admin/blog/import" entityLabel="artículos" />
              <Link
                href="/blog/nuevo"
                className="bg-brand-primary text-brand-cream rounded-full px-5 py-2 font-brand text-sm hover:bg-brand-dark transition-colors inline-flex items-center gap-2"
              >
                <Icon name="plus" size={16} /> <T>Nuevo artículo</T>
              </Link>
            </div>
          }
        />
      </div>

      <div className="bg-white rounded-2xl shadow-sm overflow-hidden overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead>
            <tr className="bg-gray-50">
              {['Título', 'Categoría', 'Fecha', 'Estado', 'Acciones'].map((h) => (
                <th key={h} className="font-brand text-xs font-semibold text-brand-primary/50 text-left px-6 py-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {!posts?.length ? (
              <tr>
                <td colSpan={5}>
                  <EmptyList icon="blog" title={<T>Aún no hay artículos</T>} description={<T>Publica novedades, guías o recetas para atraer visitas desde buscadores.</T>} action={<Link href="/blog/nuevo" className={buttonClass('primary', 'sm')}><T>Nueva entrada del blog</T></Link>} />
                </td>
              </tr>
            ) : (
              posts.map((post: any) => (
                <tr key={post.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-6 py-3">
                    <p className="font-brand font-semibold text-brand-primary text-sm">{post.title}</p>
                    <p className="font-brand text-xs text-brand-primary/40">/blog/{post.slug}</p>
                  </td>
                  <td className="px-6 py-3 font-brand text-sm text-brand-primary/60 capitalize">{post.category ?? '—'}</td>
                  <td className="px-6 py-3 font-brand text-sm text-brand-primary/50">
                    {post.published_at ? formatDate(post.published_at) : '—'}
                  </td>
                  <td className="px-6 py-3">
                    <span className={`font-brand text-xs font-semibold rounded-full px-3 py-1 ${post.published ? 'bg-green-100 text-green-600' : 'bg-gray-100 text-gray-500'}`}>
                      {post.published ? tx("Publicado") : tx("Borrador")}
                    </span>
                  </td>
                  <td className="px-6 py-3">
                    <div className="flex gap-2">
                      <Link href={`/blog/${post.id}`} className="font-brand text-xs border border-brand-primary/20 text-brand-primary rounded-full px-3 py-1 hover:bg-brand-primary hover:text-brand-cream transition-colors">
                        <T>Editar</T>
                      </Link>
                      <a
                        href={`${process.env.NEXT_PUBLIC_SITE_URL}/blog/${post.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-brand text-xs text-brand-primary/50 border border-gray-200 rounded-full px-3 py-1 hover:border-brand-primary transition-colors"
                      >
                        <T>Vista previa</T>
                      </a>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
