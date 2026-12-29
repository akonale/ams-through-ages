/**
 * Films the launch clip: the city rising from the first year to today, with its own
 * music. Every frame is drawn at its own moment and photographed, so the clip is
 * smooth however slow this computer is.
 *
 *   npm run clip                       both shapes, into clip/out/
 *   npm run clip -- tall               one shape: tall (4:5) or wide (16:9)
 *   npm run clip -- tall --stills 6    six pictures instead, for a quick look
 *
 * Words, camera, length and the names on the map are in clip.json.
 *
 * Needs ffmpeg, and Playwright with Chromium: `npm install --no-save playwright`.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const SETTINGS = JSON.parse(await readFile(path.join(HERE, 'clip.json'), 'utf8'));
const { shapes, seconds, fps } = SETTINGS;
const TOTAL = seconds.before + seconds.playing + seconds.after;

const args = process.argv.slice(2);
const stillsAt = args.indexOf('--stills');
const stills = stillsAt < 0 ? 0 : Number(args[stillsAt + 1]);
const named = args.filter((arg) => arg in shapes);
const { chromium } = loadPlaywright();

process.env.VITE_PLAY_SECONDS = String(seconds.playing);
const server = await createServer({
  root: path.join(HERE, '..'),
  mode: 'clip',
  logLevel: 'warn',
  // Editing files during a recording must not reload the page.
  server: { port: 0, host: '127.0.0.1', hmr: false, watch: null },
});
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
/** Each camera is a browser of its own, so all processors have work. */
const CAMERAS = Math.max(1, Math.min(6, availableParallelism()));
/** Seconds each camera runs before its first picture, so nothing is still fading in. */
const RUN_UP = 0.8;

try {
  await mkdir(OUT, { recursive: true });
  for (const name of named.length ? named : Object.keys(shapes)) {
    if (stills) await photograph(name);
    else await film(name);
  }
} finally {
  await server.close();
}

/** Opens the page, ready to show any moment of the clip. */
async function openCamera(name) {
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const [width, height] = shapes[name].size;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', (error) => console.error('Page:', error.message));
  await page.addInitScript(controlTime);
  await page.addInitScript(() => {
    localStorage.setItem('invited', 'true');
    localStorage.setItem('muted', 'true');
  });
  await page.goto(url);
  await page.waitForFunction(() => window.clip, null, { timeout: 180_000 });
  if (await page.locator('#notices li').count()) throw new Error('The page shows a warning, so it is not filmed.');
  await page.addStyleTag({ path: path.join(HERE, 'overlay.css') });
  await page.evaluate(direct, { ...SETTINGS, shape: shapes[name] });
  return {
    page,
    show: (time) => page.evaluate((at) => window.showMoment(at), time),
    close: () => browser.close(),
  };
}

async function photograph(name) {
  const camera = await openCamera(name);
  for (let i = 0; i < stills; i++) {
    const time = (TOTAL * i) / Math.max(1, stills - 1);
    // Shapes that load for this view have a second to fade in.
    await camera.show(time - 1);
    await camera.show(time);
    await camera.page.screenshot({ path: path.join(OUT, `${name}-${i}.png`) });
  }
  await camera.close();
}

