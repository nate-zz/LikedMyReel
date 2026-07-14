'use strict';

/* ————————————————————————————— state ————————————————————————————— */

const state = {
  videoFile: null,
  users: [], // { name, img: HTMLImageElement|null, status: 'loading'|'ok'|'failed' }
  style: 'floating', // 'floating' (reference-style avatar cluster) | 'pill'
  corner: 'bl',
  scale: 1,
  start: 0.5,
  duration: 4,
};

const $ = (id) => document.getElementById(id);

const dropzone = $('dropzone');
const videoInput = $('video-input');
const dzMeta = $('dz-meta');
const previewVideo = $('preview-video');
const stageEmpty = $('stage-empty');
const overlayCanvas = $('overlay-canvas');
const octx = overlayCanvas.getContext('2d');
const handleForm = $('handle-form');
const handleInput = $('handle-input');
const chipsEl = $('chips');
const chipAvatarInput = $('chip-avatar-input');
const renderBtn = $('render-btn');
const rbSub = $('rb-sub');
const resultEl = $('result');
const resultVideo = $('result-video');
const downloadLink = $('download-link');

const HEART_PATH = new Path2D(
  'M12 21s-7.5-4.9-10-9.2C.4 8.9 1.7 5 5.3 4.3 7.6 3.8 9.8 5 12 7.6 14.2 5 16.4 3.8 18.7 4.3c3.6.7 4.9 4.6 3.3 7.5C19.5 16.1 12 21 12 21Z'
);

/* ——————————————————————— overlay drawing ———————————————————————
   Drawn in native video pixels. The exact same routine paints the live
   preview canvas and the full-res PNG sent to ffmpeg, so the preview is
   pixel-identical to the final render. All metrics are scaled off a
   1080-wide reference frame. */

function drawOverlay(ctx, W, H, t = 0) {
  ctx.clearRect(0, 0, W, H);
  if (!state.users.length) return;
  if (state.style === 'floating') drawFloatingCluster(ctx, W, H, t);
  else drawPills(ctx, W, H);
}

/* Reference style: circular profile pictures with heart-emoji stickers,
   grouped in a loose cluster hugging the chosen corner. Each sticker drifts
   on its own slow sine path (different period & phase per sticker) so the
   cluster feels alive. The same offsets/amplitudes are sent to ffmpeg as
   overlay x/y expressions, so the export animates identically. */

// cluster offsets from the corner anchor, in avatar units (uniform size)
const CLUSTER = [
  { dx: 0.0, dy: 0.0, s: 1.0 },
  { dx: 1.15, dy: -0.5, s: 1.0 },
  { dx: 0.35, dy: -1.15, s: 1.0 },
  { dx: 1.5, dy: -1.65, s: 1.0 },
];

// drift: amplitude in sticker-size units, period in seconds, phase in radians
const FLOAT = [
  { ax: 0.05, ay: 0.08, px: 3.6, py: 4.6, phx: 0.0, phy: 1.2 },
  { ax: 0.06, ay: 0.07, px: 4.2, py: 3.4, phx: 1.9, phy: 4.1 },
  { ax: 0.045, ay: 0.075, px: 3.1, py: 4.0, phx: 3.7, phy: 0.6 },
  { ax: 0.055, ay: 0.065, px: 4.8, py: 3.8, phx: 5.3, phy: 2.4 },
];

// base positions and per-sticker drift params, in native video pixels
function layoutCluster(W, H) {
  const S = (W / 1080) * state.scale;
  const av = 124 * S;
  const top = state.corner === 'tl' || state.corner === 'tr';
  const left = state.corner === 'tl' || state.corner === 'bl';
  const marginX = W * 0.045;
  // bottom clusters ride 15% of the frame height above the corner, clearing
  // the caption/handle zone of the Reels UI
  const marginY = top ? H * 0.055 : H * 0.205;

  return state.users.map((user, i) => {
    const c = CLUSTER[i % CLUSTER.length];
    const f = FLOAT[i % FLOAT.length];
    const size = av * c.s;
    const x = left
      ? marginX + c.dx * av
      : W - marginX - av - c.dx * av;
    const y = top
      ? marginY - c.dy * av
      : H - marginY - av + c.dy * av;
    return {
      user, x, y, size, S,
      ax: f.ax * size, ay: f.ay * size,
      px: f.px, py: f.py, phx: f.phx, phy: f.phy,
    };
  });
}

