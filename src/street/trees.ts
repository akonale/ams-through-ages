import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  InstancedMesh,
  Matrix4,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Material,
} from 'three';

/** A small repeatable random generator, so trees look the same on every visit. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Left half: a cluster of leaves. Right half: bark. */
export function createTreeTexture(): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size * 2;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  const random = createRandom(7);
  for (let i = 0; i < 300; i++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * size * 0.42;
    const light = 27 + random() * 17;
    context.fillStyle = `hsl(${78 + random() * 24} ${20 + random() * 13}% ${light}%)`;
    context.save();
    context.translate(size / 2 + Math.cos(angle) * distance, size / 2 + Math.sin(angle) * distance);
    context.rotate(random() * Math.PI);
    context.beginPath();
    context.ellipse(0, 0, 11, 6, 0, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }
  context.fillStyle = '#6b6156';
  context.fillRect(size, 0, size, size);
  for (let i = 0; i < 260; i++) {
    context.fillStyle = random() < 0.5 ? 'rgb(60 52 44 / 45%)' : 'rgb(140 130 116 / 35%)';
    context.fillRect(size + random() * size, random() * size, 3 + random() * 5, 20 + random() * 50);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** One city tree of about 12 metres: a forked trunk, and a crown made of leaf cards. */
export function createTreeGeometry(seed: number): BufferGeometry {
  const random = createRandom(seed);
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  /** 1 for bark. Leaves are always darker than that. */
  const shade: number[] = [];
  const middles: number[] = [];
  const facings: number[] = [];
  const index: number[] = [];

  const limb = (from: Vector3, to: Vector3, thick: number, thin: number) => {
    const sides = 6;
    const base = position.length / 3;
    const direction = to.clone().sub(from).normalize();
    const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction);
    for (const [end, radius, v] of [
      [from, thick, 0],
      [to, thin, 1],
    ] as const) {
      for (let i = 0; i <= sides; i++) {
        const angle = (i / sides) * Math.PI * 2;
        const out = new Vector3(Math.cos(angle), 0, Math.sin(angle)).applyQuaternion(turn);
        position.push(end.x + out.x * radius, end.y + out.y * radius, end.z + out.z * radius);
        normal.push(out.x, out.y, out.z);
        uv.push(0.52 + (i / sides) * 0.46, v);
        shade.push(1);
        middles.push(0, 0, 0);
        facings.push(0, 0, 0);
      }
    }
    for (let i = 0; i < sides; i++) {
      const [a, b] = [base + i, base + i + sides + 1];
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  };

  const fork = new Vector3((random() - 0.5) * 0.4, 4.2, (random() - 0.5) * 0.4);
  limb(new Vector3(0, -0.2, 0), fork, 0.24, 0.17);
  const middle = new Vector3(0, 8, 0);
  const clumps: Vector3[] = [new Vector3(0, 9.6, 0)];
  for (let i = 0; i < 6; i++) {
    const angle = ((i + random() * 0.6) / 6) * Math.PI * 2;
    const reach = 1.7 + random() * 0.9;
    const tip = new Vector3(Math.cos(angle) * reach, 6.2 + random() * 2.8, Math.sin(angle) * reach);
    limb(fork, tip, 0.11, 0.04);
    clumps.push(tip);
  }

  for (const clump of clumps) {
    for (let i = 0; i < 17; i++) {
      const out = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      const center = clump.clone().addScaledVector(out, 0.5 + random() * 1.15);
      const half = 0.6 + random() * 0.45;
      const facing = new Quaternion().setFromUnitVectors(
        new Vector3(0, 0, 1),
        new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
      );
      const base = position.length / 3;
      const light = center.clone().sub(middle).normalize();
      // Deep inside the crown and at its underside it is darker.
      const depth = Math.min(1, center.distanceTo(middle) / 3.4);
      const dark = Math.min(0.99, 0.66 + 0.34 * depth + 0.25 * Math.max(-0.6, light.y));
      const across = new Vector3(0, 0, 1).applyQuaternion(facing);
      for (const [x, y] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const corner = new Vector3(x * half, y * half, 0).applyQuaternion(facing).add(center);
        position.push(corner.x, corner.y, corner.z);
        normal.push(light.x, light.y, light.z);
        uv.push(((x + 1) / 2) * 0.5, (y + 1) / 2);
        shade.push(dark);
        middles.push(center.x, center.y, center.z);
        facings.push(across.x, across.y, across.z);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('shade', new BufferAttribute(new Float32Array(shade), 1));
  geometry.setAttribute('center', new BufferAttribute(new Float32Array(middles), 3));
  geometry.setAttribute('facing', new BufferAttribute(new Float32Array(facings), 3));
  geometry.setIndex(index);
  return geometry;
}

/** Trees at their registered places. Size and shape are made up; the register has neither. */
export function plantTrees(
  spots: Int16Array,
  shapes: BufferGeometry[],
  material: Material,
): InstancedMesh[] {
  const groups = shapes.map((): Matrix4[] => []);
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < spots.length; i += 2) {
    const random = createRandom(spots[i]! * 7919 + spots[i + 1]!);
    const size = 0.72 + random() * 0.5;
    groups[Math.floor(random() * shapes.length)]!.push(
      new Matrix4().compose(
        new Vector3(spots[i]! / 100, 0, -spots[i + 1]! / 100),
        new Quaternion().setFromAxisAngle(up, random() * Math.PI * 2),
        new Vector3(size, size * (0.9 + random() * 0.25), size),
      ),
    );
  }
  return groups.flatMap((places, i) => {
    if (places.length === 0) return [];
    const mesh = new InstancedMesh(shapes[i]!, material, places.length);
    places.forEach((place, n) => mesh.setMatrixAt(n, place));
    mesh.computeBoundingSphere();
    return [mesh];
  });
}
