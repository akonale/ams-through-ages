import type { CustomRenderMethodInput, Map } from 'maplibre-gl';
import type { Bridge } from '../data/canals';
import type { Pacing } from '../time/pacing';
import type { Area } from './area';
import { BRIDGE_STRIDE, buildBridges } from './bridges';
import { GROUND_COLORS } from './ground-colors';
import { toScreen } from './projection';
import { EARTH_CIRCUMFERENCE } from './shapes';
import { link } from './shapes-layer';

const LAYER = 'bridges';
/** The veil lies on the ground, so what stands up must fade by itself: 40% every 40 m. */
const CLEAR_PER_METRE = 0.6 ** (1 / 40);
const RAILING_OPACITY = 0.5;

const VERTEX = /* glsl */ `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 corner;
  layout(location = 1) in vec3 normal;
  layout(location = 2) in vec3 color;
  layout(location = 3) in vec2 when; // start, mist
  uniform mat4 matrix;
  uniform float now;
  uniform float duration;
  uniform vec3 ground;
  out vec3 tint;

  // The same sun as the buildings.
  const vec3 SUN = vec3(-0.55, -0.48, 0.68);

  void main() {
    if (now < when.x) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float amount = duration > 0.0 ? smoothstep(0.0, 1.0, (now - when.x) / duration) : 1.0;
    gl_Position = matrix * vec4(corner.xy, corner.z * amount, 1.0);
    float light = 0.7 + 0.36 * max(0.0, dot(normal, SUN));
    tint = mix(min(color * light, 1.0), ground, when.y);
  }
`;

const FRAGMENT = /* glsl */ `#version 300 es
  precision mediump float;
  in vec3 tint;
  uniform float opacity;
  out vec4 color;
  void main() {
    color = vec4(tint * opacity, opacity);
  }
`;

/** Draws the bridges, and returns a function that shows them at a moment in the playback. */
export function addBridges(
  map: Map,
  bridges: Bridge[],
  area: Area,
  { pacing, duration }: { pacing: Pacing; duration: number },
): (progress: number) => void {
  const origin = bridges[0]?.left[0];
  if (!origin) return () => {};
  const perLat = EARTH_CIRCUMFERENCE / 360;
  const perLng = perLat * Math.cos((origin[1] * Math.PI) / 180);
  const toMetres = ([lng, lat]: [number, number]): [number, number] => [
    (lng - origin[0]) * perLng,
    (lat - origin[1]) * perLat,
  ];

  const mesh = buildBridges(
    bridges.map(({ left, right, piers, from }) => {
      const [x, y] = toMetres(left[0]!);
      const [nearX, nearY] = toMetres(area.nearest(left[0]!));
      return {
        left: left.map(toMetres),
        right: right.map(toMetres),
        piers,
        start: pacing.progressAt(from),
        mist: 1 - CLEAR_PER_METRE ** Math.hypot(x - nearX, y - nearY),
      };
    }),
  );

  let now = 0;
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

  return (progress) => {
    if (progress === now) return;
    now = progress;
    map.triggerRepaint();
  };

  function prepare(gl: WebGL2RenderingContext): (options: CustomRenderMethodInput) => void {
    const program = link(gl, VERTEX, FRAGMENT);
    const at = Object.fromEntries(
      ['matrix', 'now', 'duration', 'ground', 'opacity'].map((name) => [
        name,
        gl.getUniformLocation(program, name),
      ]),
    );
    const land = parseInt(GROUND_COLORS.land.slice(1), 16);
    const parts = [
      { corners: mesh.solid, opacity: 1 },
      { corners: mesh.railings, opacity: RAILING_OPACITY },
    ].map(({ corners, opacity }) => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
      [3, 3, 3, 2].forEach((size, i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, BRIDGE_STRIDE * 4, i * 12);
      });
      return { array, opacity, count: corners.length / BRIDGE_STRIDE };
    });
    gl.bindVertexArray(null);

    return ({ defaultProjectionData }) => {
      gl.useProgram(program);
      gl.uniformMatrix4fv(at.matrix!, false, toScreen(defaultProjectionData.mainMatrix, origin!));
      gl.uniform1f(at.now!, now);
      gl.uniform1f(at.duration!, duration);
      gl.uniform3f(at.ground!, (land >> 16) / 255, ((land >> 8) & 255) / 255, (land & 255) / 255);
      // Both sides of a railing and the inside of an arch can be seen.
      gl.disable(gl.CULL_FACE);
      for (const { array, opacity, count } of parts) {
        gl.bindVertexArray(array);
        gl.uniform1f(at.opacity!, opacity);
        if (opacity < 1) {
          gl.enable(gl.BLEND);
          gl.depthMask(false);
        } else {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
        }
        gl.drawArrays(gl.TRIANGLES, 0, count);
      }
      gl.depthMask(true);
      gl.bindVertexArray(null);
    };
  }
}