function floatOffset(item, t) {
  return {
    dx: item.ax * Math.sin((2 * Math.PI * t) / item.px + item.phx),
    dy: item.ay * Math.sin((2 * Math.PI * t) / item.py + item.phy),
  };
}

function drawFloatingCluster(ctx, W, H, t) {
  layoutCluster(W, H).forEach((item) => {
    const { dx, dy } = floatOffset(item, t);
    drawAvatarSticker(ctx, item.user, item.x + dx, item.y + dy, item.size, item.S);
  });
}

function drawAvatarSticker(ctx, user, x, y, av, S) {
  // avatar
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 22 * S;
  ctx.shadowOffsetY = 6 * S;
  ctx.beginPath();
  ctx.arc(x + av / 2, y + av / 2, av / 2, 0, Math.PI * 2);
  ctx.fillStyle = '#2a2a32';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(x + av / 2, y + av / 2, av / 2, 0, Math.PI * 2);
  ctx.clip();
  if (user.img) {
    ctx.drawImage(user.img, x, y, av, av);
  } else {
    const g = ctx.createLinearGradient(x, y, x + av, y + av);
    g.addColorStop(0, '#4a4a56');
    g.addColorStop(1, '#2a2a32');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, av, av);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `600 ${av * 0.44}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(user.name[0].toUpperCase(), x + av / 2, y + av / 2 + 2 * S);
  }
  ctx.restore();

  // gradient heart sticker overlapping the lower edge (vector recreation of
  // Heart.png: magenta top-left → pink-red → orange bottom-right)
  drawGradientHeart(ctx, x + av * 0.68, y + av * 1.02, av * 0.54, S);
}

function drawGradientHeart(ctx, cx, cy, size, S) {
  const k = size / 24; // HEART_PATH lives in a 24-unit box
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 8 * S;
  ctx.shadowOffsetY = 3 * S;
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.translate(-11.5, -12.5);
  const g = ctx.createLinearGradient(3, 4, 21, 21);
  g.addColorStop(0, '#ef5fce');
  g.addColorStop(0.45, '#f34e64');
  g.addColorStop(1, '#f2662b');
  ctx.fillStyle = g;
  ctx.fill(HEART_PATH);
  ctx.restore();
}

function drawPills(ctx, W, H) {
  const users = state.users;
  const S = (W / 1080) * state.scale;
  const av = 96 * S; // avatar diameter
  const padX = 26 * S;
  const padY = 16 * S;
  const gapAvText = 24 * S;
  const pillGap = 20 * S;
  const pillH = av + padY * 2;

  const fontStack = "system-ui, -apple-system, 'Segoe UI', sans-serif";
  const nameFont = `600 ${38 * S}px ${fontStack}`;
  const bodyFont = `400 ${38 * S}px ${fontStack}`;
  const timeFont = `400 ${30 * S}px ${fontStack}`;

  // measure pills
  const pills = users.map((u) => {
    ctx.font = nameFont;
    const wName = ctx.measureText(u.name).width;
    ctx.font = bodyFont;
    const wBody = ctx.measureText(' liked your reel.').width;
    ctx.font = timeFont;
    const wTime = ctx.measureText('now').width;
    const w = padX + av + gapAvText + wName + wBody + 16 * S + wTime + padX;
    return { u, w };
  });

  const marginX = W * 0.04;
  const marginY = H * 0.05;
  const top = state.corner === 'tl' || state.corner === 'tr';
  const left = state.corner === 'tl' || state.corner === 'bl';

  pills.forEach((p, i) => {
    const x = left ? marginX : W - marginX - p.w;
    const y = top
      ? marginY + i * (pillH + pillGap)
      : H - marginY - pillH - i * (pillH + pillGap);
    drawPill(ctx, p.u, x, y, p.w, pillH, {
      S, av, padX, padY, gapAvText, nameFont, bodyFont, timeFont,
    });
  });
}

function drawPill(ctx, user, x, y, w, h, m) {
  const { S, av, padX, gapAvText, nameFont, bodyFont, timeFont } = m;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 26 * S;
  ctx.shadowOffsetY = 8 * S;
  ctx.fillStyle = 'rgba(26,26,30,0.92)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1.5 * S;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 2);
  ctx.stroke();
  ctx.restore();

  // avatar
  const ax = x + padX;
  const ay = y + (h - av) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(ax + av / 2, ay + av / 2, av / 2, 0, Math.PI * 2);
  ctx.clip();
  if (user.img) {
    ctx.drawImage(user.img, ax, ay, av, av);
  } else {
    const g = ctx.createLinearGradient(ax, ay, ax + av, ay + av);
    g.addColorStop(0, '#4a4a56');
    g.addColorStop(1, '#2a2a32');
    ctx.fillStyle = g;
    ctx.fillRect(ax, ay, av, av);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `600 ${44 * S}px ${'system-ui, sans-serif'}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(user.name[0].toUpperCase(), ax + av / 2, ay + av / 2 + 2 * S);
  }
  ctx.restore();

  // heart badge on the avatar
  const br = 20 * S;
  const bx = ax + av - br * 0.85;
  const by = ay + av - br * 0.85;
  ctx.save();
  ctx.beginPath();
  ctx.arc(bx, by, br, 0, Math.PI * 2);
  ctx.fillStyle = '#ff2f4e';
  ctx.fill();
  ctx.strokeStyle = 'rgba(26,26,30,0.95)';
  ctx.lineWidth = 4 * S;
  ctx.stroke();
  ctx.translate(bx - br * 0.62, by - br * 0.66);
  ctx.scale((br * 1.24) / 24, (br * 1.24) / 24);
  ctx.fillStyle = '#fff';
  ctx.fill(HEART_PATH);
  ctx.restore();

  // text
  let tx = ax + av + gapAvText;
  const ty = y + h / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.font = nameFont;
  ctx.fillText(user.name, tx, ty);
  tx += ctx.measureText(user.name).width;
  ctx.font = bodyFont;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText(' liked your reel.', tx, ty);
  tx += ctx.measureText(' liked your reel.').width + 16 * m.S;
  ctx.font = timeFont;
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillText('now', tx, ty);
}

