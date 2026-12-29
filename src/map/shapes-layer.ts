import type { CustomLayerInterface, CustomRenderMethodInput, Map } from 'maplibre-gl';
import type { BuildingCollection, BuildingProps } from '../data/buildings';
import type { Overview, Square } from '../data/overview';
import { hash01, riseStartProgress, type RiseTiming } from '../time/rise';
import { KEEP, lookAt, type Bounds } from './detail';
import type { EdgesReply, EdgesRequest } from './edges.worker';
import { eraColor, UNKNOWN_OPACITY } from './eras';
import { pixelsPerMetre, toScreen } from './projection';
import type { ShapeStore } from './shape-store';
import { buildMesh, STRIDE, type Mesh, type Shapes } from './shapes';

/** Facts per building sit in a small image, this many buildings to a row. */
const ROW = 64;
/** East, north and up. From the south-west, like the sun in the street view. */
const SUN = [-0.55, -0.48, 0.68] as const;
/** What one drawing round of the buildings makes. */
const PASS = { faces: 0, shadows: 1, ink: 2 };
/** Before the start of the playback: always stands. */
const ALWAYS = -1;
/** Outlines, windows and shadows of a square that just loaded come up this fast. */
const APPEAR_MS = 500;

const VERTEX = /* glsl */ `#version 300 es
  precision highp float;
  precision highp sampler2D;
  layout(location = 0) in vec3 corner;
  layout(location = 1) in uint building;
  layout(location = 2) in vec4 normal; // w is 1 on a roof, -1 on a crown
  layout(location = 3) in vec4 wall; // along, width, height below the roof, rows of windows
  uniform mat4 matrix;
  uniform vec3 stepSize;
  uniform float now;
  uniform float duration;
  uniform int selected;
  uniform highp int pass;
  uniform float sharpness; // pixels per metre, times the distance
  uniform sampler2D facts; // start, top in metres, colour as one number, own shade
  out vec3 tint;
  out float sun;
  out float strength;
  out vec3 place;
  out vec3 facing;
  out vec2 spot;
  flat out vec3 windows;

  const vec3 SUN = vec3(${SUN.join(', ')});

  // Blue, as on the tower of the Westerkerk.
  const vec3 CROWN = vec3(0.16, 0.42, 0.72);

  // The same curve as riseAtProgress() in src/time/rise.ts.
  float riseAt(float start) {
    if (now < start) return 0.0;
    float time = min(duration, 1.0 - start);
    if (time <= 0.0) return 1.0;
    float u = min(1.0, (now - start) / time) - 1.0;
    return 1.0 + 2.2 * u * u * u + 1.2 * u * u;
  }

  void main() {
    int index = int(building);
    vec4 fact = texelFetch(facts, ivec2(index % ${ROW}, index / ${ROW}), 0);
    float amount = riseAt(fact.x);
    if (amount <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    place = corner * stepSize;
    // Buildings push up out of the ground, roof first. The small overshoot stretches them.
    place.z = amount < 1.0 ? max(0.0, place.z - fact.y * (1.0 - amount)) : place.z * amount;
    // A shadow is the building itself, pushed flat along the light.
    if (pass == ${PASS.shadows}) place = vec3(place.xy - SUN.xy / SUN.z * place.z, 0.0);
    gl_Position = matrix * vec4(place, 1.0);
    // Ink thins out in the distance, or the far city would turn black.
    strength = smoothstep(0.8, 5.0, sharpness / gl_Position.w);
    // Just in front of the faces it outlines.
    if (pass == ${PASS.ink}) gl_Position.z -= 0.0006 * gl_Position.w;

    int packed = int(fact.z);
    vec3 color = vec3((packed >> 16) & 255, (packed >> 8) & 255, packed & 255) / 255.0;
    if (normal.w < -0.5) color = CROWN;
    if (index == selected) color = vec3(1.0);
    tint = color * (index == selected ? 1.0 : fact.w);
    facing = normalize(normal.xyz);
    sun = max(0.0, dot(facing, SUN));
    // Measured on the building itself, so windows rise along with it.
    spot = vec2(wall.x * stepSize.x, corner.z * stepSize.z);
    windows = vec3(wall.y * stepSize.x, wall.z * stepSize.z, wall.w);
  }
`;

