import {
  DirectionalLight,
  Fog,
  Group,
  HalfFloatType,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type BufferGeometry,
} from 'three';
import type { RiseTiming } from '../time/rise';
import { fetchUnzipped } from '../data/unzip';
import { readCell, type Cell, type StreetBuilding } from './cell';
import { buildCanal, openToCanals, type CanalMesh } from './canal-meshes';
import { pavedAt } from './laid-out';
import { buildMonument } from './monuments';
import { distance, findViewpoint, lookAt, type Surroundings } from './viewpoint';
import type { Monument } from '../data/monuments';
import { isInside, type OldCanal, type OldCanals } from './old-canals';
import { buildEdges, buildGround, buildHouses, LEVEL, markLaidOut, startOf } from './geometry';
import {
  createEdgeMaterial,
  createGroundMaterial,
  createHouseMaterial,
  createHouseShadowMaterial,
  createLeafMaterial,
  createSkyMaterial,
  createWaterMaterial,
  MIST,
  shared,
  SUN,
} from './materials';
import { createTreeGeometry, createTreeTexture, plantTrees } from './trees';
import type { Spot, StreetIndex, WalkMap } from './walk-map';

export const EYE_HEIGHT = 1.7;
/** Squares are loaded a little beyond where the mist hides everything. */
const MIST_END = 250;
/** Metres from the middle of a monument to its outer steps. */
const MONUMENT_REACH = 18;
const LOAD_REACH = 230;
const DROP_REACH = 420;
const LOADS_AT_ONCE = 4;
const SHADOW_REACH = 75;
const WATER_NEAR = 90;

export interface View {
  spot: Spot;
  /** Radians, clockwise from north. */
  heading: number;
  /** Radians, up is positive. */
  pitch: number;
}

export type Hit = { building: StreetBuilding } | { spot: Spot };

interface LoadedCell {
  group: Group;
  houses: Mesh | null;
  water: Mesh | null;
  trees: Mesh[];
  streetTrees: { canal: OldCanal; meshes: Mesh[] }[];
  cell: Cell;
  /** Year its streets were laid out, 0 when they were always there. */
  laid: number;
}

/** From sharp to light. A slow phone moves down until it runs smoothly. */
const QUALITY = [
  { pixels: 2, mirror: true },
  { pixels: 1.5, mirror: true },
  { pixels: 1.25, mirror: false },
  { pixels: 1, mirror: false },
  { pixels: 0.75, mirror: false },
];
const SLOW_FRAME_MS = 30;