/* ——————————————————————— preview loop ——————————————————————— */

// While playing, drift follows video time so the preview matches the export
// frame-for-frame; while paused, it follows the wall clock so the cluster
// keeps floating in design mode.
function previewTime() {
  return previewVideo.paused ? performance.now() / 1000 : previewVideo.currentTime;
}

function redrawPreview() {
  if (!overlayCanvas.width) return;
  drawOverlay(octx, overlayCanvas.width, overlayCanvas.height, previewTime());
}

function tick() {
  const hasContent = state.videoFile && state.users.length > 0;
  let visible = false;
  if (hasContent) {
    if (previewVideo.paused) {
      visible = true; // design mode: always show while paused
    } else {
      const t = previewVideo.currentTime;
      visible = t >= state.start && t <= state.start + state.duration;
    }
  }
  overlayCanvas.classList.toggle('visible', visible);
  if (visible) redrawPreview();
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

/* ——————————————————————— video upload ——————————————————————— */

function loadVideo(file) {
  if (!file || !file.type.startsWith('video/')) return;
  state.videoFile = file;
  previewVideo.src = URL.createObjectURL(file);
  previewVideo.hidden = false;
  stageEmpty.style.display = 'none';
  previewVideo.play().catch(() => {});
  dropzone.classList.add('loaded');
  dzMeta.textContent = file.name;
  updateRenderBtn();
}

previewVideo.addEventListener('loadedmetadata', () => {
  overlayCanvas.width = previewVideo.videoWidth;
  overlayCanvas.height = previewVideo.videoHeight;
  const d = previewVideo.duration;
  if (Number.isFinite(d)) {
    $('start').max = Math.max(0.5, (d - 0.5).toFixed(1));
    $('duration').max = Math.max(1, Math.min(30, d)).toFixed(1);
    clampTiming();
  }
  redrawPreview();
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  loadVideo(e.dataTransfer.files[0]);
});
videoInput.addEventListener('change', () => loadVideo(videoInput.files[0]));

// clicking the phone toggles play/pause
$('phone').addEventListener('click', () => {
  if (!state.videoFile) return;
  previewVideo.paused ? previewVideo.play() : previewVideo.pause();
});

/* ——————————————————————— handles & avatars ——————————————————————— */

handleForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = handleInput.value.trim().toLowerCase().replace(/^@/, '').replace(/[^a-z0-9._]/g, '');
  if (!name) return;
  if (state.users.some((u) => u.name === name)) {
    handleInput.value = '';
    return;
  }
  if (state.users.length >= 4) return;
  const user = { name, img: null, status: 'loading' };
  state.users.push(user);
  handleInput.value = '';
  renderChips();
  updateRenderBtn();
  redrawPreview();
  loadAvatar(user);
});