const FRAGMENT = /* glsl */ `#version 300 es
  precision highp float;
  in vec3 tint;
  in float sun;
  in float strength;
  in vec3 place;
  in vec3 facing;
  in vec2 spot;
  flat in vec3 windows; // wall width, height below the roof, rows
  uniform float opacity;
  uniform float detail; // 0 for a plain block, 1 when the drawing is complete
  uniform highp int pass;
  out vec4 color;

  const vec3 PAPER = vec3(0.965, 0.915, 0.80);
  const vec3 INK = vec3(0.20, 0.13, 0.15);
  // On the ground: a wash with darker strokes through it.
  const vec3 SHADOW = vec3(0.80, 0.735, 0.61);
  const vec3 SHADOW_STROKE = vec3(0.72, 0.65, 0.53);

  const vec3 GLASS = vec3(0.23, 0.18, 0.22);
  const vec3 FRAME = PAPER;

  float hash(vec2 p) {
    p = fract(p * vec2(0.1031, 0.1137));
    p += dot(p, p.yx + 33.33);
    return fract((p.x + p.y) * p.x);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  // Parallel strokes, one per whole number. A pen has one width, so they stay
  // thin from close by, and they dissolve when too fine to see.
  float row(float at, float width) {
    float pixel = fwidth(at);
    float line = 1.0 - smoothstep(0.0, pixel, abs(fract(at) - 0.5) - min(width, pixel * 0.6));
    return line * (1.0 - smoothstep(0.25, 0.6, pixel));
  }

  // From close by, finer strokes fill the space between.
  float strokes(float at, float width) {
    return max(row(at, width), row(at * 4.0, width) * 0.7);
  }

  // Engravers shade with strokes: across walls, and down the slope of roofs.
  float shading(float shade) {
    float slope = length(facing.xy);
    if (slope < 0.05) return 0.0;
    vec2 along = vec2(-facing.y, facing.x) / slope;
    float across = dot(place.xy, along);
    if (abs(facing.z) > 0.3) return strokes(across / 0.7, 0.1) * (0.18 + 0.4 * shade);
    float low = 1.0 - smoothstep(2.0, 9.0, place.z);
    return shade * (strokes(place.z / 0.62, 0.13) * 0.5 + strokes((across + place.z) / 0.8, 0.1) * 0.4 * low);
  }

  // A wash of paint: uneven, and thinner where the sun falls.
  vec3 paint(vec3 pigment, float lit) {
    float blot = noise(place.xy * 0.35 + place.z * 0.3) * 0.6 + noise(place.xy * 1.7 + place.z) * 0.4;
    vec3 wash = mix(pigment, pigment * PAPER, 0.35);
    return mix(wash, PAPER, 0.1 + 0.2 * lit + 0.22 * (blot - 0.5)) * mix(0.74, 1.04, lit);
  }

  // 1 inside a centred box, with an edge one pixel soft.
  float box(vec2 p, vec2 half_, vec2 pixel) {
    vec2 a = clamp((half_ - abs(p)) / pixel + 0.5, 0.0, 1.0);
    return a.x * a.y;
  }

  vec3 withWindows(vec3 color) {
    vec2 pixel = max(fwidth(spot), 1e-4);
    if (windows.z < 0.5 || spot.y > windows.y) return color;
    float columns = max(1.0, floor(windows.x / 1.9));
    vec2 size = vec2(windows.x / columns, windows.y / windows.z);
    vec2 p = (fract(spot / size) - vec2(0.5, 0.54)) * size;
    vec2 opening = vec2(min(0.5, size.x * 0.32), size.y * 0.3);
    // Too small to see: leave them out, so distant walls stay calm.
    float near = 1.0 - smoothstep(0.35, 0.8, max(pixel.x, pixel.y));
    color = mix(color, FRAME * 0.92, box(p, opening + 0.09, pixel) * near * 0.8 * detail);
    float glass = box(p, opening, pixel);
    // The bar in the middle shows only from close by.
    glass *= 1.0 - 0.8 * box(p, vec2(0.03, opening.y), pixel) * (1.0 - smoothstep(0.03, 0.08, pixel.x));
    return mix(color, GLASS, glass * near * 0.85 * detail);
  }

  void main() {
    if (pass == ${PASS.shadows}) {
      color = vec4(mix(SHADOW, SHADOW_STROKE, strokes((place.x + place.y) * 1.1, 0.16)), 1.0);
      return;
    }
    if (pass == ${PASS.ink}) {
      color = vec4(INK, 1.0) * 0.85 * strength * detail;
      return;
    }
    float lit = smoothstep(0.05, 0.95, sun);
    vec3 drawn = mix(paint(tint, lit), INK, shading(1.0 - lit) * 0.75);
    // A little darker near the street, where less sky is seen.
    float open = mix(0.86, 1.0, smoothstep(0.0, 6.0, place.z));
    color = vec4(min(withWindows(drawn) * open, 1.0) * opacity, opacity);
  }
`;

