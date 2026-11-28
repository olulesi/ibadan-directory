import manifest from './data/media-manifest.json'
import type { MediaManifest } from './types/media'

const media = manifest as MediaManifest

// Placeholder view: proves the manifest and media files load.
// The real 100vh masonry + scroll animation replaces this next.
export default function App() {
  return (
    <main className="page">
      <header className="header">
        <h1>Previous</h1>
        <p>Photographs by Emmanuel Nwafor &amp; Tobi Lesi.</p>
      </header>

      {media.items.length === 0 ? (
        <p className="empty">No media yet. Run <code>npm run media</code>.</p>
      ) : (
        <div className="grid">
          {media.items.map((item) =>
            item.type === 'image' ? (
              <picture key={item.id}>
                <source type="image/avif" srcSet={item.sources.avif.map((s) => `${s.src} ${s.width}w`).join(', ')} sizes="(min-width: 1024px) 16vw, 50vw" />
                <source type="image/webp" srcSet={item.sources.webp.map((s) => `${s.src} ${s.width}w`).join(', ')} sizes="(min-width: 1024px) 16vw, 50vw" />
                <img src={item.sources.jpeg[0].src} width={item.width} height={item.height} alt={item.alt} loading="lazy" decoding="async" />
              </picture>
            ) : (
              <video key={item.id} src={item.src} poster={item.poster} width={item.width} height={item.height} muted loop playsInline autoPlay aria-label={item.alt} />
            ),
          )}
        </div>
      )}
    </main>
  )
}