async function loadAvatar(user) {
  try {
    const res = await fetch(`/api/avatar/${encodeURIComponent(user.name)}`);
    if (!res.ok) throw new Error('no avatar');
    const blob = await res.blob();
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
    user.img = img;
    user.status = 'ok';
  } catch {
    user.status = 'failed';
  }
  renderChips();
  redrawPreview();
}

let pendingChipUser = null;

function renderChips() {
  chipsEl.innerHTML = '';
  state.users.forEach((user) => {
    const chip = document.createElement('div');
    chip.className = 'chip' + (user.status === 'failed' ? ' failed' : '');

    const avatar = document.createElement('span');
    avatar.className = 'chip-avatar' + (user.status === 'loading' ? ' loading' : '');
    if (user.img) {
      const im = document.createElement('img');
      im.src = user.img.src;
      avatar.appendChild(im);
    } else if (user.status === 'failed') {
      avatar.textContent = user.name[0].toUpperCase();
    }
    chip.appendChild(avatar);

    const nm = document.createElement('span');
    nm.className = 'chip-name';
    nm.textContent = user.name;
    chip.appendChild(nm);

    const rm = document.createElement('button');
    rm.className = 'chip-remove';
    rm.textContent = '×';
    rm.setAttribute('aria-label', `Remove ${user.name}`);
    rm.addEventListener('click', (e) => {
      e.stopPropagation();
      state.users = state.users.filter((u) => u !== user);
      renderChips();
      updateRenderBtn();
      redrawPreview();
    });
    chip.appendChild(rm);

    if (user.status === 'failed') {
      chip.addEventListener('click', () => {
        pendingChipUser = user;
        chipAvatarInput.click();
      });
    }
    chipsEl.appendChild(chip);
  });
}

chipAvatarInput.addEventListener('change', async () => {
  const file = chipAvatarInput.files[0];
  if (!file || !pendingChipUser) return;
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    pendingChipUser.img = img;
    pendingChipUser.status = 'ok';
  } catch {}
  pendingChipUser = null;
  chipAvatarInput.value = '';
  renderChips();
  redrawPreview();
});

/* ——————————————————————— placement controls ——————————————————————— */

document.querySelectorAll('#style-pick button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#style-pick button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.style = btn.dataset.style;
    redrawPreview();
  });
});

document.querySelectorAll('#corner-pick button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#corner-pick button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.corner = btn.dataset.corner;
    redrawPreview();
  });
});

