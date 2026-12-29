import type { CustomRenderMethodInput, Map } from 'maplibre-gl';
import type { Fleet, ShipType } from '../data/ships';
import type { Pacing } from '../time/pacing';
import type { Area } from './area';
import { pixelsPerMetre, toScreen } from './projection';
import { planVoyages, shipScale } from './sailing';
import { EARTH_CIRCUMFERENCE } from './shapes';
import { link } from './shapes-layer';
import { buildShip, SHIP_SIZES, SHIP_STRIDE } from './ship-models';

const LAYER = 'ships';
/** The veil lies on the ground, so what stands on the water must fade by itself: 40% every 40 m. */
const CLEAR_PER_METRE = 0.6 ** (1 / 40);
const INVISIBLE = 0.02;

const VERTEX = /* glsl */ `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 corner;
  layout(location = 1) in vec3 normal;
  layout(location = 2) in vec4 color;
  uniform mat4 matrix;
  uniform vec4 place; // east, north, bow direction
  uniform vec2 size; // along the water, up
  uniform float presence;
  out vec4 tint;

  // The same sun as the buildings.
  const vec3 SUN = vec3(-0.55, -0.48, 0.68);

  vec2 turn(vec2 v) {
    return vec2(v.x * place.z - v.y * place.w, v.x * place.w + v.y * place.z);
  }

  void main() {
    gl_Position = matrix * vec4(place.xy + turn(corner.xy) * size.x, corner.z * size.y, 1.0);
    float light = 0.7 + 0.36 * max(0.0, dot(vec3(turn(normal.xy), normal.z), SUN));
    float opacity = color.a * presence;
    tint = vec4(min(color.rgb * light, 1.0) * opacity, opacity);
  }
`;

const FRAGMENT = /* glsl */ `#version 300 es
  precision mediump float;
  in vec4 tint;
  out vec4 color;
  void main() {
    color = tint;
  }
`;

export interface ShipTiming {
  pacing: Pacing;
  /** 0 with reduced motion: then the ships lie still. */
  duration: number;
}

/**
 * Draws the ships and returns a function that shows them at a year. A handful
 * of small draws per frame, and only in frames that are drawn anyway.
 */
export function addShips(
  map: Map,
  fleet: Fleet,
  area: Area,
  timing: ShipTiming,
  playSeconds: number,
): (year: number) => void {
  const origin = Object.values(fleet.routes)[0]!.path[0]!;
  const perLat = EARTH_CIRCUMFERENCE / 360;
  const perLng = perLat * Math.cos((origin[1] * Math.PI) / 180);
  const toMetres = ([lng, lat]: [number, number]): [number, number] => [
    (lng - origin[0]) * perLng,
    (lat - origin[1]) * perLat,
  ];
  const clearness = (x: number, y: number) => {
    const [nearX, nearY] = toMetres(area.nearest([origin[0] + x / perLng, origin[1] + y / perLat]));
    return CLEAR_PER_METRE ** Math.hypot(x - nearX, y - nearY);
  };
  const voyages = planVoyages(fleet, { ...timing, playSeconds, toMetres });

  let progress = 0;
  let draw: ((options: CustomRenderMethodInput) => void) | null = null;
  map.addLayer({
    id: LAYER,
    type: 'custom',
    renderingMode: '3d',
    onAdd(_, gl) {
      draw = prepare(gl as WebGL2RenderingContext);
    },
    onRemove() {
      draw = null;
    },
    render(_, options) {
      draw?.(options);
    },
  });

  return (year) => {
    const next = timing.pacing.progressAt(year);
    if (next === progress) return;
    progress = next;
    map.triggerRepaint();
  };

  function prepare(gl: WebGL2RenderingContext): (options: CustomRenderMethodInput) => void {
    const program = link(gl, VERTEX, FRAGMENT);
    const at = Object.fromEntries(
      ['matrix', 'place', 'size', 'presence'].map((name) => [name, gl.getUniformLocation(program, name)]),
    );
    const types = [...new Set(voyages.map(({ type }) => type))];
    const models = new globalThis.Map(
      types.map((type): [ShipType, { array: WebGLVertexArrayObject; count: number }] => {
        const corners = buildShip(type);
        const array = gl.createVertexArray();
        gl.bindVertexArray(array);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
        [3, 3, 4].forEach((size, i) => {
          gl.enableVertexAttribArray(i);
          gl.vertexAttribPointer(i, size, gl.FLOAT, false, SHIP_STRIDE * 4, i * 12);
        });
        return [type, { array, count: corners.length / SHIP_STRIDE }];
      }),
    );
    gl.bindVertexArray(null);

    return ({ defaultProjectionData }) => {
      gl.useProgram(program);
      gl.uniformMatrix4fv(at.matrix!, false, toScreen(defaultProjectionData.mainMatrix, origin));
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(true);
      const sharpness = pixelsPerMetre(map.getZoom(), origin[1]);
      for (const { type, room, at: placeAt } of voyages) {
        const ship = placeAt(progress);
        if (!ship) continue;
        const presence = ship.presence * clearness(ship.x, ship.y);
        if (presence < INVISIBLE) continue;
        const scale = shipScale(type, room, sharpness);
        // Ships in the canals stay low enough for the bridges.
        const up = SHIP_SIZES[type].open ? scale : 1;
        gl.uniform4f(at.place!, ship.x, ship.y, ship.ahead[0], ship.ahead[1]);
        gl.uniform2f(at.size!, scale, up);
        gl.uniform1f(at.presence!, presence);
        const { array, count } = models.get(type)!;
        gl.bindVertexArray(array);
        gl.drawArrays(gl.TRIANGLES, 0, count);
      }
      gl.bindVertexArray(null);
    };
  }
}
