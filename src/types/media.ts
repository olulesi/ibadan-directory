// Shape of src/data/media-manifest.json, written by scripts/process-media.ts.

export type ImageSource = { src: string; width: number }

export type ImageItem = {
  type: 'image'
  id: string
  alt: string
  width: number
  height: number
  /** Tiny blurred preview as a data: URL, shown while the real image loads. */
  placeholder: string
  sources: {
    avif: ImageSource[]
    webp: ImageSource[]
    jpeg: ImageSource[]
  }
}

export type VideoItem = {
  type: 'video'
  id: string
  alt: string
  width: number
  height: number
  placeholder: string
  src: string
  poster: string
}

export type MediaItem = ImageItem | VideoItem

export type MediaManifest = {
  generatedAt: string
  items: MediaItem[]
}
