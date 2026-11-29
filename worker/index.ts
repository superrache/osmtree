// Cloudflare Worker: API routes (static files of dist/ are served by the assets binding, see wrangler.toml)
//
// POST /api/plantnet-identify relays an identification request to the Pl@ntNet API so that the API key stays server-side.
// Response contract (unchanged from the former Express server):
// Optional `lat`/`lon` fields select the closest regional Pl@ntNet flora (KT project), else all the floras.
//   success -> {results, project: {id, title}}
//   error   -> {error: 20 (bad request) | 21 (Pl@ntNet API error) | 22 (network/unknown error), data?}

interface Env {
    PLANTNET_API_KEY: string
}

const MAX_FILE_SIZE = 12 * 1024 * 1024 // 12 MB per image
const MAX_IMAGES = 5 // Pl@ntNet limit
const IMAGE_NAME_REGEX = /\.(jpe?g|png)$/i // Pl@ntNet accepts only png and jpeg files
const PLANTNET_API = 'https://my-api.plantnet.org/v2'
const DEFAULT_PROJECT = { id: 'all', title: '' }
const WORLD_PROJECT_ID = 'k-world-flora' // union of all the KT floras: same as "all"
const PROJECTS_CACHE_TTL_S = 7 * 24 * 3600 // the floras list hardly changes

type Project = { id: string, title: string }

const parseCoordinate = (value: File | string | null, max: number): number | undefined => {
    if (typeof value !== 'string' || value === '') return undefined
    const n = Number(value)
    return Number.isFinite(n) && Math.abs(n) <= max ? n : undefined
}

// the closest regional flora (KT project, "k-" prefix), or "all"
// cached per ~10 km cell (floras are TDWG regions); the cache key has no api key
const findProject = async (lat: number, lon: number, lang: string, env: Env): Promise<Project> => {
    const cellLat = lat.toFixed(1)
    const cellLon = lon.toFixed(1)
    const cacheKey = new Request(`https://osmtree.cache/plantnet-projects?lat=${cellLat}&lon=${cellLon}&lang=${encodeURIComponent(lang)}`)
    const cache = caches.default
    try {
        let response = await cache.match(cacheKey)
        if (response === undefined) {
            const url = new URL(`${PLANTNET_API}/projects`)
            url.searchParams.set('api-key', env.PLANTNET_API_KEY)
            url.searchParams.set('lat', cellLat)
            url.searchParams.set('lon', cellLon)
            url.searchParams.set('lang', lang)
            url.searchParams.set('type', 'kt')
            const apiResponse = await fetch(url)
            if (!apiResponse.ok) throw new Error(`HTTP ${apiResponse.status}`)
            const projects = await apiResponse.json<Project[]>()
            response = Response.json(projects, { headers: { 'Cache-Control': `max-age=${PROJECTS_CACHE_TTL_S}` } })
            await cache.put(cacheKey, response.clone())
        }
        const projects = await response.json<Project[]>()
        // ordered by proximity
        const project = Array.isArray(projects)
            ? projects.find((p) => typeof p?.id === 'string' && p.id.startsWith('k-') && p.id !== WORLD_PROJECT_ID)
            : undefined
        return project !== undefined ? { id: project.id, title: project.title ?? project.id } : DEFAULT_PROJECT
    } catch (error) {
        console.error('plantnet projects lookup failed, using all the floras', error)
        return DEFAULT_PROJECT
    }
}

const identify = async (project: string, organs: string[], images: File[], lang: string, env: Env) => {
    // one organ per image, in the same order
    const form = new FormData()
    images.forEach((image, i) => {
        form.append('organs', organs[i])
        form.append('images', image, image.name)
    })

    const url = new URL(`${PLANTNET_API}/identify/${encodeURIComponent(project)}`)
    url.searchParams.set('api-key', env.PLANTNET_API_KEY)
    url.searchParams.set('include-related-images', 'true')
    url.searchParams.set('lang', lang)

    const response = await fetch(url, { method: 'POST', body: form })
    const data = await response.json<{ results?: unknown, bestMatch?: string }>().catch(() => undefined)
    return { response, data }
}

const plantnetIdentify = async (request: Request, env: Env): Promise<Response> => {
    if (!env.PLANTNET_API_KEY) {
        console.error('PLANTNET_API_KEY is not set')
        return Response.json({ error: 22, data: { message: 'server misconfiguration' } })
    }

    let organs: string[], lang: string, images: File[], lat: number | undefined, lon: number | undefined
    try {
        const body = await request.formData()
        const organsValues = body.getAll('organs')
        const langValue = body.get('lang')
        const imageValues = body.getAll('image')
        if (typeof langValue !== 'string' || langValue === '') throw new Error('lang required')
        if (imageValues.length === 0 || imageValues.length > MAX_IMAGES) throw new Error(`1 to ${MAX_IMAGES} images required`)
        if (organsValues.length !== imageValues.length) throw new Error('one organ per image required')
        for (const organ of organsValues) {
            if (typeof organ !== 'string' || organ === '') throw new Error('organs required')
        }
        for (const image of imageValues) {
            if (!(image instanceof File)) throw new Error('image file required')
            if (!IMAGE_NAME_REGEX.test(image.name)) throw new Error('only jpeg and png images are allowed')
            if (image.size > MAX_FILE_SIZE) throw new Error('image too large')
        }
        lat = parseCoordinate(body.get('lat'), 90)
        lon = parseCoordinate(body.get('lon'), 180)
        organs = organsValues as string[]
        lang = langValue
        images = imageValues as File[]
    } catch (error) {
        console.error('plantnet-identify bad request:', error)
        return Response.json({ error: 20 })
    }

    const project = lat !== undefined && lon !== undefined ? await findProject(lat, lon, lang, env) : DEFAULT_PROJECT
    const totalSize = images.reduce((size, image) => size + image.size, 0)
    console.log(`plantnet identification organs ${organs.join(',')} lang ${lang} project ${project.id} for ${images.length} image(s) of ${totalSize}B`)

    try {
        let result = await identify(project.id, organs, images, lang, env)
        let usedProject = project
        // 404: no species found in the regional flora (e.g. an exotic ornamental tree), try all the floras
        if (result.response.status === 404 && project.id !== DEFAULT_PROJECT.id) {
            console.log(`no result in ${project.id}, trying all the floras`)
            result = await identify(DEFAULT_PROJECT.id, organs, images, lang, env)
            usedProject = DEFAULT_PROJECT
        }
        const { response, data } = result
        if (!response.ok || data === undefined) {
            console.error('plantnet API error', response.status, data)
            return Response.json({ error: 21, data: data ?? { message: `HTTP ${response.status}` } })
        }
        console.log('success, best match:', data.bestMatch)
        return Response.json({ results: data.results, project: usedProject })
    } catch (error) {
        console.error('plantnet API call failed', error)
        return Response.json({ error: 22, data: { message: 'unknown error from plantnet API call' } })
    }
}

export default {
    async fetch(request, env) {
        const { pathname } = new URL(request.url)
        if (pathname === '/api/plantnet-identify') {
            if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } })
            return plantnetIdentify(request, env)
        }
        return new Response('Not Found', { status: 404 })
    }
} satisfies ExportedHandler<Env>
