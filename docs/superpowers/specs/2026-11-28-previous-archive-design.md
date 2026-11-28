# Padà "Previous" archive — design

Status: agreed in conversation on 2026-11-28. Scaffold and media script built first at the
owner's request; layout, scroll and AWS infrastructure follow.

## Intent

A single-page photo and video archive of previous Padà activations, extending
padalagos.com/previous. It should feel like a gallery: dense, image-first, and fast to load,
on connections in Nigeria as well as abroad.

## Goals

- One page, exactly one viewport tall (100vh). The page never scrolls; the grid of image
  columns scrolls inside that frame, with animation.
- Padà's look: white background, the outlined display heading ("PREVIOUS"), clean
  sans-serif text, photographer credits.
- Savee-style layout: a dense masonry grid (more columns, tighter gaps than the current
  3-column Padà page), mixing photos and muted, looping videos.
- High-quality photos that load quickly and are cached for a long time.
- Adding media = upload originals to S3, run one command.

## Non-goals

- Other pages, navigation, search, accounts, a CMS.
- Copying Savee's branding or UI chrome (logo, sidebar icons, "Get Pro", search bar).

## Anti-goals

- Serving camera originals (up to ~16 MB) to visitors.
- Layout shift as images load.
- Janky scrolling on mid-range phones.

## Approaches considered

**Media processing**

1. *Build-time processing (chosen).* A script reads originals from S3, writes a few sizes of
   each photo in modern formats plus a manifest. Simple, cheap, predictable. Fits a curated
   archive of tens to hundreds of items.
2. *On-demand resizing (CloudFront + Lambda image handler).* More AWS setup and cost; only
   worth it for thousands of images or arbitrary sizes.

**Media source**

1. *S3 bucket `ibadan-directory-originals` (chosen).* One cloud, the owner already knows S3.
2. *Google Drive via API.* Needs a Google Cloud project, Drive API, service account and key.
   Drive can stay as the hand-off point from photographers; chosen files are copied to S3.

**Scroll**

1. *Lenis + GSAP driving column transforms inside a fixed 100vh frame (chosen).* Smooth,
   GPU-friendly, well-tested on mobile.
2. *Hand-written scroll handling.* Fewer dependencies, more jitter to fix by hand.

## Decisions

- Stack: React + Vite + TypeScript.
- Hosting: S3 (private) + CloudFront with Origin Access Control. CloudFront URL first; a
  custom subdomain later (that needs an ACM certificate in us-east-1).
- Infrastructure as code with AWS CDK. GitHub Actions deploys `dev` to a preview distribution
  and `main` to production.
- Media pipeline (`npm run media`):
  - Photos: EXIF-rotated, widths 640 / 1280 / 2048 (never upscaled), AVIF + WebP + JPEG,
    a tiny blurred placeholder, and exact dimensions. HEIC converted first.
  - Videos: MOV → H.264 MP4 (max 1280 wide, muted, faststart) plus a poster image.
  - Filenames carry a content hash so they can be cached for a year (`immutable`).
  - Output: `public/media/` (not committed) and `src/data/media-manifest.json` (committed).
  - Optional `media.json` in the originals bucket gives per-file alt text and order.
- Credits: Photographs by Emmanuel Nwafor & Tobi Lesi.
- Columns: 6 desktop, 4 tablet, 2 mobile (owner may adjust).
- Scroll feel (proposed, owner may correct): columns scroll together at slightly different
  speeds (gentle parallax); tiles fade and lift in on entry; reduced-motion users get plain
  scrolling.
- Header: slim strip inside the 100vh frame — "PREVIOUS" left, credits right.
- Fonts: Padà's licensed files if provided, otherwise free stand-ins.

## Left to the builder

- Exact gap sizes, easing curves and parallax factors (tune by eye).
- Loading priority for first-screen tiles; videos play only while visible.
- Whether media upload is part of CI or a separate `media:upload` command.
