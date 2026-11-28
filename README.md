# ibadan-directory

A single-page photo and video archive of previous Padà activations (React + Vite + TypeScript),
hosted on S3 + CloudFront. Design: [docs/superpowers/specs/2026-11-28-previous-archive-design.md](docs/superpowers/specs/2026-11-28-previous-archive-design.md).

## Run locally

```bash
npm install
npm run dev
```

## Adding photos and videos

Originals live in the private S3 bucket `ibadan-directory-originals`. First-time AWS setup:
[docs/aws-setup.md](docs/aws-setup.md).

1. Upload originals (JPG, PNG, HEIC, MOV, MP4) to the bucket, in the S3 console or with:

   ```bash
   aws s3 sync ~/path/to/new-photos s3://ibadan-directory-originals/ --profile ibadan
   ```

2. Process them:

   ```bash
   AWS_PROFILE=ibadan npm run media
   ```

   This downloads new or changed originals, writes web-ready files to `public/media/` (photos at
   640/1280/2048 px in AVIF, WebP and JPEG; videos as muted MP4 with a poster), and updates
   `src/data/media-manifest.json`. Unchanged files are skipped, so re-running is fast.

3. Commit the updated `src/data/media-manifest.json`.

To set order and alt text, put a `media.json` at the root of the bucket:

```json
{
  "order": ["DSCF9151.JPG", "IMG_0216.MOV"],
  "items": { "DSCF9151.JPG": { "alt": "Guests around the striped table" } }
}
```

Files not listed in `order` follow, alphabetically. To try files before uploading them, point the
script at a local folder:

```bash
MEDIA_LOCAL_DIR=~/Desktop/test-photos npm run media
```
