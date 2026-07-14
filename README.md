# Liked ♥ My Reel

Burn a fake "a celebrity liked my reel" overlay into any video. Drop in footage,
type a few handles, position the overlay, and download a new MP4 with the
graphics composited in (audio untouched).

Two overlay styles:

- **Floating hearts** (default) — a cluster of circular profile pictures, each
  with a gradient heart sticker (vector recreation of `Heart.png`), drifting
  gently in the corner (matches the reference image in this repo).
- **Notification** — stacked "**username** liked your reel." notification pills.

> For parody & memes among friends. Real people didn't really like your reel —
> don't pass it off as if they did.

## Run it

```bash
npm install
npm start
```

Then open **http://localhost:4321**.

No system ffmpeg needed — the `ffmpeg-static` package bundles the binary.

## How it works

- **Frontend** (`public/`): the notification overlay is drawn on a `<canvas>` in the
  video's *native* pixel coordinates, so the live preview is pixel-identical to the
  final render. On render, the same drawing routine produces a full-resolution
  transparent PNG that's uploaded alongside the video.
- **Server** (`server.js`):
  - `GET /api/avatar/:username` — fetches the profile picture from Instagram's public
    web-profile endpoint (shelling out to the system `curl`, since Instagram rejects
    Node's TLS fingerprint) and proxies it same-origin so the canvas can export.
    If a picture can't be fetched, click the chip in the UI to upload one manually.
  - `POST /api/render` — composites the PNG over the video with ffmpeg
    (`overlay` + alpha `fade` in/out, `enable='between(t,start,end)'`), re-encodes
    video with libx264, and copies the audio stream untouched.

## Notes

- Avatar lookups hit an unofficial Instagram endpoint; it can rate-limit or break at
  any time. The manual photo upload per chip is the fallback.
- Rendered files land in `output/`, uploads are temp files in `uploads/` and are
  deleted after each render.
