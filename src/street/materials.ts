import {
  Color,
  DoubleSide,
  MeshDepthMaterial,
  MeshLambertMaterial,
  RGBADepthPacking,
  ShaderMaterial,
  BackSide,
  Vector3,
  Matrix4,
  type IUniform,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';

/** The mist, the same colour as the page, so the scene and the controls melt together. */
export const MIST = new Color('#d5ede7');
export const SUN = new Vector3(-0.55, 0.68, 0.48).normalize();

/** Values every material shares. Changing one here changes the whole street. */
export const shared = {
  /** Playback progress, 0 to 1: the same number the map uses for rising buildings. */
  now: { value: 1 },
  /** How long a building rises, as a share of the playback. */
  duration: { value: 0.025 },
  /** The year shown, for ground that was meadow until its streets were laid out. */
  year: { value: 9999 },
  time: { value: 0 },
  mist: { value: MIST },
  sun: { value: SUN },
  mirror: { value: null as Texture | null },
  mirrorMatrix: { value: new Matrix4() },
  mirrorAmount: { value: 0 },
} satisfies Record<string, IUniform>;

const NOISE = /* glsl */ `
  float hash1(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash1(i), hash1(i + vec2(1, 0)), f.x),
      mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
  }
  // A rectangle with soft edges of one pixel, so nothing flickers far away.
  float rect(vec2 p, vec2 low, vec2 high, vec2 pixel) {
    vec2 a = smoothstep(low - pixel, low + pixel, p) * (1.0 - smoothstep(high - pixel, high + pixel, p));
    return a.x * a.y;
  }
  // Joints between bricks: 1 on a joint. Fades out when bricks get smaller than a pixel.
  float joints(vec2 p, vec2 size, float width, out vec2 id) {
    vec2 q = p / size;
    q.x += 0.5 * mod(floor(q.y), 2.0);
    id = floor(q);
    vec2 f = fract(q);
    vec2 w = fwidth(p) / size;
    vec2 edge = width / size;
    vec2 line = 1.0 - smoothstep(edge, edge + w + 0.001, min(f, 1.0 - f));
    float detail = 1.0 - smoothstep(0.25, 0.7, max(w.x, w.y));
    return max(line.x, line.y) * detail;
  }
`;

const SKY = /* glsl */ `
  vec3 skyColor(vec3 d, vec3 mist) {
    float h = clamp(d.y, 0.0, 1.0);
    vec3 zenith = vec3(0.16, 0.42, 0.66);
    vec3 middle = vec3(0.42, 0.70, 0.80);
    vec3 c = mix(mist, middle, smoothstep(0.0, 0.28, h));
    return mix(c, zenith, smoothstep(0.2, 0.95, h));
  }
`;

/** The same curve as riseAtProgress() in src/time/rise.ts. */
const RISE = /* glsl */ `
  uniform float now;
  uniform float duration;
  attribute vec4 house;
  varying float vStreetY;
  float riseAt(float start) {
    if (now < start) return 0.0;
    float time = min(duration, 1.0 - start);
    if (time <= 0.0) return 1.0;
    float u = min(1.0, (now - start) / time) - 1.0;
    return 1.0 + 2.2 * u * u * u + 1.2 * u * u;
  }
  // Buildings push up out of the ground. The small overshoot stretches them.
  float raise(float y, float amount, float top) {
    if (amount <= 0.0) return -60.0;
    return amount < 1.0 ? y - top * (1.0 - amount) : y * amount;
  }
`;

/** The same as pavedAt() in laid-out.ts. Ground without a year is always paved. */
const PAVED = /* glsl */ `
  uniform float year;
  attribute float laid;
  flat varying float paved;
  float pavedNow() {
    return laid < 1.0 ? 1.0 : clamp((year - laid) / 6.0, 0.0, 1.0);
  }
`;

type Patch = (shader: WebGLProgramParametersWithUniforms) => void;

function patched(material: MeshLambertMaterial, key: string, patch: Patch): MeshLambertMaterial {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    patch(shader);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/** Replaces shader chunks, and complains when three.js no longer has one of them. */
function replace(source: string, parts: Record<string, string>): string {
  return Object.entries(parts).reduce((text, [chunk, code]) => {
    const name = `#include <${chunk}>`;
    if (!text.includes(name)) throw new Error(`three.js has no shader chunk ${chunk}`);
    return text.replace(name, code);
  }, source);
}

export function createHouseMaterial(): MeshLambertMaterial {
  return patched(new MeshLambertMaterial(), 'house', (shader) => {
    shader.vertexShader = replace(shader.vertexShader, {
      common: `#include <common>
        ${RISE}
        attribute vec4 wall;
        attribute vec4 look;
        varying vec4 vWall;
        flat varying vec4 vHouse;
        flat varying vec4 vLook;
        varying vec3 vPlace;
        varying vec3 vOut;
        varying float vHeight;`,
      begin_vertex: `
        vec3 transformed = position;
        transformed.y = raise(position.y, riseAt(house.x), house.y);
        vWall = wall;
        vHouse = house;
        vLook = look;
        vHeight = position.y;
        vPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vStreetY = transformed.y;
        vOut = normal;`,
    });
    shader.fragmentShader = replace(shader.fragmentShader, {
      common: `#include <common>
        uniform vec3 mist;
        varying vec4 vWall;
        flat varying vec4 vHouse;
        flat varying vec4 vLook;
        varying vec3 vPlace;
        varying vec3 vOut;
        varying float vHeight;
        varying float vStreetY;
        ${NOISE}
        ${SKY}
        ${HOUSE_LOOK}`,
      color_fragment: `
        if (vStreetY < -0.12) discard;
        float glass = 0.0;
        float warm = 0.0;
        diffuseColor.rgb = houseColor(glass, warm);
        // Weathered: a little greyer than fresh paint and brick.
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.74) * 1.12;
        // Corners near the street get less light.
        diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.0, 2.2, vStreetY));`,
      opaque_fragment: `
        if (glass > 0.0) {
          vec3 view = normalize(vPlace - cameraPosition);
          vec3 bounce = reflect(view, normalize(vOut));
          vec3 seen = mix(vec3(0.10, 0.12, 0.12), skyColor(bounce, mist), smoothstep(0.02, 0.6, bounce.y));
          float shine = mix(0.35, 0.95, pow(1.0 - abs(dot(view, normalize(vOut))), 2.0));
          vec3 room = mix(vec3(0.045, 0.05, 0.055), vec3(0.95, 0.62, 0.28), warm);
          outgoingLight = mix(outgoingLight, mix(room, seen, shine * (1.0 - 0.6 * warm)), glass);
        }
        #include <opaque_fragment>`,
    });
  });
}

/**
 * Bricks, windows and doors. The wall's size, floors, year and use are real;
 * what is drawn on it is a guess that suits the period.
 */
const HOUSE_LOOK = /* glsl */ `
  vec3 pick3(vec3 a, vec3 b, vec3 c, float s) {
    return s < 0.4 ? a : s < 0.75 ? b : c;
  }
  vec3 srgb(float r, float g, float b) {
    return pow(vec3(r, g, b) / 255.0, vec3(2.2));
  }
  vec3 brickColor(float year, float seed) {
    float s = fract(seed * 7.13);
    if (year < 1.0) return srgb(200., 210., 212.);
    if (year < 1700.0) return pick3(srgb(112., 66., 52.), srgb(96., 58., 50.), srgb(134., 84., 62.), s);
    if (year < 1800.0) return pick3(srgb(134., 76., 58.), srgb(118., 70., 58.), srgb(152., 98., 74.), s);
    if (year < 1900.0) return pick3(srgb(158., 86., 64.), srgb(142., 78., 60.), srgb(174., 108., 80.), s);
    if (year < 1945.0) return pick3(srgb(182., 112., 74.), srgb(166., 98., 68.), srgb(198., 140., 92.), s);
    if (year < 1990.0) return pick3(srgb(204., 164., 116.), srgb(186., 136., 98.), srgb(214., 186., 146.), s);
    return pick3(srgb(218., 198., 166.), srgb(190., 170., 148.), srgb(206., 158., 118.), s);
  }

  /** Tall windows with a round top, and buttresses between them. */
  vec3 churchWall(vec2 p, vec3 base, vec3 brick, vec2 pixel, bool front, out float glass) {
    float width = vWall.y, eaves = vWall.z;
    vec3 stone = srgb(214., 206., 188.);
    base = mix(base, srgb(112., 110., 106.), (1.0 - smoothstep(0.9 - pixel.y, 0.9 + pixel.y, p.y)) * 0.8);
    base = mix(base, stone, rect(vec2(0.5, p.y), vec2(0.0, eaves - 0.5), vec2(1.0, eaves), vec2(0.001, pixel.y)));
    glass = 0.0;
    float bays = max(1.0, floor(width / 5.2 + 0.3));
    float cell = width / bays;
    float column = clamp(floor(p.x / cell), 0.0, bays - 1.0);
    vec2 q = vec2(p.x - (column + 0.5) * cell, p.y);
    float half_ = min(1.25, cell * 0.27);
    float low = eaves * 0.24, spring = eaves * 0.82 - half_;
    float soft = max(pixel.x, pixel.y);
    // Distance to an upright shape with a round top; below 0 is inside.
    float arch = q.y > spring ? length(vec2(q.x, q.y - spring)) - half_ : max(abs(q.x) - half_, low - q.y);
    bool door = front && column == floor(bays * 0.5);
    if (door && q.y < low + 0.2) {
      float leaf = 1.0 - smoothstep(-soft, soft, max(abs(q.x) - min(1.1, half_), q.y - min(3.2, low - 0.4)));
      return mix(base, srgb(52., 62., 50.), leaf);
    }
    base = mix(base, stone, (1.0 - smoothstep(-soft, soft, arch - 0.22)) * 0.85);
    glass = 1.0 - smoothstep(-soft, soft, arch + 0.04);
    vec2 bars = abs(fract(vec2(q.x / 0.62 + 0.5, q.y / 0.8)) - 0.5) * vec2(0.62, 0.8);
    float bar = max(1.0 - smoothstep(0.03, 0.03 + soft, 0.31 - bars.x), 1.0 - smoothstep(0.02, 0.02 + soft, 0.4 - bars.y));
    glass *= 1.0 - 0.8 * bar * (1.0 - smoothstep(0.1, 0.3, soft));
    return base;
  }

  vec3 houseColor(out float glass, out float warm) {
    glass = 0.0;
    warm = 0.0;
    float year = vHouse.w, seed = vHouse.z, kind = vLook.x;
    float tint = 0.92 + 0.16 * fract(seed * 31.7);
    // Ten more means the same style in sandstone, see styleOf in geometry.ts.
    bool sandstone = vLook.z > 9.5;
    float style = sandstone ? vLook.z - 10.0 : vLook.z;

    if (kind < -1.5) return srgb(48., 104., 168.); // The crown on a tower.
    if (kind < -0.5) {
      // Roofs: tiles on a slope, gravel when flat.
      if (year < 1.0) return srgb(188., 200., 202.);
      if (vOut.y > 0.96) return srgb(146., 144., 138.) * (0.85 + 0.25 * noise(vPlace.xz * 2.0)) * tint;
      vec3 tile = fract(seed * 3.7) < 0.62 ? srgb(168., 88., 62.) : srgb(84., 86., 92.);
      float slope = max(0.25, sqrt(1.0 - vOut.y * vOut.y));
      vec2 id;
      vec2 across = normalize(vec2(-vOut.z, vOut.x) + 1e-5);
      vec2 p = vec2(dot(vPlace.xz, across), vHeight / slope);
      float j = joints(p, vec2(0.26, 0.34), 0.025, id);
      return tile * tint * (0.86 + 0.24 * hash1(id)) * (1.0 - 0.4 * j);
    }

    float u = vWall.x, width = vWall.y, eaves = vWall.z, top = vWall.w;
    float v = vHeight;
    vec2 p = vec2(u, v);
    vec2 pixel = fwidth(p) * 0.6 + 0.002;

    vec3 brick = brickColor(year, seed) * tint;
    if (year < 1.0) return brick;
    // Some old fronts are plastered and painted.
    bool plaster = !sandstone && kind > 1.5 && year < 1900.0 && fract(seed * 13.3) < 0.16;
    vec3 base;
    if (sandstone) {
      vec2 id;
      float j = joints(p, vec2(1.3, 0.5), 0.012, id);
      float near = 1.0 - smoothstep(0.1, 0.5, fwidth(v) / 0.5);
      base = srgb(232., 211., 180.) * mix(1.0, 0.92 + 0.14 * hash1(id), near);
      base = mix(base, srgb(178., 160., 134.), 0.5 * j * near);
      base *= 0.92 + 0.14 * noise(p * vec2(0.4, 0.3) + seed * 40.0);
    } else if (plaster) {
      base = pick3(srgb(232., 222., 200.), srgb(206., 212., 204.), srgb(222., 200., 172.), fract(seed * 5.1));
      base *= 0.95 + 0.08 * noise(p * 1.3);
    } else {
      vec2 id;
      float j = joints(p, vec2(0.22, 0.066), 0.005, id);
      float near = 1.0 - smoothstep(0.1, 0.5, max(fwidth(u) / 0.22, fwidth(v) / 0.066));
      base = brick * mix(1.0, 0.82 + 0.36 * hash1(id), near);
      base = mix(base, srgb(196., 186., 172.), 0.5 * j);
      base *= 0.9 + 0.2 * noise(p * vec2(0.5, 0.35) + seed * 40.0);
    }
    // Blind walls, and walls too narrow for a window.
    if (kind < 0.5 || width < 1.5 || eaves < 2.2) return base;

    bool front = kind > 1.5;
    // Churches: one row of tall arched windows. Other large landmarks: high storeys.
    bool church = style > 2.5;
    bool grand = style > 1.5 && !church;
    if (church && eaves > 5.0) return churchWall(p, base, brick, pixel, front, glass);
    float floors = vLook.y > 0.5 ? vLook.y : floor(eaves / (grand ? 5.0 : 3.0) + 0.5);
    floors = clamp(floors, ceil(eaves / (grand ? 6.5 : 4.4)), max(1.0, floor(eaves / 2.35)));
    float storey = eaves / floors;
    float level = min(floors - 1.0, floor(v / storey));

    // Period style: width of one bay, share of glass, and its frame.
    float bay = 1.75, wide = 0.6, sill = 0.24, lintel = 0.86;
    vec2 panes = vec2(3.0, 4.0);
    vec3 frame = srgb(238., 236., 226.);
    if (year >= 1990.0) { bay = 2.6; wide = 0.62; sill = 0.1; lintel = 0.88; panes = vec2(1.0); frame = srgb(62., 66., 70.); }
    else if (year >= 1945.0) { bay = 2.9; wide = 0.76; sill = 0.32; lintel = 0.86; panes = vec2(2.0, 1.0); }
    else if (year >= 1900.0) { bay = 2.4; wide = 0.72; sill = 0.28; lintel = 0.87; panes = vec2(3.0, 1.0); }
    else if (year >= 1800.0) { bay = 1.9; wide = 0.56; sill = 0.2; lintel = 0.86; panes = vec2(2.0, 2.0); }

    if (grand) { bay = max(bay, 3.0); wide *= 0.85; }

    float margin = min(0.35, width * 0.08);
    float inner = width - 2.0 * margin;
    float bays = max(1.0, floor(inner / bay + 0.35));
    float cell = inner / bays;
    float column = clamp(floor((u - margin) / cell), 0.0, bays - 1.0);
    vec2 q = vec2(u - margin - column * cell, v - level * storey);
    float chance = hash1(vec2(column + seed * 97.0, level + seed * 31.0));

    vec2 low = vec2(cell * (0.5 - wide * 0.5), storey * sill);
    vec2 high = vec2(cell * (0.5 + wide * 0.5), storey * lintel);
    bool ground = level < 0.5;
    bool door = false;
    float doorAt = floor(fract(seed * 17.9) * bays);
    // A door every four bays, so long blocks get several.
    if (front && ground) door = mod(column, 4.0) == mod(doorAt, 4.0);
    if (front && ground && style > 0.5 && style < 1.5 && !door) {
      low = vec2(cell * 0.06, 0.55);
      high = vec2(cell * 0.94, storey * 0.84);
      panes = vec2(1.0);
      frame = pick3(srgb(38., 62., 54.), srgb(48., 52., 66.), srgb(96., 44., 40.), fract(seed * 23.0));
    }
    if (door) {
      float half_ = min(0.55, cell * 0.36);
      low = vec2(cell * 0.5 - half_, 0.0);
      high = vec2(cell * 0.5 + half_, min(2.9, storey * 0.86));
    }

    // Stone details: a plinth, a lintel over each window, and a cornice.
    vec3 stone = srgb(222., 214., 196.);
    if (front) base = mix(base, srgb(112., 110., 106.), (1.0 - smoothstep(0.45 - pixel.y, 0.45 + pixel.y, v)) * 0.85);
    if (year < 1945.0 && !plaster && !sandstone) {
      base = mix(base, stone, 0.75 * rect(q, vec2(low.x - 0.08, high.y + 0.02), vec2(high.x + 0.08, high.y + 0.2), pixel));
      base = mix(base, stone, 0.6 * rect(q, vec2(low.x - 0.06, low.y - 0.1), vec2(high.x + 0.06, low.y), pixel));
    }
    if (front && year < 1920.0) {
      float band = rect(vec2(0.5, v), vec2(0.0, eaves - 0.42), vec2(1.0, eaves + 0.02), vec2(0.001, pixel.y));
      base = mix(base, frame * (0.82 + 0.18 * step(eaves - 0.12, v)), band);
    }

    float hole = rect(q, low, high, pixel);
    vec2 size = high - low;
    float edge = 0.07;
    float inside = rect(q, low + edge, high - edge, pixel);

    if (door) {
      vec3 paint = pick3(srgb(34., 66., 54.), srgb(28., 40., 62.), srgb(110., 36., 34.), fract(seed * 41.0));
      float light = rect(q, vec2(low.x + edge, 2.2), high - edge, pixel);
      float panel = rect(q, vec2(low.x + 0.2, 0.3), vec2(high.x - 0.2, 1.9), pixel)
        - rect(q, vec2(low.x + 0.25, 0.35), vec2(high.x - 0.25, 1.85), pixel);
      float leaf = rect(q, vec2(low.x + edge, 0.0), vec2(high.x - edge, 2.12), pixel);
      base = mix(base, frame, hole);
      base = mix(base, paint * (1.0 - 0.35 * panel), leaf);
      glass = light;
      return base;
    }

    // The attic window in a gable.
    float attic = 0.0;
    if (top > eaves + 1.7 && v > eaves + 0.05) {
      vec2 g = vec2(u - width * 0.5, v - eaves);
      attic = rect(g, vec2(-0.45, 0.35), vec2(0.45, 1.35), pixel);
      base = mix(base, frame, attic);
      glass = rect(g, vec2(-0.38, 0.42), vec2(0.38, 1.28), pixel);
      return base;
    }
    if (v > eaves - 0.4) return base;

    base = mix(base, frame, hole);
    vec2 s = (q - low - edge) / (size - 2.0 * edge);
    vec2 paneStep = abs(fract(s * panes + 0.5) - 0.5) / panes * size;
    vec2 bar = 1.0 - smoothstep(vec2(0.018), vec2(0.018) + pixel, paneStep);
    vec2 within = step(vec2(0.02), s) * step(s, vec2(0.98));
    float bars = max(bar.x * within.x, bar.y * within.y);
    if (panes.y == 1.0 && year >= 1900.0 && year < 1990.0) {
      bars = max(bars * step(s.y, 0.74), 1.0 - smoothstep(0.02, 0.02 + pixel.y, abs(s.y - 0.74) * size.y));
    }
    glass = inside * (1.0 - bars);
    // Curtains in some rooms, and here and there a lamp.
    float curtain = step(0.6, chance) * step(0.34, abs(s.x - 0.5));
    base = mix(base, srgb(214., 208., 196.), inside * curtain);
    glass *= 1.0 - 0.75 * curtain;
    warm = step(0.9, chance) * 0.75;
    // The wall is thick: the top of each hole lies in shadow.
    base *= 1.0 - 0.3 * hole * (1.0 - smoothstep(0.0, 0.2, high.y - q.y));
    return base;
  }
`;

/** Shadows have to rise with their buildings. */
export function createHouseShadowMaterial(): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = replace(shader.vertexShader, {
      common: `#include <common>\n${RISE}`,
      begin_vertex: `vec3 transformed = position;
        transformed.y = raise(position.y, riseAt(house.x), house.y);
        vStreetY = transformed.y;`,
    });
  };
  return material;
}

