import {
  adminClient,
  authenticatedUser,
  corsHeaders,
  graph,
  pageToken,
  response,
} from '../_shared/core.ts'

const bucket = 'auction-media'
const storageLimit = 15 * 1024 * 1024

async function ownedPublicationItem(
  client: ReturnType<typeof adminClient>,
  ownerId: string,
  path: string,
) {
  const { data: byPath, error: pathError } = await client
    .from('publication_items')
    .select('id,storage_path,meta_photo_id,publication_id')
    .eq('storage_path', path)
    .maybeSingle()
  if (pathError) throw pathError
  if (byPath) {
    const { data: publication, error } = await client
      .from('publications')
      .select('id,owner_id,page_id')
      .eq('id', byPath.publication_id)
      .eq('owner_id', ownerId)
      .maybeSingle()
    if (error) throw error
    if (publication) return { item: byPath, publication }
  }

  const { data: orderItem, error: orderItemError } = await client
    .from('order_items')
    .select('id,order_id,publication_item_id,photo_storage_path')
    .eq('photo_storage_path', path)
    .maybeSingle()
  if (orderItemError) throw orderItemError
  if (!orderItem) return null

  const { data: order, error: orderError } = await client
    .from('orders')
    .select('id,owner_id,page_id')
    .eq('id', orderItem.order_id)
    .eq('owner_id', ownerId)
    .maybeSingle()
  if (orderError) throw orderError
  if (!order) return null
  if (!orderItem.publication_item_id) {
    return { item: null, publication: { owner_id: order.owner_id, page_id: order.page_id }, orderItem }
  }

  const { data: item, error: itemError } = await client
    .from('publication_items')
    .select('id,storage_path,meta_photo_id,publication_id')
    .eq('id', orderItem.publication_item_id)
    .maybeSingle()
  if (itemError) throw itemError
  if (!item) return { item: null, publication: { owner_id: order.owner_id, page_id: order.page_id }, orderItem }
  const { data: publication, error: publicationError } = await client
    .from('publications')
    .select('id,owner_id,page_id')
    .eq('id', item.publication_id)
    .eq('owner_id', ownerId)
    .maybeSingle()
  if (publicationError) throw publicationError
  if (!publication) return null
  return { item, publication, orderItem }
}

async function signedUrl(client: ReturnType<typeof adminClient>, path: string) {
  const { data, error } = await client.storage.from(bucket).createSignedUrl(path, 3600)
  if (error) return null
  return data.signedUrl
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const user = await authenticatedUser(req)
    const body = await req.json().catch(() => ({}))
    const path = String(body.storage_path ?? '').trim()
    if (!path || path.startsWith('http://') || path.startsWith('https://')) {
      return response({ ok: false, error: 'La ruta de la foto no es válida.' }, 400)
    }

    const client = adminClient()
    const owned = await ownedPublicationItem(client, user.id, path)
    if (!owned) return response({ ok: false, error: 'No se encontró un artículo propio para esta foto.' }, 404)

    const paths = [...new Set([
      path,
      owned.item?.storage_path,
      owned.orderItem?.photo_storage_path,
    ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0))]

    for (const candidate of paths) {
      const url = await signedUrl(client, candidate)
      if (url) return response({ ok: true, url, recovered: false })
    }

    const photoId = owned.item?.meta_photo_id
    if (!photoId) {
      return response({
        ok: false,
        error: `La foto no existe en Storage y el artículo no tiene meta_photo_id para recuperarla. Rutas: ${paths.join(', ')}`,
      }, 404)
    }

    const token = await pageToken(client, owned.publication.page_id)
    const photo = await graph(`${encodeURIComponent(photoId)}?fields=images,source`, token, {
      signal: AbortSignal.timeout(20000),
    })
    const images = Array.isArray(photo.images) ? photo.images : []
    images.sort((a: Record<string, any>, b: Record<string, any>) =>
      Number(b.width ?? 0) * Number(b.height ?? 0) - Number(a.width ?? 0) * Number(a.height ?? 0))
    const sourceUrl = images[0]?.source ?? photo.source
    if (!sourceUrl) {
      return response({ ok: false, error: `Meta no devolvió una imagen para meta_photo_id ${photoId}.` }, 404)
    }

    const download = await fetch(sourceUrl, { signal: AbortSignal.timeout(20000) })
    if (!download.ok) {
      return response({ ok: false, error: `Meta no permitió descargar la imagen: HTTP ${download.status}.` }, 502)
    }
    const bytes = new Uint8Array(await download.arrayBuffer())
    if (bytes.length === 0 || bytes.length > storageLimit) {
      return response({ ok: false, error: `Tamaño de imagen no válido (${bytes.length} bytes).` }, 413)
    }
    const contentType = download.headers.get('content-type')?.split(';')[0] ?? 'image/jpeg'
    if (!contentType.startsWith('image/')) {
      return response({ ok: false, error: `Meta devolvió un tipo no compatible: ${contentType}.` }, 415)
    }

    for (const candidate of paths) {
      const { error } = await client.storage.from(bucket).upload(candidate, bytes, {
        contentType,
        upsert: true,
      })
      if (error) throw error
    }

    const url = await signedUrl(client, path) ?? await signedUrl(client, owned.item?.storage_path ?? '')
    if (!url) throw new Error('La foto se recuperó, pero Storage no pudo crear el enlace firmado.')
    return response({ ok: true, url, recovered: true, restored_paths: paths })
  } catch (error) {
    if (error instanceof Response) return error
    return response({ error: error.message ?? String(error) }, 500)
  }
})