export interface ShapesLayer {
  layer: CustomLayerInterface;
  /** Shows the buildings at a moment, as playback progress. */
  setNow(progress: number): void;
  /** Turns one building white, or none. */
  select(id: string | null): void;
  /** Leaves out the shadows and outlines, for slow devices. */
  simplify(): void;
}

/** One mesh on the graphics chip. */
interface Batch {
  shapes: Shapes;
  image: WebGLTexture;
  faces: WebGLVertexArrayObject;
  shadows: WebGLVertexArrayObject;
  ink: WebGLVertexArrayObject | null;
  solidCount: number;
  mistCount: number;
  shadowCount: number;
  inkCount: number;
  /** Joins the corners in another order, for the outlines that come later. */
  connect(order: Uint32Array): WebGLVertexArrayObject;
  remove(): void;
}

interface Tile {
  square: Square;
  buildings: BuildingProps[];
  bounds: Bounds;
  /** Plain blocks, for far away and until the real shapes are in. */
  block: Batch;
  real: Batch | null;
  /** When the real shapes were first drawn. */
  since: number;
  detailed: boolean;
  /** Frame in which it was last on the screen. */
  seen: number;
}

/** A batch to draw in this frame. */
interface Shown {
  batch: Batch;
  matrix: Float32Array;
  detail: number;
}

/**
 * Draws every building: in its real shape from close by, and as a plain block
 * from far away. Real shapes load per square when the camera comes near. When
 * each building rises is worked out on the graphics chip, so a frame costs the
 * same in quiet and busy years.
 */