export function createGroundMaterial(): MeshLambertMaterial {
  return patched(new MeshLambertMaterial(), 'ground', (shader) => {
    shader.vertexShader = replace(shader.vertexShader, {
      common: `#include <common>
        ${PAVED}
        attribute float kind;
        flat varying float vKind;
        varying vec3 vPlace;`,
      begin_vertex: `#include <begin_vertex>
        vKind = kind;
        paved = pavedNow();
        vPlace = (modelMatrix * vec4(position, 1.0)).xyz;`,
    });
    shader.fragmentShader = replace(shader.fragmentShader, {
      common: `#include <common>
        flat varying float paved;
        flat varying float vKind;
        varying vec3 vPlace;
        ${NOISE}
        vec3 srgb(float r, float g, float b) { return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }
        vec3 meadow(vec2 p) {
          float n = noise(p * 0.35) * 0.6 + noise(p * 2.7) * 0.4;
          vec3 grass = mix(srgb(104., 132., 78.), srgb(146., 158., 98.), n);
          return grass * (0.82 + 0.3 * noise(p * 14.0));
        }
        vec3 groundColor() {
          // Turned a little, so joints do not line up with the axes of the map.
          vec2 p = mat2(0.94, 0.34, -0.34, 0.94) * vPlace.xz;
          float wear = 0.88 + 0.22 * noise(p * 0.45) * (0.8 + 0.4 * noise(p * 5.0));
          int kind = int(vKind + 0.5);
          vec2 id;
          vec3 c;
          if (kind == 6) return meadow(p);
          if (kind == 9) return srgb(184., 180., 168.) * wear;
          if (kind == 0) return mix(meadow(p), srgb(164., 146., 112.), 0.35 + 0.4 * noise(p * 0.6));
          if (kind == 2) return mix(meadow(p), srgb(128., 126., 124.) * wear * (0.92 + 0.16 * noise(p * 40.0)), paved);
          if (kind == 3) {
            float j = joints(p, vec2(0.3), 0.006, id);
            c = srgb(178., 172., 162.) * (0.9 + 0.18 * hash1(id)) * (1.0 - 0.35 * j);
          } else if (kind == 5) {
            float j = joints(p, vec2(0.4), 0.01, id);
            c = mix(srgb(168., 160., 142.) * (0.9 + 0.18 * hash1(id)) * (1.0 - 0.3 * j), meadow(p), smoothstep(0.45, 0.7, noise(p * 0.3)));
          } else {
            float j = joints(p, vec2(0.21, 0.105), 0.005, id);
            vec3 clay = kind == 4 ? srgb(138., 112., 104.) : srgb(158., 116., 98.);
            c = clay * (0.82 + 0.34 * hash1(id)) * (1.0 - 0.4 * j);
          }
          return mix(meadow(p), c * wear, paved);
        }`,
      color_fragment: `diffuseColor.rgb = groundColor();`,
    });
  });
}

