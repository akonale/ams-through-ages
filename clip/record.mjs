/**
 * Films the launch clip: the city rising from the first year to today, with its own
 * music. Every frame is drawn at its own moment and photographed, so the clip is
 * smooth however slow this computer is.
 *
 *   npm run clip                       both shapes, into clip/out/
 *   npm run clip -- tall               one shape: tall (4:5) or wide (16:9)
 *   npm run clip -- tall --stills 6    six pictures instead, for a quick look
 *                                      (add --from 9 --to 15 for those seconds)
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
const TOTAL = Object.values(seconds).reduce((sum, value) => sum + value, 0);

const args = process.argv.slice(2);
const option = (name, standard) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : standard);
const stills = option('--stills', 0);
const stillsFrom = option('--from', 0);
const stillsTo = option('--to', TOTAL);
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
  page.on('pageerror', (error) => console.error('Page:', error.stack));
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
    const time = stillsFrom + ((stillsTo - stillsFrom) * i) / Math.max(1, stills - 1);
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
    ...['-c:v', 'libx264', '-preset', 'veryslow', '-crf', SETTINGS.quality, '-c:a', 'aac', '-b:a', '192k'],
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
async function direct({ seconds, camera, walk, words, names, shape }) {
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

  const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const share = (time, from, length) => Math.min(1, Math.max(0, (time - from) / length));
  const mix = (a, b, t) => a + (b - a) * t;

  // When each part begins, in seconds.
  const diveAt = seconds.before + seconds.playing + seconds.settle;
  const streetAt = diveAt + seconds.dive;
  const riseAt = streetAt + seconds.street;
  const restAt = riseAt + seconds.rise;

  /** The long way back from the first street to the whole city. */
  const pullBack = (time) => {
    // Always a little on the move, and settled just before the end.
    const t = share(time, 0, diveAt);
    const out = 0.12 * t + 0.88 * smooth(t);
    const zoom = startZoom + (end.zoom - startZoom) * out;
    // Moving in step with the scale draws the camera back in one straight line.
    const left = (2 ** -zoom - 2 ** -end.zoom) / (2 ** -startZoom - 2 ** -end.zoom);
    const between = (axis) => end.center[axis] + (camera.start[axis] - end.center[axis]) * left;
    const bearing = camera.startBearing + (end.bearing - camera.startBearing) * (0.5 * t + 0.5 * out);
    return { center: [between(0), between(1)], zoom, bearing: bearing + Math.max(0, time - diveAt), pitch: camera.pitch };
  };

  // Map and street are two drawings of one place. The camera is a point in metres, and
  // both follow it, so one can fade into the other in the middle of a move.
  const { scene, projection, oldCanals, index } = await window.clip.street();
  const { pixelsPerMetre } = await import('/src/map/projection.ts');
  const lens = map.getVerticalFieldOfView();
  const distance = height / 2 / Math.tan((lens * Math.PI) / 360);
  const fromMap = ({ center, zoom, bearing, pitch }) => {
    const [east, north] = projection.toLocal(center);
    const away = distance / pixelsPerMetre(zoom, center[1]);
    const [heading, down] = [(bearing * Math.PI) / 180, (pitch * Math.PI) / 180];
    const back = away * Math.sin(down);
    return {
      east: east - back * Math.sin(heading),
      north: north - back * Math.cos(heading),
      up: away * Math.cos(down),
      heading,
      pitch: down - Math.PI / 2,
      lens,
    };
  };
  const toMap = ({ east, north, up, heading, pitch }) => {
    const down = Math.min(80 * (Math.PI / 180), pitch + Math.PI / 2);
    const away = up / Math.cos(down);
    const ahead = away * Math.sin(down);
    const center = projection.toLngLat([east + ahead * Math.sin(heading), north + ahead * Math.cos(heading)]);
    const zoom = Math.log2(distance / away / pixelsPerMetre(0, center[1]));
    return { center, zoom, bearing: (heading * 180) / Math.PI, pitch: (down * 180) / Math.PI };
  };

  // The route through the streets, as one smooth curve at an even speed.
  const corners = walk.route.map(([lng, lat, up]) => [...projection.toLocal([lng, lat]), up]);
  const curve = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const [a, b, c, d] = [corners[i - 1] ?? corners[i], corners[i], corners[i + 1], corners[i + 2] ?? corners[i + 1]];
    for (let k = 0; k < 60; k++) {
      const t = k / 60;
      curve.push([0, 1, 2].map((n) =>
        0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3)));
    }
  }
  curve.push(corners.at(-1));
  const along = [0];
  for (let i = 1; i < curve.length; i++) {
    along.push(along[i - 1] + Math.hypot(curve[i][0] - curve[i - 1][0], curve[i][1] - curve[i - 1][1]));
  }
  const pointAt = (metres) => {
    const last = curve.length - 1;
    if (metres >= along[last]) {
      // Past the end it goes straight on, so there is always something to look at.
      const over = metres - along[last];
      const step = along[last] - along[last - 1];
      return curve[last].map((value, n) => (n === 2 ? value : value + ((value - curve[last - 1][n]) / step) * over));
    }
    const i = Math.max(1, along.findIndex((at) => at > metres));
    return curve[i].map((value, n) => mix(curve[i - 1][n], value, (metres - along[i - 1]) / (along[i] - along[i - 1])));
  };
  // It already moves on while the camera comes down, and still does when it leaves.
  const walkFrom = diveAt + seconds.dive * 0.5;
  const walkTo = riseAt + seconds.rise * 0.4;
  const walkLens = Math.min(84, Math.max(58, (2 * Math.atan(Math.tan((62 * Math.PI) / 360) / (width / height)) * 180) / Math.PI));
  const strollPose = (time) => {
    const metres = share(time, walkFrom, walkTo - walkFrom) * along.at(-1);
    const [east, north, up] = pointAt(metres);
    const ahead = pointAt(metres + walk.lookAhead);
    const heading = Math.atan2(ahead[0] - east, ahead[1] - north);
    return { east, north, up, heading, pitch: (walk.tilt * Math.PI) / 180 - up * 0.012, lens: walkLens };
  };
  /** Between high above and down in the street: 0 is high, 1 is low. */
  const descend = (high, low, t) => {
    const up = high.up * (low.up / high.up) ** t;
    const left = (up - low.up) / (high.up - low.up);
    const turn = Math.atan2(Math.sin(low.heading - high.heading), Math.cos(low.heading - high.heading));
    // Eyes on the place below, and only up to the horizon at the very end.
    const level = smooth(share(t, 0.55, 0.45));
    return {
      east: mix(low.east, high.east, left),
      north: mix(low.north, high.north, left),
      up,
      heading: high.heading + turn * smooth(t),
      pitch: mix(high.pitch, low.pitch, level),
      lens: mix(high.lens, low.lens, level),
    };
  };
  const poseAt = (time) => {
    if (time <= diveAt || time >= restAt) return fromMap(pullBack(time));
    const down = time < riseAt ? smooth(share(time, diveAt, seconds.dive)) : 1 - smooth(share(time, riseAt, seconds.rise));
    return descend(fromMap(pullBack(time)), strollPose(time), down);
  };
  window.walkingSpot = (time) => (time > walkFrom && time < walkTo ? strollPose(time) : null);

  // The street takes over between these heights, in metres.
  const [FAR, NEAR] = [260, 110];
  const { nearestRoad } = await import('/src/street/walk-map.ts');
    let pose = fromMap(pullBack(0));
  scene.watchSpeed = () => {}; // Slow frames are fine here, so the drawing stays sharp.
  scene.placeCamera = () => {
    const eye = scene.camera;
    eye.clearViewOffset();
    eye.fov = pose.lens;
    eye.far = 2500;
    eye.updateProjectionMatrix();
    eye.position.set(pose.east, pose.up, -pose.north);
    eye.rotation.set(pose.pitch, -pose.heading, 0, 'YXZ');
    eye.updateMatrixWorld();
  };
  document.getElementById('stage').append(scene.canvas);
  scene.canvas.id = 'clip-street';
  scene.resize(width, height, 0);
  oldCanals.show(1);
  scene.showTime(1, endYear);
  map.setMaxPitch(80);

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const began = window.time.hold();
  const show = async (time) => {
    const now = began + 60_000 + time * 1000;
    window.time.set(now);
    const progress = share(time, seconds.before, seconds.playing);
    clock.seek(pacing.yearAt(progress));
    pose = poseAt(time);
    const street = time > diveAt && time < restAt ? 1 - smooth(share(pose.up, NEAR, FAR - NEAR)) : 0;
    if (street < 1) map.jumpTo(toMap(pose));
    // Streets and shadows load around the route, also while the camera is still high above.
    const ground = strollPose(time);
    if (time > diveAt - 1) {
      scene.look({ spot: [ground.east, ground.north], heading: ground.heading, pitch: 0 });
      await scene.ready([ground.east, ground.north], 380);
    }
    // Draw until everything this view needs has arrived.
    for (let tries = 0; ; tries++) {
      window.time.draw();
      if (!window.isLoading() && map.areTilesLoaded()) break;
      if (tries > 1500) throw new Error('The map did not finish loading');
      await pause(20);
    }
    scene.canvas.style.opacity = street;
    scene.canvas.hidden = street === 0;
    if (street > 0) {
      // High up the mist would hide the ground.
      Object.assign(scene.scene.fog, { near: 45 + pose.up, far: 250 + pose.up * 2.5 });
      await pause(0);
      scene.needsFrame = true;
      scene.render(now, true);
    }
    document.getElementById('clip').style.setProperty('--street', street);

    const { year } = clock.current;
    part('.year').textContent = String(Math.min(endYear, Math.floor(year)));
    part('.count').textContent =
      street > 0.5
        ? // Over the roofs there is no street to name yet.
          (pose.up < 30 && nearestRoad(index.roads, [ground.east, ground.north])?.name) || ''
        : `${countUpTo(starts, year).toLocaleString('en')} buildings`;
    part('.end').style.opacity = smooth(share(time, restAt - 0.5, 0.7));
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
async function renderSong({ before, playing, settle, dive, street, rise, after }) {
  const { InstrumentRack } = await import('/src/sound/instrument-rack.ts');
  const { noteFor, loudnessFor, ringArea, STEP_SECONDS } = await import('/src/sound/score.ts');
  const { score, buildings, starts } = window.clip;
  const { projection } = await window.clip.street();
  const rate = 48_000;
  const length = before + playing + settle + dive + street + rise + after;
  const context = new OfflineAudioContext(2, length * rate, rate);
  const rack = new InstrumentRack(context);
  const notes = score.map((note) => ({ ...note, time: before + note.time }));

  const diveAt = before + playing + settle;
  const riseAt = diveAt + dive + street;
  const restAt = riseAt + rise;
  const [first, last] = [Math.floor(starts.reduce((a, b) => Math.min(a, b))), new Date().getFullYear()];
  const startYear = Math.max(1600, first);
  // A run down as the camera falls, and up again as it leaves.
  const run = [78, 74, 71, 69, 66, 64, 62, 59, 57, 54, 52, 50];
  run.forEach((midi, i) => {
    const year = midi > 70 ? 2000 : midi > 58 ? 1950 : 1850;
    notes.push({ time: diveAt + 0.1 + (i / run.length) * dive, midi, year, loudness: 0.45, pan: 0 });
    notes.push({ time: restAt - 0.1 - (i / run.length) * rise, midi, year, loudness: 0.45, pan: 0 });
  });
  // In the street every building plays its own note as the camera passes it.
  const passed = new Map();
  for (const { geometry, properties } of buildings.features) {
    if (properties.year === null) continue;
    const ring = geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates[0][0];
    const [east, north] = projection.toLocal(ring[0]);
    let best = { away: 60, time: 0, pan: 0 };
    for (let time = diveAt; time < restAt; time += 0.05) {
      const spot = window.walkingSpot(time);
      if (!spot) continue;
      const [dx, dy] = [east - spot.east, north - spot.north];
      const away = Math.hypot(dx, dy);
      if (away < best.away) {
        const side = (dx * Math.cos(spot.heading) - dy * Math.sin(spot.heading)) / away;
        best = { away, time, pan: 0.6 * side };
      }
    }
    if (best.time === 0) continue;
    const step = Math.round((best.time - diveAt) / STEP_SECONDS);
    const note = {
      time: diveAt + step * STEP_SECONDS,
      year: properties.year,
      midi: noteFor(properties.id, properties.year, startYear, last) + 12,
      loudness: Math.min(1, 1.3 * loudnessFor(ringArea(ring) * properties.height)),
      pan: best.pan,
    };
    const chord = passed.get(step) ?? [];
    if (!chord.some(({ midi }) => midi === note.midi)) passed.set(step, [...chord, note]);
  }
  for (const [step, chord] of passed) {
    notes.push(...chord.sort((a, b) => b.loudness - a.loudness).slice(0, step % 2 ? 2 : 3));
  }
  // All ages together, to end on.
  for (const [midi, year] of [[38, 1650], [50, 1700], [57, 1750], [62, 1850], [69, 1950], [78, 2000]]) {
    notes.push({ time: restAt, midi, year, loudness: 0.8, pan: 0 });
  }

  // Hands over the notes a little early, as on the live page.
  const moments = Map.groupBy(notes, ({ time }) => Math.floor(time * 20) / 20);
  for (const [from, group] of moments) {
    context.suspend(Math.max(0.01, from - 0.1)).then(async () => {
      // Lets the notes that have ended make room for new ones.
      await new Promise((resolve) => setTimeout(resolve));
      for (const note of group) rack.play(note, note.time);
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
