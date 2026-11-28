/**
 * Media pipeline: originals in S3 -> web-ready files + manifest.
 *
 *   npm run media
 *
 * 1. Lists every photo/video in the originals bucket.
 * 2. Downloads new or changed files into .cache/originals/ (skips unchanged ones by ETag).
 * 3. Photos: 640/1280/2048 px (never upscaled) as AVIF, WebP and JPEG, plus a tiny placeholder.
 *    Videos: muted H.264 MP4 (max 1280 px wide) plus a poster image.
 * 4. Writes the files to public/media/ and the list to src/data/media-manifest.json.
 *
 * Optional `media.json` at the root of the bucket sets order and alt text:
 *   { "order": ["DSCF9151.JPG"], "items": { "DSCF9151.JPG": { "alt": "Guests at the table" } } }
 *
 * Env: MEDIA_ORIGINALS_BUCKET (default ibadan-directory-originals),
 *      MEDIA_ORIGINALS_PREFIX (default ""), AWS_PROFILE / AWS_REGION as usual.
 *      MEDIA_LOCAL_DIR=/some/folder reads originals from a local folder instead of S3
 *      (handy for trying files before uploading them).
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3'
import ffmpegPath from 'ffmpeg-static'
import heicConvert from 'heic-convert'
import sharp from 'sharp'
import type { ImageItem, MediaItem, MediaManifest, VideoItem } from '../src/types/media.ts'

const run = promisify(execFile)

const BUCKET = process.env.MEDIA_ORIGINALS_BUCKET ?? 'ibadan-directory-originals'
const PREFIX = process.env.MEDIA_ORIGINALS_PREFIX ?? ''
const LOCAL_DIR = process.env.MEDIA_LOCAL_DIR ? path.resolve(process.env.MEDIA_LOCAL_DIR) : null
const ROOT = path.resolve(import.meta.dirname, '..')
const CACHE_DIR = path.join(ROOT, '.cache', 'originals')
const STATE_FILE = path.join(ROOT, '.cache', 'state.json')
const OUT_DIR = path.join(ROOT, 'public', 'media')
const MANIFEST_FILE = path.join(ROOT, 'src', 'data', 'media-manifest.json')
const PUBLIC_PREFIX = '/media'

const IMAGE_WIDTHS = [640, 1280, 2048]
const VIDEO_MAX_WIDTH = 1280
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.heic', '.heif'])
const VIDEO_EXT = new Set(['.mov', '.mp4', '.m4v'])

type Original = { key: string; etag: string; kind: 'image' | 'video'; localPath?: string }
type Sidecar = { order?: string[]; items?: Record<string, { alt?: string }> }

const s3 = new S3Client({
  region: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? 'us-east-1',
  followRegionRedirects: true,
})

async function main() {
  await mkdir(CACHE_DIR, { recursive: true })
  await mkdir(OUT_DIR, { recursive: true })
  await mkdir(path.dirname(MANIFEST_FILE), { recursive: true })

  console.log(LOCAL_DIR ? `Reading ${LOCAL_DIR}` : `Listing s3://${BUCKET}/${PREFIX}`)
  const { originals, sidecar } = LOCAL_DIR ? await listLocalOriginals(LOCAL_DIR) : await listOriginals()
  console.log(`Found ${originals.length} media files`)

  const state: Record<string, string> = await readJson(STATE_FILE, {})
  const previous: MediaManifest = await readJson(MANIFEST_FILE, { generatedAt: '', items: [] })
  const previousById = new Map(previous.items.map((item) => [item.id, item]))

  const usedIds = new Set<string>()
  const items: MediaItem[] = []

  for (const original of sortOriginals(originals, sidecar)) {
    const name = path.posix.basename(original.key)
    const id = uniqueId(slug(name.replace(/\.[^.]+$/, '')), usedIds)
    const hash = createHash('sha1').update(original.etag).digest('hex').slice(0, 8)
    const alt = sidecar.items?.[name]?.alt ?? ''

    const reused = previousById.get(id)
    if (reused && outputsExist(reused, hash)) {
      items.push({ ...reused, alt })
      console.log(`  = ${name} (unchanged)`)
      continue
    }

    const localFile = original.localPath ?? path.join(CACHE_DIR, original.key)
    if (!original.localPath && (state[original.key] !== original.etag || !existsSync(localFile))) {
      console.log(`  ↓ ${name}`)
      await download(original.key, localFile)
      state[original.key] = original.etag
      await writeJson(STATE_FILE, state)
    }

    console.log(`  ⚙ ${name}`)
    const base = `${id}-${hash}`
    items.push(
      original.kind === 'image'
        ? await processImage(localFile, base, id, alt)
        : await processVideo(localFile, base, id, alt),
    )
  }

  const manifest: MediaManifest = { generatedAt: new Date().toISOString(), items }
  await writeJson(MANIFEST_FILE, manifest)
  const removed = await removeStaleOutputs(items)
  console.log(`Wrote ${items.length} items to ${path.relative(ROOT, MANIFEST_FILE)}`)
  if (removed) console.log(`Removed ${removed} stale files from public/media`)
}

async function listOriginals(): Promise<{ originals: Original[]; sidecar: Sidecar }> {
  const originals: Original[] = []
  let sidecar: Sidecar = {}
  let token: string | undefined
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket: BUCKET, Prefix: PREFIX, ContinuationToken: token }),
    )
    for (const obj of page.Contents ?? []) {
      if (!obj.Key || !obj.ETag || obj.Key.endsWith('/')) continue
      if (obj.Key === `${PREFIX}media.json`) {
        sidecar = JSON.parse(await getText(obj.Key))
        continue
      }
      const ext = path.extname(obj.Key).toLowerCase()
      const kind = IMAGE_EXT.has(ext) ? 'image' : VIDEO_EXT.has(ext) ? 'video' : null
      if (!kind) {
        console.warn(`  ! skipping unsupported file ${obj.Key}`)
        continue
      }
      originals.push({ key: obj.Key, etag: obj.ETag.replaceAll('"', ''), kind })
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined
  } while (token)
  return { originals, sidecar }
}

async function listLocalOriginals(dir: string): Promise<{ originals: Original[]; sidecar: Sidecar }> {
  const originals: Original[] = []
  let sidecar: Sidecar = {}
  for (const name of (await readdir(dir)).sort()) {
    const full = path.join(dir, name)
    if (name === 'media.json') {
      sidecar = JSON.parse(await readFile(full, 'utf8'))
      continue
    }
    const ext = path.extname(name).toLowerCase()
    const kind = IMAGE_EXT.has(ext) ? 'image' : VIDEO_EXT.has(ext) ? 'video' : null
    if (!kind) continue
    const etag = createHash('md5').update(await readFile(full)).digest('hex')
    originals.push({ key: name, etag, kind, localPath: full })
  }
  return { originals, sidecar }
}

function sortOriginals(originals: Original[], sidecar: Sidecar): Original[] {
  const order = new Map((sidecar.order ?? []).map((name, i) => [name, i]))
  const rank = (o: Original) => order.get(path.posix.basename(o.key)) ?? Number.MAX_SAFE_INTEGER
  return [...originals].sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key))
}

async function download(key: string, dest: string) {
  const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
  if (!res.Body) throw new Error(`Empty body for ${key}`)
  await mkdir(path.dirname(dest), { recursive: true })
  await writeFile(dest, await res.Body.transformToByteArray())
}

async function getText(key: string): Promise<string> {
  const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
  return (await res.Body?.transformToString()) ?? ''
}

async function processImage(file: string, base: string, id: string, alt: string): Promise<ImageItem> {
  let input: Buffer = await readFile(file)
  if (/\.hei[cf]$/i.test(file)) {
    // sharp's prebuilt binaries can't decode HEIC, so convert to a max-quality JPEG first.
    input = Buffer.from(await heicConvert({ buffer: input, format: 'JPEG', quality: 1 }))
  }

  const meta = await sharp(input).metadata()
  const rotated = (meta.orientation ?? 1) >= 5
  const width = rotated ? meta.height : meta.width
  const height = rotated ? meta.width : meta.height
  if (!width || !height) throw new Error(`Could not read size of ${file}`)

  const widths = [...new Set(IMAGE_WIDTHS.map((w) => Math.min(w, width)))]
  const sources: ImageItem['sources'] = { avif: [], webp: [], jpeg: [] }

  for (const w of widths) {
    const resized = () => sharp(input).rotate().resize({ width: w })
    const out = (ext: string) => `${base}-${w}.${ext}`
    await resized().avif({ quality: 55, effort: 4 }).toFile(path.join(OUT_DIR, out('avif')))
    await resized().webp({ quality: 80 }).toFile(path.join(OUT_DIR, out('webp')))
    await resized().jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(OUT_DIR, out('jpg')))
    sources.avif.push({ src: `${PUBLIC_PREFIX}/${out('avif')}`, width: w })
    sources.webp.push({ src: `${PUBLIC_PREFIX}/${out('webp')}`, width: w })
    sources.jpeg.push({ src: `${PUBLIC_PREFIX}/${out('jpg')}`, width: w })
  }

  return {
    type: 'image',
    id,
    alt,
    width,
    height,
    placeholder: await placeholder(input),
    sources,
  }
}

async function processVideo(file: string, base: string, id: string, alt: string): Promise<VideoItem> {
  if (!ffmpegPath) throw new Error('ffmpeg-static has no binary for this platform')
  const scale = `scale='min(${VIDEO_MAX_WIDTH},iw)':-2`
  const videoName = `${base}.mp4`
  const posterJpg = path.join(CACHE_DIR, `${base}-poster.jpg`)

  // prettier-ignore
  await run(ffmpegPath, [
    '-y', '-i', file, '-an', '-vf', scale,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', path.join(OUT_DIR, videoName),
  ], { maxBuffer: 64 * 1024 * 1024 })
  // prettier-ignore
  await run(ffmpegPath, [
    '-y', '-ss', '0.5', '-i', file, '-frames:v', '1', '-vf', scale, '-q:v', '2', posterJpg,
  ], { maxBuffer: 64 * 1024 * 1024 })

  const posterName = `${base}-poster.webp`
  const info = await sharp(posterJpg).webp({ quality: 80 }).toFile(path.join(OUT_DIR, posterName))

  return {
    type: 'video',
    id,
    alt,
    width: info.width,
    height: info.height,
    placeholder: await placeholder(await readFile(posterJpg)),
    src: `${PUBLIC_PREFIX}/${videoName}`,
    poster: `${PUBLIC_PREFIX}/${posterName}`,
  }
}

async function placeholder(input: Buffer): Promise<string> {
  const buf = await sharp(input).rotate().resize({ width: 24 }).webp({ quality: 40 }).toBuffer()
  return `data:image/webp;base64,${buf.toString('base64')}`
}

function outputFiles(item: MediaItem): string[] {
  const srcs =
    item.type === 'image'
      ? [...item.sources.avif, ...item.sources.webp, ...item.sources.jpeg].map((s) => s.src)
      : [item.src, item.poster]
  return srcs.map((src) => path.posix.basename(src))
}

function outputsExist(item: MediaItem, hash: string): boolean {
  const files = outputFiles(item)
  return files.length > 0 && files.every((f) => f.includes(`-${hash}`) && existsSync(path.join(OUT_DIR, f)))
}

async function removeStaleOutputs(items: MediaItem[]): Promise<number> {
  const keep = new Set(items.flatMap(outputFiles))
  let removed = 0
  for (const file of await readdir(OUT_DIR)) {
    if (!keep.has(file)) {
      await rm(path.join(OUT_DIR, file))
      removed++
    }
  }
  return removed
}

function slug(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, '-and-')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'media'
  )
}

function uniqueId(id: string, used: Set<string>): string {
  let candidate = id
  for (let n = 2; used.has(candidate); n++) candidate = `${id}-${n}`
  used.add(candidate)
  return candidate
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

async function writeJson(file: string, data: unknown) {
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`)
}

main().catch((err) => {
  if (err?.name === 'AccessDenied' || err?.Code === 'AccessDenied') {
    console.error(
      `\nAccess denied to s3://${BUCKET}. Check which AWS identity you're using ` +
        `(aws sts get-caller-identity) and that it can s3:ListBucket and s3:GetObject on this bucket.`,
    )
  } else {
    console.error(err)
  }
  process.exit(1)
})