async function film(name) {
  const frames = Math.round(TOTAL * fps);
  const folder = await mkdtemp(path.join(tmpdir(), 'clip-'));
  const song = path.join(folder, 'song.wav');
  let done = 0;
  await Promise.all(
    Array.from({ length: CAMERAS }, async (_, i) => {
      const first = Math.round((frames * i) / CAMERAS);
      const end = Math.round((frames * (i + 1)) / CAMERAS);
      const camera = await openCamera(name);
      if (i === 0) await writeFile(song, toWav(Buffer.from(await camera.page.evaluate(renderSong, seconds), 'base64')));
      for (let frame = first - Math.round(RUN_UP * fps); frame < end; frame++) {
        await camera.show(frame / fps);
        const picture = await camera.page.screenshot({ type: 'jpeg', quality: 98 });
        if (frame < first) continue;
        await writeFile(path.join(folder, `${String(frame).padStart(5, '0')}.jpg`), picture);
        if (++done % (fps * 2) === 0) console.log(`${name}: ${done} of ${frames} pictures`);
      }
      await camera.close();
    }),
  );

  const target = path.join(OUT, `amsterdam-rising-${name}.mp4`);
  const encoder = spawn('ffmpeg', [
    ...['-y', '-loglevel', 'error', '-framerate', fps, '-i', path.join(folder, '%05d.jpg')],
    ...['-i', song, '-map', '0:v', '-map', '1:a', '-t', TOTAL],
    // Browsers save JPEG in the colours of BT.601, and players expect BT.709.
    ...['-vf', 'scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p'],
    ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
    ...['-c:v', 'libx264', '-preset', 'slow', '-crf', SETTINGS.quality, '-c:a', 'aac', '-b:a', '192k'],
    // As loud as most clips, without crackling.
    ...['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '48000', '-movflags', '+faststart', target],
  ].map(String), { stdio: 'inherit' });
  const [code] = await once(encoder, 'close');
  if (code !== 0) throw new Error(`ffmpeg stopped with code ${code}`);
  await rm(folder, { recursive: true });
  console.log(target);
}

/** Runs in the page before anything else: once held, time only moves when told to. */
function controlTime() {
  const realNow = performance.now.bind(performance);
  const realFrame = requestAnimationFrame.bind(window);
  const realCancel = cancelAnimationFrame.bind(window);
  let held = null;
  let waiting = new Map();
  let nextId = 1e9;
  performance.now = () => held ?? realNow();
  window.requestAnimationFrame = (callback) => {
    if (held === null) return realFrame(callback);
    waiting.set(++nextId, callback);
    return nextId;
  };
  window.cancelAnimationFrame = (id) => (waiting.delete(id) ? undefined : realCancel(id));
  window.time = {
    hold: () => (held ??= realNow()),
    set: (now) => (held = now),
    draw() {
      const callbacks = [...waiting.values()];
      waiting = new Map();
      for (const callback of callbacks) callback(held);
    },
  };
  // Shapes of buildings that are still on their way.
  let loading = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = (...request) => {
    loading++;
    return realFetch(...request).finally(() => loading--);
  };
  window.isLoading = () => loading > 0;
}

/** Runs in the page: sets the scene, and makes window.showMoment(seconds). */
async function direct({ seconds, camera, words, names, shape }) {
  const { map, clock, pacing, area } = window.clip;
  const { fit } = await import('/src/map/opening-view.ts');
  const { countUpTo } = await import('/src/ui/controls.ts');
  const starts = window.clip.starts.toSorted((a, b) => a - b);
  const endYear = new Date().getFullYear();

  document.body.insertAdjacentHTML('beforeend', `
    <div id="clip" style="--u: ${shape.unit}px">
      <div class="top"><b></b><span></span></div>
      <div class="bottom"><div class="year"></div><div class="count"></div></div>
      <div class="end"><span></span><b></b></div>
      <div class="credits"></div>
    </div>`);
  const part = (selector) => document.querySelector(`#clip ${selector}`);
  part('.top b').textContent = words.title;
  part('.top span').textContent = words.subtitle;
  part('.end span').textContent = words.invitation;
  part('.end b').textContent = words.address;
  part('.credits').textContent = words.credits;
  // A few names say enough, and tram signs are too small to read here.
  for (const name of document.querySelectorAll('.place-name')) {
    name.classList.toggle('left-out', !names.includes(name.textContent));
  }
  for (const { id } of map.getStyle().layers) {
    if (id.startsWith('tram-sign')) map.setLayoutProperty(id, 'visibility', 'none');
  }
  await document.fonts.ready;
  // The hidden controls no longer take room.
  await new Promise((resolve) => setTimeout(resolve, 500));

  map.setMinZoom(8);
  map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  map.setPitch(camera.pitch);
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const [top, right, bottom, left] = shape.margins;
  // The page may turn the map to fit more in. Here the canal ring must keep its half-moon.
  map.jumpTo({ center: area.edges[0][0], zoom: 12, bearing: camera.endBearing });
  for (let step = 0; step < 10; step++) {
    const points = area.edges[0].map((corner) => map.project(corner));
    const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
    const move = fit(
      { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) },
      { left: left * width, top: top * height, right: (1 - right) * width, bottom: (1 - bottom) * height },
    );
    map.panBy([move.right, move.down], { animate: false });
    map.jumpTo({ zoom: map.getZoom() + move.zoom });
  }
  const { lng, lat } = map.getCenter();
  const end = { center: [lng, lat], zoom: map.getZoom(), bearing: camera.endBearing };
  // The same stretch of street on every shape of picture.
  const startZoom = camera.startZoom + Math.log2(Math.min(width, height) / 1080);

  const total = seconds.before + seconds.playing + seconds.after;
  const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const share = (time, from, length) => Math.min(1, Math.max(0, (time - from) / length));
  const lookAt = (time) => {
    // Always a little on the move, and settled just before the end.
    const t = share(time, 0, total);
    const out = 0.12 * t + 0.88 * smooth(share(time, 0, seconds.before + seconds.playing + 1));
    const zoom = startZoom + (end.zoom - startZoom) * out;
    // Moving in step with the scale draws the camera back in one straight line.
    const left = (2 ** -zoom - 2 ** -end.zoom) / (2 ** -startZoom - 2 ** -end.zoom);
    const between = (axis) => end.center[axis] + (camera.start[axis] - end.center[axis]) * left;
    const bearing = camera.startBearing + (end.bearing - camera.startBearing) * (0.5 * t + 0.5 * out);
    map.jumpTo({ center: [between(0), between(1)], zoom, bearing, pitch: camera.pitch });
  };

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const began = window.time.hold();
  const show = async (time) => {
    window.time.set(began + 60_000 + time * 1000);
    const progress = share(time, seconds.before, seconds.playing);
    clock.seek(pacing.yearAt(progress));
    lookAt(time);
    // Draw until everything this view needs has arrived.
    for (let tries = 0; ; tries++) {
      window.time.draw();
      if (!window.isLoading() && map.areTilesLoaded()) break;
      if (tries > 1500) throw new Error('The map did not finish loading');
      await pause(20);
    }

    const { year } = clock.current;
    part('.year').textContent = String(Math.min(endYear, Math.floor(year)));
    part('.count').textContent = `${countUpTo(starts, year).toLocaleString('en')} buildings`;
    const ending = smooth(share(time, seconds.before + seconds.playing + 0.2, 0.7));
    part('.end').style.opacity = ending;
  };
  let shown = false;
  window.showMoment = async (time) => {
    // The first view needs a while for its outlines, which come from a worker.
    for (let i = 0; !shown && i < 3; i++) {
      await show(time - 1);
      await pause(1000);
    }
    shown = true;
    await show(time);
  };
}

