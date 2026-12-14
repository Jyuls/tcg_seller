const sourceUrl = process.env.OLD_SUPABASE_URL
const sourceKey = process.env.OLD_SUPABASE_SERVICE_ROLE_KEY
const targetUrl = process.env.NEW_SUPABASE_URL
const targetKey = process.env.NEW_SUPABASE_SERVICE_ROLE_KEY
const apply = process.argv.includes('--apply')
const bucket = 'auction-media'
const pageSize = 500

if (!sourceUrl || !sourceKey || !targetUrl || !targetKey) {
  throw new Error(
    'Define OLD_SUPABASE_URL, OLD_SUPABASE_SERVICE_ROLE_KEY, NEW_SUPABASE_URL y NEW_SUPABASE_SERVICE_ROLE_KEY.',
  )
}
if (new URL(sourceUrl).origin === new URL(targetUrl).origin) {
  throw new Error('El proyecto de origen y destino deben ser distintos.')
}

function headers(key) {
  return { apikey: key, Authorization: `Bearer ${key}` }
}

async function listPrefix(prefix) {
  const entries = []
  for (let offset = 0; ; offset += pageSize) {
    const url = `${sourceUrl.replace(/\/$/, '')}/storage/v1/object/list/${bucket}`
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...headers(sourceKey), 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: pageSize, offset, sortBy: { column: 'name', order: 'asc' } }),
    })
    if (!response.ok) {
      throw new Error(`No se pudo listar "${prefix || '/'}": ${response.status} ${await response.text()}`)
    }
    const page = await response.json()
    entries.push(...page)
    if (page.length < pageSize) break
  }
  return entries
}

async function allFiles() {
  const files = []
  const pendingPrefixes = ['']
  while (pendingPrefixes.length) {
    const prefix = pendingPrefixes.pop()
    for (const entry of await listPrefix(prefix)) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.id == null) pendingPrefixes.push(path)
      else files.push({ path, metadata: entry.metadata ?? {} })
    }
  }
  return files
}

function objectUrl(base, path, access = 'authenticated') {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const accessPart = access ? `/${access}` : ''
  return `${base.replace(/\/$/, '')}/storage/v1/object${accessPart}/${bucket}/${encoded}`
}

async function copyOne(file) {
  const download = await fetch(objectUrl(sourceUrl, file.path), {
    headers: headers(sourceKey),
  })
  if (!download.ok) {
    throw new Error(`Origen ${download.status}: ${await download.text()}`)
  }
  const contentType = file.metadata.mimetype ?? download.headers.get('content-type') ?? 'application/octet-stream'
  const upload = await fetch(objectUrl(targetUrl, file.path, ''), {
    method: 'POST',
    headers: {
      ...headers(targetKey),
      'Content-Type': contentType,
      'x-upsert': 'true',
    },
    body: await download.arrayBuffer(),
  })
  if (!upload.ok) {
    throw new Error(`Destino ${upload.status}: ${await upload.text()}`)
  }
}

const files = await allFiles()
console.log(`Objetos encontrados en ${bucket}: ${files.length}`)
if (!apply) {
  console.log('Simulación solamente. Repite con --apply para copiarlos conservando sus rutas.')
  process.exit(0)
}

let copied = 0
let failed = 0
let next = 0
async function worker() {
  while (next < files.length) {
    const file = files[next++]
    try {
      await copyOne(file)
      copied++
      if (copied % 25 === 0 || copied + failed === files.length) {
        console.log(`Copiados ${copied}/${files.length}; fallidos: ${failed}`)
      }
    } catch (error) {
      failed++
      console.error(`Falló ${file.path}: ${error.message}`)
    }
  }
}

await Promise.all(Array.from({ length: 4 }, worker))
console.log(`Terminado. Copiados: ${copied}; fallidos: ${failed}.`)
if (failed) process.exitCode = 1