export function createEdgeMaterial(): MeshLambertMaterial {
  return patched(new MeshLambertMaterial({ side: DoubleSide }), 'edge', (shader) => {
    shader.vertexShader = replace(shader.vertexShader, {
      common: `#include <common>
        ${PAVED}
        attribute float kind;
        attribute float along;
        flat varying float vKind;
        varying vec2 vSpot;`,
      begin_vertex: `#include <begin_vertex>
        vKind = kind;
        paved = pavedNow();
        vSpot = vec2(along, position.y);`,
    });
    shader.fragmentShader = replace(shader.fragmentShader, {
      common: `#include <common>
        flat varying float paved;
        flat varying float vKind;
        varying vec2 vSpot;
        ${NOISE}
        vec3 srgb(float r, float g, float b) { return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }`,
      color_fragment: `
        vec2 pixel = fwidth(vSpot);
        if (vKind < 0.5) {
          float joint = 1.0 - smoothstep(0.008, 0.008 + pixel.x, abs(fract(vSpot.x) - 0.5));
          diffuseColor.rgb = mix(srgb(120., 140., 90.), srgb(176., 174., 168.) * (1.0 - 0.3 * joint), paved);
        } else if (vKind < 1.5) {
          vec2 id;
          float j = joints(vSpot, vec2(0.22, 0.066), 0.006, id);
          vec3 c = srgb(112., 78., 66.) * (0.8 + 0.4 * hash1(id)) * (1.0 - 0.3 * j);
          c = mix(srgb(78., 88., 66.), c, smoothstep(-1.25, -0.8, vSpot.y + 0.2 * noise(vSpot * 1.5)));
          c = mix(c, srgb(180., 176., 164.), step(-0.16, vSpot.y));
          diffuseColor.rgb = mix(srgb(110., 104., 74.), c, paved);
        } else if (vSpot.y < 0.12) {
          diffuseColor.rgb = srgb(168., 158., 140.);
        } else {
          // Iron railing: posts, bars and a top rail.
          if (paved < 0.5) discard;
          float bars = 1.0 - smoothstep(0.012, 0.012 + pixel.x, abs(fract(vSpot.x / 0.16) - 0.5) * 0.16);
          float posts = 1.0 - smoothstep(0.03, 0.03 + pixel.x, abs(fract(vSpot.x / 1.6) - 0.5) * 1.6);
          float rails = 1.0 - smoothstep(0.025, 0.025 + pixel.y, min(abs(vSpot.y - 1.0), abs(vSpot.y - 0.25)));
          if (max(max(bars, posts), rails) < 0.4) discard;
          diffuseColor.rgb = srgb(44., 62., 58.);
        }`,
    });
  });
}

