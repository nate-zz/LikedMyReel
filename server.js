const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');

const app = express();
const PORT = process.env.PORT || 4321;

const UPLOADS = path.join(__dirname, 'uploads');
const OUTPUT = path.join(__dirname, 'output');
fs.mkdirSync(UPLOADS, { recursive: true });
fs.mkdirSync(OUTPUT, { recursive: true });

const upload = multer({
  dest: UPLOADS,
  limits: { fileSize: 800 * 1024 * 1024 },
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/output', express.static(OUTPUT));

// ---------------------------------------------------------------------------
// Avatar proxy — pulls the profile picture from Instagram's public
// web-profile endpoint. Instagram rejects Node's TLS fingerprint (400) but
// accepts curl's, so the fetch shells out to the system curl. Proxied through
// this server so the browser canvas that composites the overlay stays
// same-origin (a foreign-origin image would taint the canvas and block PNG
// export).
// ---------------------------------------------------------------------------

const avatarCache = new Map(); // username -> { buf, type, at }
const AVATAR_TTL = 1000 * 60 * 30;

function curlFetch(url, extraArgs = []) {
  return new Promise((resolve, reject) => {
    const proc = spawn('curl', [
      '-sL',
      '--max-time', '10',
      '--fail',
      ...extraArgs,
      url,
    ]);
    const chunks = [];
    proc.stdout.on('data', (d) => chunks.push(d));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error(`curl exited ${code} for ${url}`));
      resolve(Buffer.concat(chunks));
    });
  });
}

async function fetchInstagramAvatar(username) {
  const buf = await curlFetch(
    `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    ['-H', 'x-ig-app-id: 936619743392459']
  );
  const json = JSON.parse(buf.toString('utf8'));
  const url =
    json?.data?.user?.profile_pic_url_hd || json?.data?.user?.profile_pic_url;
  if (!url) throw new Error('no profile_pic_url in response');
  const img = await curlFetch(url);
  if (!img.length) throw new Error('empty avatar image');
  return { buf: img, type: 'image/jpeg' };
}

app.get('/api/avatar/:username', async (req, res) => {
  const username = String(req.params.username)
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, '');
  if (!username) return res.status(400).json({ error: 'bad username' });

  const cached = avatarCache.get(username);
  if (cached && Date.now() - cached.at < AVATAR_TTL) {
    res.set('content-type', cached.type);
    return res.send(cached.buf);
  }

  try {
    const { buf, type } = await fetchInstagramAvatar(username);
    avatarCache.set(username, { buf, type, at: Date.now() });
    res.set('content-type', type);
    return res.send(buf);
  } catch (err) {
    res.status(404).json({ error: 'avatar not found' });
  }
});

// ---------------------------------------------------------------------------
// Render — receives the source video plus one transparent PNG per overlay
// element (drawn by the client in the video's native pixel scale) and burns
// them in with ffmpeg. Each overlay carries its base position and optional
// sine-drift motion params (amplitude/period/phase per axis), which become
// time-varying x/y expressions on the overlay filter — that's what makes the
// stickers float in the final file. Audio is copied untouched.
// ---------------------------------------------------------------------------

app.post(
  '/api/render',
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'overlays', maxCount: 8 },
  ]),
  (req, res) => {
    const video = req.files?.video?.[0];
    const overlays = req.files?.overlays || [];
    const cleanup = () => {
      if (video) fs.unlink(video.path, () => {});
      overlays.forEach((o) => fs.unlink(o.path, () => {}));
    };

    let params = {};
    try {
      params = JSON.parse(req.body.params || '{}');
    } catch {}
    const items = Array.isArray(params.items) ? params.items : [];

    if (!video || !overlays.length || items.length !== overlays.length) {
      cleanup();
      return res
        .status(400)
        .json({ error: 'video, overlays and matching params are required' });
    }

    // everything that reaches the filtergraph goes through num() so only
    // plain numbers are ever interpolated into ffmpeg expressions
    const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
    const start = Math.max(0, num(params.start));
    const duration = Math.max(0.5, num(params.duration, 5));
    const end = start + duration;
    const fade = 0.35;

    const parts = [];
    let prev = '0:v';
    overlays.forEach((o, i) => {
      const it = items[i] || {};
      const x = num(it.x);
      const y = num(it.y);
      const ax = num(it.ax);
      const ay = num(it.ay);
      const px = Math.max(0.5, num(it.px, 4));
      const py = Math.max(0.5, num(it.py, 4));
      const phx = num(it.phx);
      const phy = num(it.phy);

      parts.push(
        `[${i + 1}:v]format=rgba,` +
          `fade=t=in:st=${start}:d=${fade}:alpha=1,` +
          `fade=t=out:st=${Math.max(start, end - fade)}:d=${fade}:alpha=1[s${i}]`
      );
      const xe = ax ? `${x}+${ax}*sin(2*PI*t/${px}+${phx})` : `${x}`;
      const ye = ay ? `${y}+${ay}*sin(2*PI*t/${py}+${phy})` : `${y}`;
      parts.push(
        `[${prev}][s${i}]overlay=x='${xe}':y='${ye}':enable='between(t,${start},${end})'[v${i}]`
      );
      prev = `v${i}`;
    });

    const id = crypto.randomBytes(5).toString('hex');
    const outFile = path.join(OUTPUT, `reel-${id}.mp4`);

    const args = [
      '-y',
      '-i', video.path,
      ...overlays.flatMap((o) => ['-loop', '1', '-i', o.path]),
      '-filter_complex', parts.join(';'),
      '-map', `[${prev}]`,
      '-map', '0:a?',
      '-c:a', 'copy',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '19',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-shortest',
      outFile,
    ];

    const proc = spawn(ffmpegPath, args);
    let stderr = '';
    proc.stderr.on('data', (d) => (stderr += d.toString()));

    proc.on('close', (code) => {
      cleanup();
      if (code !== 0) {
        console.error('ffmpeg failed:\n' + stderr.slice(-2000));
        return res.status(500).json({ error: 'render failed' });
      }
      res.json({ url: `/output/${path.basename(outFile)}` });
    });

    proc.on('error', (err) => {
      console.error('ffmpeg spawn error', err);
      res.status(500).json({ error: 'ffmpeg could not start' });
    });
  }
);

app.listen(PORT, () => {
  console.log(`Influencer Liked My Reel → http://localhost:${PORT}`);
});