export class StreetScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(65, 1, 0.1, 700);
  private readonly mirrorCamera = new PerspectiveCamera();
  private readonly mirror = new WebGLRenderTarget(512, 512, { type: HalfFloatType, samples: 0 });
  private readonly sun = new DirectionalLight('#ffe9cc', 3);
  private readonly marker: Mesh<RingGeometry, MeshBasicMaterial>;
  private readonly materials = {
    house: createHouseMaterial(),
    houseShadow: createHouseShadowMaterial(),
    ground: createGroundMaterial(),
    edge: createEdgeMaterial(),
    /** Like the ground, these make way for canals that are streets today. */
    street: createGroundMaterial(),
    kerb: createEdgeMaterial(),
    water: createWaterMaterial(),
    leaf: createLeafMaterial(createTreeTexture()),
  };
  private readonly treeShapes = [11, 23, 42].map(createTreeGeometry);
  private readonly monuments = new Map<string, { spot: Spot; monument: Monument }>();
  private readonly loads = new Set<Promise<unknown>>();
  private readonly cells = new Map<string, LoadedCell | 'loading' | 'failed'>();
  private readonly available: Set<string>;
  private readonly canals: CanalMesh[];
  private readonly raycaster = new Raycaster();
  private view: View = { spot: [0, 0], heading: 0, pitch: 0 };
  private shownTime = false;
  private covered = 0;
  private quality = 0;
  private slowness = 0;
  private lastFrame = 0;
  private shadowSpot: Spot = [NaN, NaN];
  private needsShadow = true;
  private needsFrame = true;

  constructor(
    private readonly index: StreetIndex,
    private readonly dataUrl: string,
    private readonly timing: RiseTiming,
    private readonly currentYear: number,
    private readonly oldCanals: OldCanals,
    private readonly laidOut: (spot: Spot) => number,
  ) {
    this.available = new Set(index.cells.map((cell) => cell.join('-')));
    this.renderer = new WebGLRenderer({
      antialias: true,
      // Marks where the ground opens for canals that are streets today.
      stencil: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.canvas = this.renderer.domElement;

    shared.duration.value = timing.duration;
    shared.mirror.value = this.mirror.texture;
    this.scene.background = MIST;
    this.scene.fog = new Fog(MIST, 45, MIST_END);
    this.scene.add(new HemisphereLight('#e2eef2', '#b3a793', 2.5));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.bias = -0.0006;
    Object.assign(this.sun.shadow.camera, {
      left: -SHADOW_REACH,
      right: SHADOW_REACH,
      top: SHADOW_REACH,
      bottom: -SHADOW_REACH,
      near: 1,
      far: 320,
    });
    this.scene.add(this.sun, this.sun.target);

    const sky = new Mesh(new SphereGeometry(500, 24, 16), createSkyMaterial());
    sky.frustumCulled = false;
    sky.renderOrder = 1;
    this.scene.add(sky);

    openToCanals(this.materials.street);
    openToCanals(this.materials.kerb);
    this.canals = oldCanals.canals.map((canal) => buildCanal(canal, this.materials));
    for (const { group } of this.canals) this.scene.add(group);

    this.marker = new Mesh(
      new RingGeometry(0.34, 0.46, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: '#ffe066', transparent: true, fog: false, toneMapped: false }),
    );
    this.marker.visible = false;
    this.scene.add(this.marker);
  }

  /** `covered` is how much of the bottom lies under the time controls. */
  resize(width: number, height: number, covered = this.covered): void {
    this.covered = covered;
    const ratio = Math.min(window.devicePixelRatio || 1, QUALITY[this.quality]!.pixels);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // A tall phone sees less to the sides, so it gets a wider lens.
    const across = 2 * Math.atan(Math.tan((62 * Math.PI) / 360) / this.camera.aspect);
    this.camera.fov = Math.min(84, Math.max(58, (across * 180) / Math.PI));
    // The horizon sits in the middle of what is left, not of the whole screen.
    this.camera.setViewOffset(width, height, 0, covered / 2, width, height);
    this.mirror.setSize(Math.round((width * ratio) / 2), Math.round((height * ratio) / 2));
    this.needsFrame = true;
  }

  look(view: View): void {
    this.view = view;
    this.needsFrame = true;
    void this.loadAround(view.spot);
  }

  showTime(progress: number, year: number): void {
    if (this.shownTime && shared.now.value === progress && shared.year.value === year) return;
    this.shownTime = true;
    shared.now.value = progress;
    shared.year.value = year;
    this.canals.forEach(({ show }, i) => show(this.oldCanals.canals[i]!.at(progress)));
    for (const cell of this.loadedCells()) this.showTrees(cell);
    this.needsFrame = true;
    this.needsShadow = true;
  }

  /** Shows a ring on the ground where a tap would go, or hides it. */
  mark(spot: Spot | null, strength = 1): void {
    this.marker.visible = spot !== null;
    if (spot) this.marker.position.set(spot[0], 0.03, -spot[1]);
    this.marker.material.opacity = strength;
    this.needsFrame = true;
  }

  /** What is under a point of the screen, from -1 to 1 on both axes. */
  pick(x: number, y: number): Hit | null {
    this.placeCamera();
    this.raycaster.setFromCamera(new Vector2(x, y), this.camera);
    this.raycaster.far = MIST_END;
    const ground = this.raycaster.ray.intersectPlane(
      new Plane(new Vector3(0, 1, 0), 0),
      new Vector3(),
    );
    const groundDistance = ground?.distanceTo(this.camera.position) ?? Infinity;
    const building = this.firstBuilding(groundDistance);
    if (building) return { building };
    return ground && groundDistance < 120 ? { spot: [ground.x, -ground.z] } : null;
  }

  /** The first building that the ray hits, among those that stand by now. */
  private firstBuilding(reach: number, wanted?: string): StreetBuilding | null {
    this.raycaster.far = Math.min(reach, MIST_END);
    const loaded = this.loadedCells();
    const hits = this.raycaster.intersectObjects(
      loaded.flatMap(({ houses }) => houses ?? []),
      false,
    );
    for (const { object, face } of hits) {
      const { cell } = loaded.find(({ houses }) => houses === object)!;
      const number = (object as Mesh<BufferGeometry>).geometry.getAttribute('look').getW(face!.a);
      const building = cell.buildings[number]!;
      if (building.id === wanted || startOf(building, this.timing) <= shared.now.value) {
        return building;
      }
    }
    return null;
  }

  /** Where to stand for a good view of one building. Its square has to be loaded. */
  viewOf(id: string, walk: WalkMap, standAt?: Spot): View | null {
    const home = this.loadedCells().find(({ cell }) => cell.buildings.some((b) => b.id === id));
    if (!home?.houses) return null;
    const number = home.cell.buildings.findIndex((b) => b.id === id);
    const position = home.houses.geometry.getAttribute('position');
    const look = home.houses.geometry.getAttribute('look');
    const corners: Spot[] = [];
    const all: { spot: Spot; height: number }[] = [];
    for (let i = 0; i < look.count; i++) {
      if (look.getW(i) !== number) continue;
      const height = position.getY(i);
      const spot: Spot = [
        home.group.position.x + position.getX(i),
        -home.group.position.z - position.getZ(i),
      ];
      all.push({ spot, height });
      if (look.getX(i) >= 0 && height <= 1) corners.push(spot);
    }
    if (corners.length === 0) return null;
    const middle = middleOf(corners);
    all.sort((a, b) => b.height - a.height);
    const { spot: summit, height: top } = all[0]!;
    // The middle of the tower, if there is one, and not a corner of its roof.
    const peak = middleOf(
      all
        .filter(({ height, spot }) => height > top * 0.85 && distance(spot, summit) < 12)
        .map(({ spot }) => spot),
    );
    const roof = all[Math.floor(all.length / 2)]!.height;

    const roomAbove = this.roomAbove();
    const sight = { corners, middle, peak, top, roomAbove };
    const chosen = standAt && walk.nearest(standAt);
    if (chosen) return lookAt(chosen, sight);

    // Nothing may have been drawn yet, and until then the squares do not know their place.
    this.scene.updateMatrixWorld();
    const eye = new Vector3();
    const aim = new Vector3();
    return findViewpoint(sight, walk, {
      visible: ([east, north]) => {
        eye.set(east, EYE_HEIGHT, -north);
        const away = Math.hypot(middle[0] - east, middle[1] - north) || 1;
        // To the left and right of the middle, seen from here.
        const side: Spot = [(middle[1] - north) / away, -(middle[0] - east) / away];
        const wide = Math.max(
          ...corners.map(([x, y]) => (x - middle[0]) * side[0] + (y - middle[1]) * side[1]),
        );
        const points: [Spot, number][] = [
          [peak, top * 0.85],
          [peak, top * 0.5],
          ...[-0.6, 0, 0.6].map((across): [Spot, number] => [
            [middle[0] + side[0] * wide * across, middle[1] + side[1] * wide * across],
            Math.max(2, roof * 0.6),
          ]),
        ];
        const seen = points.filter(([[x, y], height]) => {
          this.raycaster.set(eye, aim.set(x, height, -y).sub(eye).normalize());
          return this.firstBuilding(MIST_END, id)?.id === id;
        });
        return seen.length / points.length;
      },
      treesBetween: this.countTrees(),
    });
  }

  /** Puts a monument on the ground. It rises in its year, like a building. */
  addMonument(monument: Monument, [east, north]: Spot): void {
    const mesh = new Mesh(buildMonument(monument, this.timing), this.materials.house);
    mesh.customDepthMaterial = this.materials.houseShadow;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.set(east, 0, -north);
    this.scene.add(mesh);
    this.monuments.set(monument.name, { spot: [east, north], monument });
  }

  /** Where to stand for a good view of a monument, or null if there is none by that name. */
  viewOfMonument(name: string, walk: WalkMap): View | null {
    const found = this.monuments.get(name);
    if (!found) return null;
    const { spot, monument } = found;
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i): Spot => {
      const angle = (i / 4) * Math.PI;
      return [spot[0] + Math.cos(angle) * MONUMENT_REACH, spot[1] + Math.sin(angle) * MONUMENT_REACH];
    });
    const sight = {
      corners,
      middle: spot,
      peak: spot,
      top: monument.height,
      roomAbove: this.roomAbove(),
    };
    this.scene.updateMatrixWorld();
    const eye = new Vector3();
    const aim = new Vector3();
    return findViewpoint(sight, walk, {
      visible: ([east, north]) => {
        eye.set(east, EYE_HEIGHT, -north);
        aim.set(spot[0], monument.height * 0.4, -spot[1]).sub(eye).normalize();
        this.raycaster.set(eye, aim);
        return this.firstBuilding(distance([east, north], spot)) ? 0 : 1;
      },
      treesBetween: this.countTrees(),
    });
  }

  /** How far above the middle of the view the top of a building may be, as an angle. */
  private roomAbove(): number {
    // The time controls push the middle of the view up. Some sky above the top looks better.
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const free = 1 - this.covered / this.renderer.getSize(new Vector2()).y;
    return Math.atan(half * free * 0.85);
  }

  private countTrees(): Surroundings['treesBetween'] {
    const trees = this.loadedCells().flatMap(({ cell, group }) =>
      Array.from({ length: cell.trees.length / 2 }, (_, i): Spot => [
        group.position.x + cell.trees[i * 2]! / 100,
        -group.position.z + cell.trees[i * 2 + 1]! / 100,
      ]),
    );
    return (from, to) => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      const [dx, dy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
      return trees.filter(([x, y]) => {
        const along = (x - from[0]) * dx + (y - from[1]) * dy;
        const beside = Math.abs((x - from[0]) * dy - (y - from[1]) * dx);
        // A tree close by hides much more than its own width.
        return along > 0 && along < length && beside < Math.max(2.5, along < 16 ? along * 0.5 : 0);
      }).length;
    };
  }

  /** Waits until the squares right around a place are there. */
  async ready(spot: Spot, reach = 60): Promise<void> {
    void this.loadAround(spot, reach);
    // Some of them may have been on their way already.
    await Promise.all(this.loads);
  }

  /** Draws when something changed. Moving water always asks for a next frame. */
  render(now: number, animate: boolean): void {
    const near = this.waterNear();
    if (!this.needsFrame && !(near && animate)) {
      this.lastFrame = 0;
      return;
    }
    this.needsFrame = false;
    shared.time.value = animate ? now / 1000 : 0;
    this.placeCamera();
    this.placeSun();
    const { mirror } = QUALITY[this.quality]!;
    shared.mirrorAmount.value = near && mirror ? 1 : 0;
    if (near && mirror) this.drawMirror();
    this.renderer.render(this.scene, this.camera);
    this.watchSpeed(now);
  }

  /** Lets the browser reuse the memory of far squares. */
  private dropFar([east, north]: Spot): void {
    const size = this.index.cellSize;
    for (const [key, loaded] of this.cells) {
      if (typeof loaded === 'string') continue;
      const [column, row] = key.split('-').map(Number) as Spot;
      const distance = Math.hypot((column + 0.5) * size - east, (row + 0.5) * size - north);
      if (distance < DROP_REACH) continue;
      this.scene.remove(loaded.group);
      loaded.group.traverse((part) => {
        if (part instanceof Mesh && !this.treeShapes.includes(part.geometry)) part.geometry.dispose();
        if ('dispose' in part && typeof part.dispose === 'function') part.dispose();
      });
      this.cells.delete(key);
    }
  }

  private loadedCells(): LoadedCell[] {
    return [...this.cells.values()].filter((cell) => typeof cell !== 'string');
  }

  private async loadAround([east, north]: Spot, reach = LOAD_REACH): Promise<void> {
    const size = this.index.cellSize;
    const wanted: { key: string; distance: number }[] = [];
    const span = Math.ceil(reach / size);
    const [column, row] = [Math.floor(east / size), Math.floor(north / size)];
    for (let c = column - span; c <= column + span; c++) {
      for (let r = row - span; r <= row + span; r++) {
        const key = `${c}-${r}`;
        const dx = Math.max(c * size - east, 0, east - (c + 1) * size);
        const dy = Math.max(r * size - north, 0, north - (r + 1) * size);
        const distance = Math.hypot(dx, dy);
        if (distance > reach || !this.available.has(key) || this.cells.has(key)) continue;
        wanted.push({ key, distance });
      }
    }
    if (wanted.length === 0) return;
    wanted.sort((a, b) => a.distance - b.distance);
    for (const { key } of wanted) this.cells.set(key, 'loading');
    const queue = wanted.map(({ key }) => key);
    const load = Promise.all(
      Array.from({ length: LOADS_AT_ONCE }, async () => {
        for (let key = queue.shift(); key; key = queue.shift()) await this.loadCell(key);
      }),
    );
    this.loads.add(load);
    await load;
    this.loads.delete(load);
    this.dropFar([east, north]);
  }

  private async loadCell(key: string): Promise<void> {
    try {
      const cell = readCell(await fetchUnzipped(`${this.dataUrl}${key}.bin`), this.currentYear);
      // One square per frame, so walking stays smooth while the next ones arrive.
      await new Promise((resolve) => setTimeout(resolve));
      this.cells.set(key, this.addCell(key, cell));
      this.needsFrame = true;
      this.needsShadow = true;
    } catch (error) {
      console.warn('Street view:', error);
      this.cells.set(key, 'failed');
      // A dropped connection may be back later.
      setTimeout(() => this.cells.get(key) === 'failed' && this.cells.delete(key), 5000);
    }
  }

  private addCell(key: string, cell: Cell): LoadedCell {
    const [column, row] = key.split('-').map(Number) as Spot;
    const group = new Group();
    group.position.set(column * this.index.cellSize, 0, -row * this.index.cellSize);
    const middle: Spot = [
      (column + 0.5) * this.index.cellSize,
      (row + 0.5) * this.index.cellSize,
    ];
    const laid = this.laidOut(middle);
    const { house, houseShadow, street, edge, kerb, water, leaf } = this.materials;

    const houseGeometry = buildHouses(cell, this.timing);
    const houses = houseGeometry && new Mesh(houseGeometry, house);
    if (houses) {
      houses.castShadow = houses.receiveShadow = true;
      houses.customDepthMaterial = houseShadow;
      group.add(houses);
    }
    const flat = buildGround(cell);
    const land = new Mesh(markLaidOut(flat.land, laid), street);
    land.receiveShadow = true;
    group.add(land);
    const pool = flat.water && new Mesh(flat.water, water);
    if (pool) group.add(pool);
    for (const [geometry, material] of [
      [buildEdges(cell, ['kerb']), kerb],
      [buildEdges(cell, ['quay', 'rail']), edge],
    ] as const) {
      if (!geometry) continue;
      const mesh = new Mesh(markLaidOut(geometry, laid), material);
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    const plant = (canal: OldCanal | undefined) => {
      const spots = this.treesIn(cell.trees, group, canal);
      const meshes = plantTrees(spots, this.treeShapes, leaf);
      for (const mesh of meshes) mesh.receiveShadow = true;
      if (meshes.length) group.add(...meshes);
      return meshes;
    };
    const trees = plant(undefined);
    const streetTrees = this.oldCanals.canals
      .filter(({ filled }) => filled)
      .map((canal) => ({ canal, meshes: plant(canal) }))
      .filter(({ meshes }) => meshes.length > 0);
    this.scene.add(group);
    group.updateMatrixWorld(true);
    const loaded = { group, houses, water: pool, trees, streetTrees, cell, laid };
    this.showTrees(loaded);
    return loaded;
  }

  /** The trees of a square that stand in one filled-in canal, or in none of them. */
  private treesIn(spots: Int16Array, { position }: Group, canal?: OldCanal): Int16Array {
    const found: number[] = [];
    for (let i = 0; i < spots.length; i += 2) {
      const spot: Spot = [position.x + spots[i]! / 100, -position.z + spots[i + 1]! / 100];
      const home = this.oldCanals.canals.find((c) => c.filled && isInside(c, spot));
      if (home === canal) found.push(spots[i]!, spots[i + 1]!);
    }
    return new Int16Array(found);
  }

  /** Trees grow with the streets. */
  private showTrees({ trees, streetTrees, laid }: LoadedCell): void {
    const paved = pavedAt(shared.year.value, laid);
    for (const mesh of [...trees, ...streetTrees.flatMap(({ meshes }) => meshes)]) {
      mesh.visible = paved > 0.5;
      mesh.scale.setScalar(1);
      mesh.scale.y = Math.max(0.01, paved * 2 - 1);
      mesh.updateMatrixWorld(true);
      mesh.castShadow = true;
    }
    // Today's trees in the middle of a filled-in canal wait until it is gone.
    for (const { canal, meshes } of streetTrees) {
      if (canal.at(shared.now.value) > 0) for (const mesh of meshes) mesh.visible = false;
    }
  }

  private placeCamera(): void {
    const { spot, heading, pitch } = this.view;
    this.camera.position.set(spot[0], EYE_HEIGHT, -spot[1]);
    this.camera.rotation.set(pitch, -heading, 0, 'YXZ');
    this.camera.updateMatrixWorld();
  }

  /** The shadow follows the visitor, in steps, so its edges do not crawl. */
  private placeSun(): void {
    const { spot, heading } = this.view;
    const ahead = SHADOW_REACH * 0.55;
    const center: Spot = [
      Math.round((spot[0] + Math.sin(heading) * ahead) / 8) * 8,
      Math.round((spot[1] + Math.cos(heading) * ahead) / 8) * 8,
    ];
    if (center[0] !== this.shadowSpot[0] || center[1] !== this.shadowSpot[1]) {
      this.shadowSpot = center;
      this.sun.target.position.set(center[0], 0, -center[1]);
      this.sun.position.copy(this.sun.target.position).addScaledVector(SUN, 150);
      this.needsShadow = true;
    }
    this.renderer.shadowMap.needsUpdate = this.needsShadow;
    this.needsShadow = false;
  }

  private waterNear(): boolean {
    const [east, north] = this.view.spot;
    const old = this.canals.filter(({ group, water }) => group.visible && water);
    return [...this.loadedCells(), ...old].some(({ water, group }) => {
      if (water && !water.geometry.boundingSphere) water.geometry.computeBoundingSphere();
      const sphere = water?.geometry.boundingSphere;
      if (!sphere) return false;
      const dx = group.position.x + sphere.center.x - east;
      const dz = group.position.z + sphere.center.z + north;
      return Math.hypot(dx, dz) - sphere.radius < WATER_NEAR;
    });
  }

  /** Draws the street upside down, as seen in the canal. */
  private drawMirror(): void {
    const { camera, mirrorCamera } = this;
    const flip = (v: Vector3) => v.set(v.x, 2 * LEVEL.water - v.y, v.z);
    const forward = camera.getWorldDirection(new Vector3()).add(camera.position);
    mirrorCamera.position.copy(flip(camera.position.clone()));
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    mirrorCamera.up.set(up.x, -up.y, up.z);
    mirrorCamera.lookAt(flip(forward));
    mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    mirrorCamera.updateMatrixWorld();
    shared.mirrorMatrix.value
      .copy(new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1))
      .multiply(mirrorCamera.projectionMatrix)
      .multiply(mirrorCamera.matrixWorldInverse);

    const pools = [...this.loadedCells(), ...this.canals].flatMap(({ water }) => water ?? []);
    const marked = this.marker.visible;
    for (const pool of pools) pool.visible = false;
    this.marker.visible = false;
    this.renderer.setRenderTarget(this.mirror);
    this.renderer.clear();
    this.renderer.render(this.scene, mirrorCamera);
    this.renderer.setRenderTarget(null);
    for (const pool of pools) pool.visible = true;
    this.marker.visible = marked;
  }

  private watchSpeed(now: number): void {
    const spent = now - this.lastFrame;
    const first = this.lastFrame === 0;
    this.lastFrame = now;
    // A long pause means the tab was away, not that the phone is slow.
    if (first || spent > 500) return;
    this.slowness = Math.max(0, this.slowness + (spent > SLOW_FRAME_MS ? 1 : -1));
    if (this.slowness < 25 || this.quality === QUALITY.length - 1) return;
    this.slowness = 0;
    this.quality++;
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width && height) this.resize(width, height);
  }
}

function middleOf(spots: Spot[]): Spot {
  return [0, 1].map((axis) => {
    const along = spots.map((spot) => spot[axis]!);
    return (Math.min(...along) + Math.max(...along)) / 2;
  }) as Spot;
}