function clampTiming() {
  const d = previewVideo.duration;
  if (Number.isFinite(d)) {
    state.start = Math.min(state.start, Math.max(0, d - 0.5));
    state.duration = Math.min(state.duration, d);
    $('start').value = state.start;
    $('duration').value = state.duration;
  }
  $('start-val').textContent = `${state.start.toFixed(1)}s`;
  $('dur-val').textContent = `${state.duration.toFixed(1)}s`;
}

$('scale').addEventListener('input', (e) => {
  state.scale = parseFloat(e.target.value);
  $('scale-val').textContent = `${state.scale.toFixed(2).replace(/0$/, '')}×`;
  redrawPreview();
});
$('start').addEventListener('input', (e) => {
  state.start = parseFloat(e.target.value);
  clampTiming();
});
$('duration').addEventListener('input', (e) => {
  state.duration = parseFloat(e.target.value);
  clampTiming();
});

/* ——————————————————————— render ——————————————————————— */

function updateRenderBtn() {
  const ready = state.videoFile && state.users.length > 0;
  renderBtn.disabled = !ready;
  rbSub.textContent = ready
    ? 'renders a new MP4 with audio intact'
    : 'add a video & a handle first';
}

const BUSY_LINES = [
  'uploading the footage…',
  'burning in the flex…',
  'convincing the algorithm…',
  'almost famous…',
];

renderBtn.addEventListener('click', async () => {
  if (renderBtn.disabled || renderBtn.classList.contains('busy')) return;

  const W = previewVideo.videoWidth;
  const H = previewVideo.videoHeight;
  if (!W || !H) return;

  renderBtn.classList.add('busy');
  resultEl.hidden = true;
  let lineIdx = 0;
  rbSub.textContent = BUSY_LINES[0];
  const cycle = setInterval(() => {
    lineIdx = (lineIdx + 1) % BUSY_LINES.length;
    rbSub.textContent = BUSY_LINES[lineIdx];
  }, 2600);

  try {
    const toBlob = (canvas) =>
      new Promise((r) => canvas.toBlob(r, 'image/png'));

    // one PNG + placement/motion params per overlay element
    const stickers = [];
    if (state.style === 'floating') {
      for (const item of layoutCluster(W, H)) {
        // pad the sticker canvas so the heart emoji and drop shadow that
        // spill past the avatar circle aren't clipped
        const pad = Math.ceil(item.size * 0.4 + 30 * item.S);
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(item.size + pad * 2);
        canvas.height = Math.ceil(item.size + pad * 2);
        drawAvatarSticker(canvas.getContext('2d'), item.user, pad, pad, item.size, item.S);
        stickers.push({
          blob: await toBlob(canvas),
          params: {
            x: Math.round(item.x - pad),
            y: Math.round(item.y - pad),
            ax: +item.ax.toFixed(2), ay: +item.ay.toFixed(2),
            px: item.px, py: item.py, phx: item.phx, phy: item.phy,
          },
        });
      }
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      drawPills(canvas.getContext('2d'), W, H);
      stickers.push({
        blob: await toBlob(canvas),
        params: { x: 0, y: 0, ax: 0, ay: 0 },
      });
    }

    const dur = previewVideo.duration;
    const start = state.start;
    const duration = Number.isFinite(dur)
      ? Math.min(state.duration, Math.max(0.5, dur - start))
      : state.duration;

    const fd = new FormData();
    fd.append('video', state.videoFile);
    stickers.forEach((s, i) => fd.append('overlays', s.blob, `overlay-${i}.png`));
    fd.append(
      'params',
      JSON.stringify({ start, duration, items: stickers.map((s) => s.params) })
    );

    const res = await fetch('/api/render', { method: 'POST', body: fd });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'render failed');
    const { url } = await res.json();

    resultVideo.src = url;
    downloadLink.href = url;
    downloadLink.download = `liked-my-reel-${Date.now()}.mp4`;
    resultEl.hidden = false;
    rbSub.textContent = 'done — certified flex below';
  } catch (err) {
    rbSub.textContent = `failed: ${err.message}`;
  } finally {
    clearInterval(cycle);
    renderBtn.classList.remove('busy');
  }
});