export function createShapesLayer(
  id: string,
  map: Map,
  { buildings, squares }: Overview,
  store: Pick<ShapeStore, 'canLoad' | 'load'>,
  /** Shapes for the view from far away. */
  fromAfar: (features: BuildingCollection['features'], origin: [number, number]) => Shapes,
  timing: RiseTiming,
): ShapesLayer {
  let now = 0;
  let selected: string | null = null;
  let simple = false;
  let draw: ((options: CustomRenderMethodInput) => void) | null = null;
  let release = () => {};

  return {
    layer: {
      id,
      type: 'custom',
      renderingMode: '3d',
      onAdd(_, gl) {
        release();
        draw = prepare(gl as WebGL2RenderingContext);
      },
      onRemove() {
        release();
        draw = null;
      },
      render(_, options) {
        draw?.(options);
      },
    },
    setNow(progress) {
      if (progress === now) return;
      now = progress;
      map.triggerRepaint();
    },
    select(id) {
      selected = id;
      map.triggerRepaint();
    },
    simplify() {
      simple = true;
      map.triggerRepaint();
    },
  };

  function prepare(gl: WebGL2RenderingContext): (options: CustomRenderMethodInput) => void {
    const program = link(gl, VERTEX, FRAGMENT);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const at = {
      matrix: uniform('matrix'),
      stepSize: uniform('stepSize'),
      now: uniform('now'),
      duration: uniform('duration'),
      selected: uniform('selected'),
      facts: uniform('facts'),
      opacity: uniform('opacity'),
      detail: uniform('detail'),
      pass: uniform('pass'),
      sharpness: uniform('sharpness'),
    };
    let frame = 0;
    let stopped = false;

    const tiles = squares.map((square): Tile => {
      const features = buildings.features.slice(square.first, square.first + square.count);
      const shapes = fromAfar(features, square.origin);
      const props = features.map(({ properties }) => properties);
      return {
        square,
        buildings: props,
        bounds: boundsOf(shapes),
        block: upload(gl, shapes, buildMesh(shapes, isMist(props)), factsOf(shapes, props, timing)),
        real: null,
        since: 0,
        detailed: false,
        seen: 0,
      };
    });
    const byKey = new globalThis.Map(tiles.map((tile) => [tile.square.key, tile]));

    // Outlines follow a moment after the shapes. Without them the buildings still show.
    const worker = new Worker(new URL('./edges.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { key, edges } }: MessageEvent<EdgesReply>) => {
      const real = byKey.get(key)?.real;
      if (!real || real.ink || gl.isContextLost()) return;
      real.ink = real.connect(edges);
      real.inkCount = edges.length;
      map.triggerRepaint();
    };
    worker.onerror = (event) => console.warn('No outlines:', event.message);

    release = () => {
      stopped = true;
      worker.terminate();
    };

    function load(tile: Tile): void {
      const { key } = tile.square;
      store
        .load(key)
        .then((shapes) => {
          if (stopped || tile.real || gl.isContextLost()) return;
          const mesh = buildMesh(shapes, isMist(tile.buildings));
          tile.real = upload(gl, shapes, mesh, factsOf(shapes, tile.buildings, timing));
          tile.since = 0;
          const { corners, surfaces, triangles, stepAcross, stepUp } = shapes;
          const input = [{ corners, surfaces, triangles, stepAcross, stepUp }, mesh.vertices] as const;
          worker.postMessage({ key, input: [...input] } satisfies EdgesRequest);
        })
        .catch((error: unknown) => console.warn('Plain blocks for now:', error))
        // Also the next square in line can start.
        .finally(() => map.triggerRepaint());
    }

    /** Decides what each square looks like in this frame, and what to load or drop. */
    function choose(main: ArrayLike<number>, sharpness: number): Shown[] {
      const time = performance.now();
      const wanted: { tile: Tile; urgency: number }[] = [];
      const shown: Shown[] = [];
      for (const tile of tiles) {
        const matrix = toScreen(main, tile.square.origin);
        const look = lookAt(matrix, tile.bounds, sharpness, tile.detailed);
        tile.detailed = look.detailed;
        if (look.urgency > 0) {
          tile.seen = frame;
          if (!tile.real) wanted.push({ tile, urgency: look.urgency });
        }
        if (!look.visible) continue;
        if (!tile.real || !tile.detailed) {
          tile.since = 0;
          shown.push({ batch: tile.block, matrix, detail: 0 });
          continue;
        }
        tile.since ||= time;
        const detail = timing.duration === 0 ? 1 : Math.min(1, (time - tile.since) / APPEAR_MS);
        if (detail < 1) map.triggerRepaint();
        shown.push({ batch: tile.real, matrix, detail });
      }

      wanted.sort((a, b) => b.urgency - a.urgency);
      for (const { tile } of wanted) if (store.canLoad(tile.square.key)) load(tile);

      const held = tiles.filter(({ real }) => real).sort((a, b) => b.seen - a.seen);
      for (const tile of held.slice(KEEP)) {
        if (tile.seen === frame) continue;
        tile.real!.remove();
        tile.real = null;
      }
      return shown;
    }

    return ({ defaultProjectionData, fov }) => {
      frame++;
      const distance = map.getContainer().clientHeight / 2 / Math.tan(fov / 2);
      const sharpness = distance * pixelsPerMetre(map.getZoom(), map.getCenter().lat);
      const shown = choose(defaultProjectionData.mainMatrix, sharpness);

      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1f(at.now, now);
      gl.uniform1f(at.duration, timing.duration);
      gl.uniform1i(at.facts, 0);
      gl.uniform1f(at.sharpness, sharpness);
      const each = (
        list: Shown[],
        array: 'faces' | 'shadows' | 'ink',
        paint: (batch: Batch) => void,
      ) => {
        for (const { batch, matrix, detail } of list) {
          const { shapes } = batch;
          gl.bindTexture(gl.TEXTURE_2D, batch.image);
          gl.uniformMatrix4fv(at.matrix, false, matrix);
          gl.uniform3f(at.stepSize, shapes.stepAcross, shapes.stepAcross, shapes.stepUp);
          gl.uniform1f(at.detail, detail);
          gl.uniform1i(at.selected, selected === null ? -1 : shapes.ids.indexOf(selected));
          gl.bindVertexArray(batch[array]);
          paint(batch);
        }
      };

      if (!simple) {
        // Shadows lie on the ground, behind the bridges drawn before. Taking the
        // darkest of two colours keeps them even where they overlap.
        gl.uniform1i(at.pass, PASS.shadows);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.MIN);
        each(shown, 'shadows', ({ shadowCount }) =>
          gl.drawElements(gl.TRIANGLES, shadowCount, gl.UNSIGNED_INT, 0),
        );
        gl.blendEquation(gl.FUNC_ADD);
        gl.depthMask(true);
      }

      gl.uniform1i(at.pass, PASS.faces);
      // North is up here and down on the web map, so fronts turn the other way.
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.frontFace(gl.CCW);
      gl.disable(gl.BLEND);
      gl.uniform1f(at.opacity, 1);
      each(shown, 'faces', ({ solidCount }) =>
        gl.drawElements(gl.TRIANGLES, solidCount, gl.UNSIGNED_INT, 0),
      );

      const misty = shown.filter(({ batch }) => batch.mistCount > 0);
      const drawMist = ({ mistCount, solidCount }: Batch) =>
        gl.drawElements(gl.TRIANGLES, mistCount, gl.UNSIGNED_INT, solidCount * 4);
      // First only the depth, so walls inside the mist do not add up.
      gl.colorMask(false, false, false, false);
      each(misty, 'faces', drawMist);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.BLEND);
      gl.depthFunc(gl.LEQUAL);
      gl.uniform1f(at.opacity, UNKNOWN_OPACITY);
      each(misty, 'faces', drawMist);

      if (!simple) {
        const inked = shown.filter(({ batch }) => batch.ink);
        gl.uniform1i(at.pass, PASS.ink);
        gl.depthMask(false);
        each(inked, 'ink', ({ inkCount }) =>
          gl.drawElements(gl.LINES, inkCount, gl.UNSIGNED_INT, 0),
        );
        gl.depthMask(true);
      }
      gl.bindVertexArray(null);
    };
  }
}

