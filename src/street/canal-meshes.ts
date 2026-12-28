import {
  AlwaysStencilFunc,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  NotEqualStencilFunc,
  ReplaceStencilOp,
  Shape,
  ShapeGeometry,
  Path,
  Vector2,
  type Material,
} from 'three';
import { LEVEL, quayStrip } from './geometry';
import type { OldCanal } from './old-canals';

const HOLE = 1;
/** How far the bed drops while a canal is dug: below the water, so that floods it. */
const BED = LEVEL.water - 0.4;
/** Ground kind 0 in the shader: bare earth and grass. */
const EARTH = 0;
const STONE = 9;
const COPING = 0.45;

/** Leaves out the ground wherever a canal that is now a street lies open. */
export function openToCanals(material: Material): void {
  material.stencilWrite = true;
  material.stencilRef = HOLE;
  material.stencilFunc = NotEqualStencilFunc;
}

/** Draws nothing, but marks where the ground is open. Must be drawn before the ground. */
const holeMaterial = new MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
  stencilWrite: true,
  stencilRef: HOLE,
  stencilFunc: AlwaysStencilFunc,
  stencilZPass: ReplaceStencilOp,
});

export interface CanalMesh {
  group: Group;
  /** Its water, when that is not part of today's ground. */
  water: Mesh | null;
  show(amount: number): void;
}

export function buildCanal(
  canal: OldCanal,
  materials: { ground: Material; edge: Material; water: Material },
): CanalMesh {
  const shapes = canal.polygons.map(([outline, ...holes]) => {
    const points = (ring: [number, number][]) => ring.map(([x, y]) => new Vector2(x, y));
    const shape = new Shape(points(outline!));
    shape.holes.push(...holes.map((hole) => new Path(points(hole))));
    return shape;
  });
  const group = new Group();
  const flat = (material: Material, height: number) => {
    const geometry = new ShapeGeometry(shapes).rotateX(-Math.PI / 2);
    const kinds = new Float32Array(geometry.getAttribute('position').count).fill(EARTH);
    geometry.setAttribute('kind', new BufferAttribute(kinds, 1));
    const mesh = new Mesh(geometry, material);
    mesh.position.y = height;
    group.add(mesh);
    return mesh;
  };

  const bed = flat(materials.ground, 0);
  bed.receiveShadow = true;
  let water: Mesh | null = null;
  if (canal.filled) {
    flat(holeMaterial, 0).renderOrder = -1;
    water = flat(materials.water, LEVEL.water);
    const outlines = canal.polygons.flat();
    const walls = new Mesh(quayStrip(outlines), materials.edge);
    walls.receiveShadow = true;
    const coping = new Mesh(copingStrip(canal), materials.ground);
    coping.receiveShadow = true;
    group.add(walls, coping);
  }

  return {
    group,
    water,
    show(amount) {
      // Today's canals only need this until they are dug, old ones only while they are there.
      group.visible = canal.filled ? amount > 0 : amount < 1;
      bed.visible = amount < 1;
      bed.position.y = BED * amount - 0.01;
      group.updateMatrixWorld(true);
    },
  };
}

/** The stone edge of the quay, just outside the water. */
function copingStrip({ polygons }: OldCanal): BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  for (const [outline] of polygons) {
    const ring = outline!;
    const area = ring.reduce((sum, [x, y], i) => {
      const [nx, ny] = ring[(i + 1) % ring.length]!;
      return sum + x * ny - nx * y;
    }, 0);
    const side = area > 0 ? 1 : -1;
    ring.forEach(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 0.01) return;
      const [ox, oy] = [((by - ay) / length) * COPING * side, (-(bx - ax) / length) * COPING * side];
      const base = position.length / 3;
      for (const [x, y] of [[ax, ay], [bx, by], [bx + ox, by + oy], [ax + ox, ay + oy]] as const) {
        position.push(x, 0.02, -y);
      }
      if (side > 0) index.push(base, base + 2, base + 1, base, base + 3, base + 2);
      else index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
  }
  const count = position.length / 3;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute(
    'normal',
    new BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3),
  );
  geometry.setAttribute('kind', new BufferAttribute(new Float32Array(count).fill(STONE), 1));
  geometry.setIndex(index);
  return geometry;
}