export function createLeafMaterial(map: Texture): MeshLambertMaterial {
  return patched(new MeshLambertMaterial({ map, alphaTest: 0.45, side: DoubleSide }), 'leaf', (shader) => {
    shader.vertexShader = replace(shader.vertexShader, {
      common: `#include <common>
        attribute float shade;
        attribute vec3 center;
        attribute vec3 facing;
        varying float vShade;`,
      // A leaf card seen from its side would show as a spike, so it shrinks away.
      begin_vertex: `
        vec3 transformed = position;
        vShade = shade;
        if (shade < 0.999) {
          vec3 toCard = (modelMatrix * instanceMatrix * vec4(center, 1.0)).xyz - cameraPosition;
          vec3 across = mat3(modelMatrix) * mat3(instanceMatrix) * facing;
          float seen = abs(dot(normalize(toCard), normalize(across)));
          transformed = mix(center, position, smoothstep(0.1, 0.35, seen));
        }`,
    });
    // Leaves let light through, so both sides use the normal that points out of the crown.
    shader.fragmentShader = replace(shader.fragmentShader, {
      common: '#include <common>\nvarying float vShade;',
      normal_fragment_begin: 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;',
      color_fragment: 'diffuseColor.rgb *= vShade;',
    });
  });
}

export function createWaterMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform mat4 mirrorMatrix;
      varying vec4 vMirror;
      varying vec3 vPlace;
      void main() {
        vec4 place = modelMatrix * vec4(position, 1.0);
        vPlace = place.xyz;
        vMirror = mirrorMatrix * place;
        gl_Position = projectionMatrix * viewMatrix * place;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D mirror;
      uniform float mirrorAmount;
      uniform float time;
      uniform vec3 mist;
      uniform vec3 sun;
      varying vec4 vMirror;
      varying vec3 vPlace;
      ${NOISE}
      ${SKY}
      void main() {
        vec2 p = vPlace.xz;
        float away = distance(vPlace, cameraPosition);
        vec2 ripple = vec2(
          noise(p * 1.7 + time * vec2(0.25, 0.16)) + 0.5 * noise(p * 4.3 - time * vec2(0.3, 0.42)),
          noise(p * 1.7 + 40.0 - time * vec2(0.2, 0.22)) + 0.5 * noise(p * 4.3 + 9.0 + time * vec2(0.36, 0.2))
        ) - 0.75;
        ripple *= 1.0 / (1.0 + away * 0.02);
        vec3 normal = normalize(vec3(ripple.x * 0.05, 1.0, ripple.y * 0.05));
        vec3 view = normalize(vPlace - cameraPosition);
        vec3 bounce = reflect(view, normal);
        vec3 sky = skyColor(bounce, mist);
        vec2 uv = vMirror.xy / vMirror.w + ripple * vec2(0.012, 0.026);
        vec3 seen = mix(sky, texture2D(mirror, uv).rgb, mirrorAmount);
        float shine = mix(0.28, 0.92, pow(1.0 - max(0.0, -view.y), 2.5));
        vec3 deep = vec3(0.045, 0.10, 0.085);
        vec3 color = mix(deep, seen, shine);
        color += vec3(1.0, 0.9, 0.7) * pow(max(0.0, dot(bounce, sun)), 220.0) * 0.8;
        color = mix(color, mist, smoothstep(70.0, 250.0, away));
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function createSkyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: shared,
    side: BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 mist;
      uniform vec3 sun;
      varying vec3 vDirection;
      ${NOISE}
      ${SKY}
      void main() {
        vec3 d = normalize(vDirection);
        vec3 color = skyColor(d, mist);
        if (d.y > 0.02) {
          vec2 p = d.xz / (d.y + 0.16) * 1.15;
          float n = noise(p) * 0.5 + noise(p * 2.1 + 7.0) * 0.27 + noise(p * 4.4 + 3.0) * 0.15 + noise(p * 9.1) * 0.08;
          float cloud = smoothstep(0.48, 0.74, n);
          float lit = smoothstep(0.4, 0.9, noise(p * 2.1 + 7.0 + sun.xz * 0.35));
          vec3 white = mix(vec3(0.80, 0.86, 0.88), vec3(1.0, 0.97, 0.92), 1.0 - lit * 0.6);
          color = mix(color, white, cloud * smoothstep(0.04, 0.3, d.y) * 0.85);
        }
        color += vec3(1.0, 0.85, 0.6) * 0.35 * pow(max(0.0, dot(d, sun)), 24.0);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