const isMist = (buildings: BuildingProps[]) => (building: number) => buildings[building]!.year === null;

/** What the graphics chip needs to know about each building. */
function factsOf(shapes: Shapes, buildings: BuildingProps[], timing: RiseTiming): Float32Array {
  const facts = new Float32Array(Math.ceil(buildings.length / ROW) * ROW * 4);
  buildings.forEach(({ id, year }, index) => {
    const start = year === null ? ALWAYS : riseStartProgress(id, year, timing);
    facts.set(
      [
        Math.max(ALWAYS, start),
        shapes.tops[index]! * shapes.stepUp,
        parseInt(eraColor(year).slice(1), 16),
        // Neighbours of the same period stay apart when they differ a little.
        0.92 + 0.16 * hash01(`${id} shade`),
      ],
      index * 4,
    );
  });
  return facts;
}

/** The room that a square takes up, with its shadows. */
function boundsOf({ corners, stepAcross, stepUp }: Shapes): Bounds {
  const count = corners.length / 3;
  const range = (axis: number) => {
    const values = corners.subarray(axis * count, (axis + 1) * count);
    return [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))] as const;
  };
  const [west, east] = range(0);
  const [south, north] = range(1);
  const top = range(2)[1] * stepUp;
  return {
    west: west * stepAcross,
    south: south * stepAcross,
    east: east * stepAcross - (SUN[0] / SUN[2]) * top,
    north: north * stepAcross - (SUN[1] / SUN[2]) * top,
    top,
  };
}

/** Puts a mesh on the graphics chip. */
function upload(gl: WebGL2RenderingContext, shapes: Shapes, mesh: Mesh, facts: Float32Array): Batch {
  const vertices = gl.createBuffer();
  const orders: WebGLBuffer[] = [];
  const arrays: WebGLVertexArrayObject[] = [];
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);

  /** The same corners, joined in the given order. */
  const connect = (order: Uint32Array): WebGLVertexArrayObject => {
    const joined = gl.createVertexArray();
    const buffer = gl.createBuffer();
    arrays.push(joined);
    orders.push(buffer);
    gl.bindVertexArray(joined);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.SHORT, false, STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_SHORT, STRIDE, 6);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.BYTE, true, STRIDE, 8);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.SHORT, false, STRIDE, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return joined;
  };
  const lit = sunlit(mesh);
  const faces = connect(mesh.indices);
  const shadows = connect(lit);

  const image = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, image);
  // The map may have left these on for its own images.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const rows = facts.length / 4 / ROW;
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, ROW, rows, 0, gl.RGBA, gl.FLOAT, facts);
  for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
  }

  return {
    // Drawing needs only the measures. The large lists are on the graphics chip now.
    shapes: { ...shapes, corners: new Int16Array(0), surfaces: new Uint16Array(0), triangles: new Uint16Array(0), facades: new Int16Array(0) },
    image,
    faces,
    shadows,
    ink: null,
    solidCount: mesh.solidCount,
    mistCount: mesh.indices.length - mesh.solidCount,
    shadowCount: lit.length,
    inkCount: 0,
    connect,
    remove() {
      for (const array of arrays) gl.deleteVertexArray(array);
      for (const order of orders) gl.deleteBuffer(order);
      gl.deleteBuffer(vertices);
      gl.deleteTexture(image);
    },
  };
}

/** The solid faces that catch the sun. Together they cast the whole shadow. */
export function sunlit({ vertices, indices, solidCount }: Mesh): Uint32Array {
  const normals = new Int8Array(vertices);
  return indices.subarray(0, solidCount).filter((_, i, all) => {
    const at = all[i - (i % 3)]! * STRIDE + 8;
    return SUN[0] * normals[at]! + SUN[1] * normals[at + 1]! + SUN[2] * normals[at + 2]! > 0;
  });
}

/** Compiles the two halves of a drawing program. */
export function link(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Map shapes: ${gl.getProgramInfoLog(program)}`);
  }
  return program;
}