/** Runs in the page: plays the whole song into memory. Returns 16-bit stereo as base64. */
async function renderSong({ before, playing, after }) {
  const { InstrumentRack } = await import('/src/sound/instrument-rack.ts');
  const rate = 48_000;
  const context = new OfflineAudioContext(2, (before + playing + after) * rate, rate);
  const rack = new InstrumentRack(context);
  // Hands over the notes a little early, as on the live page.
  const moments = Map.groupBy(window.clip.score, ({ time }) => time);
  for (const [time, notes] of moments) {
    const when = before + time;
    context.suspend(Math.max(0.01, when - 0.1)).then(async () => {
      // Lets the notes that have ended make room for new ones.
      await new Promise((resolve) => setTimeout(resolve));
      for (const note of notes) rack.play(note, when);
      context.resume();
    });
  }
  const song = await context.startRendering();
  const fade = 1.2 * rate;
  const channels = [song.getChannelData(0), song.getChannelData(1)];
  const samples = new Int16Array(song.length * 2);
  for (let i = 0; i < song.length; i++) {
    const level = Math.min(1, (song.length - i) / fade);
    for (const c of [0, 1]) samples[i * 2 + c] = Math.max(-1, Math.min(1, channels[c][i] * level)) * 32767;
  }
  const bytes = new Uint8Array(samples.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

function toWav(samples) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(48_000, 24);
  header.writeUInt32LE(48_000 * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

/** From this project, or wherever NODE_PATH points. It is too large to install for everyone. */
function loadPlaywright() {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    throw new Error('Playwright is missing. Run: npm install --no-save playwright && npx playwright install chromium');
  }
}
