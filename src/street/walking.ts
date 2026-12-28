import type { Clock } from '../time/clock';
import { find } from '../ui/dom';
import type { StreetBuilding } from './cell';
import type { StreetScene, View } from './scene';
import type { Spot, WalkMap } from './walk-map';

export interface WalkingOptions {
  reducedMotion: boolean;
  onMove(spot: Spot): void;
  onBuilding(building: StreetBuilding | null): void;
}

/** Metres per second. Tapping far away goes faster, so no walk takes long. */
const STROLL = 3.2;
/** Getting out of the way of a new canal has to be quick. */
const STEP_ASIDE = 9;
const LONGEST_WALK_SECONDS = 3.5;
const TURN_PER_SECOND = 1.4;
const TAP_PIXELS = 8;
const TAP_MS = 450;
const HIGHEST_LOOK = 1.25;
const LOWEST_LOOK = -0.9;
const MAX_STEP_SECONDS = 0.1;
/** While time plays, the eyes wander this far to each side, once in this many seconds. */
const WANDER = 0.32;
const WANDER_SECONDS = 40;

const KEYS: Record<string, 'on' | 'back' | 'left' | 'right'> = {
  ArrowUp: 'on',
  KeyW: 'on',
  ArrowDown: 'back',
  KeyS: 'back',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

/** Drag to look around, tap to walk, or use the arrow keys. */
export function connectWalking(
  scene: StreetScene,
  walk: WalkMap,
  clock: Clock,
  { reducedMotion, onMove, onBuilding }: WalkingOptions,
) {
  const { canvas } = scene;
  const hint = find('street-hint');
  let view: View = { spot: [0, 0], heading: 0, pitch: 0 };
  let active = false;
  let last = 0;
  let goal: { spot: Spot; speed: number } | null = null;
  let markerLeft = 0;
  let spin = 0;
  let wandering = 0;
  let steered = false;
  const held = new Set<string>();
  const pointers = new Map<number, { x: number; y: number }>();
  let press: { x: number; y: number; at: number; moved: boolean } | null = null;

  const controls = find('controls');
  const fit = () => {
    const { clientWidth, clientHeight } = canvas;
    if (clientWidth && clientHeight) scene.resize(clientWidth, clientHeight, controls.offsetHeight);
  };
  const observer = new ResizeObserver(fit);
  observer.observe(canvas);
  observer.observe(controls);

  const step = (now: number) => {
    if (!active) return;
    const seconds = last === 0 ? 0 : Math.min(MAX_STEP_SECONDS, (now - last) / 1000);
    last = now;
    const before = view;
    turnByKeys(seconds);
    glide(seconds);
    wander(seconds);
    const spot = nextSpot(seconds);
    if (spot !== view.spot) view = { ...view, spot };
    if (view !== before) {
      scene.look(view);
      if (view.spot !== before.spot) onMove(view.spot);
    }
    if (markerLeft > 0) {
      markerLeft = Math.max(0, markerLeft - seconds);
      scene.mark(markerLeft > 0 && goal ? goal.spot : null, Math.min(1, markerLeft * 2));
    }
    scene.render(now, !reducedMotion);
    requestAnimationFrame(step);
  };

  function turn(heading: number, pitch: number): void {
    view = {
      ...view,
      heading: view.heading + heading,
      pitch: Math.min(HIGHEST_LOOK, Math.max(LOWEST_LOOK, view.pitch + pitch)),
    };
  }

  function turnByKeys(seconds: number): void {
    const way = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
    if (way) turn(way * TURN_PER_SECOND * seconds, 0);
  }

  /** After a flick the view turns on for a moment and comes to rest. */
  function glide(seconds: number): void {
    if (pointers.size > 0 || Math.abs(spin) < 0.02 || reducedMotion) return;
    turn(spin * seconds, 0);
    spin *= Math.exp(-5 * seconds);
  }

  function wander(seconds: number): void {
    if (!clock.current.playing || steered || reducedMotion) return;
    const speed = ((2 * Math.PI) / WANDER_SECONDS) * WANDER;
    const ease = Math.min(1, wandering / 2);
    turn(Math.cos((wandering / WANDER_SECONDS) * 2 * Math.PI) * speed * ease * seconds, 0);
    wandering += seconds;
  }

  function nextSpot(seconds: number): Spot {
    const { spot, heading } = view;
    // A canal just opened here, so step back onto the quay.
    if (!walk.canStand(spot)) {
      goal = null;
      const quay = walk.nearest(spot);
      if (!quay) return spot;
      const [east, north] = [quay[0] - spot[0], quay[1] - spot[1]];
      const left = Math.hypot(east, north);
      const share = reducedMotion ? 1 : Math.min(1, (STEP_ASIDE * seconds) / left);
      return share === 1 ? quay : [spot[0] + east * share, spot[1] + north * share];
    }
    const way = (held.has('on') ? 1 : 0) - (held.has('back') ? 1 : 0);
    if (way) {
      goal = null;
      const length = way * STROLL * 1.6 * seconds;
      return walk.move(spot, Math.sin(heading) * length, Math.cos(heading) * length);
    }
    if (!goal) return spot;
    const east = goal.spot[0] - spot[0];
    const north = goal.spot[1] - spot[1];
    const left = Math.hypot(east, north);
    // Slow down for the last metres.
    const length = goal.speed * Math.min(1, 0.25 + left / 4) * seconds;
    if (left < 0.15 || (length > 0 && left <= length)) {
      goal = null;
      return spot;
    }
    const next = walk.move(spot, (east / left) * length, (north / left) * length);
    const progress = left - Math.hypot(goal.spot[0] - next[0], goal.spot[1] - next[1]);
    // Against a wall or at the water: this is as far as it goes.
    if (length > 0 && progress < length * 0.15) goal = null;
    return next;
  }

  function touch(): void {
    steered = true;
    hint.hidden = true;
  }

  function toScreen(event: PointerEvent): [number, number] {
    const box = canvas.getBoundingClientRect();
    return [
      ((event.clientX - box.left) / box.width) * 2 - 1,
      1 - ((event.clientY - box.top) / box.height) * 2,
    ];
  }

  function tap(event: PointerEvent): void {
    const hit = scene.pick(...toScreen(event));
    if (!hit) return onBuilding(null);
    if ('building' in hit) return onBuilding(hit.building);
    onBuilding(null);
    const spot = walk.nearest(hit.spot, 6) ?? hit.spot;
    const distance = Math.hypot(spot[0] - view.spot[0], spot[1] - view.spot[1]);
    goal = { spot, speed: Math.max(STROLL, distance / LONGEST_WALK_SECONDS) };
    markerLeft = 1.2;
  }

  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    spin = 0;
    // A second finger makes it a pinch, not a tap.
    press =
      pointers.size === 1
        ? { x: event.clientX, y: event.clientY, at: event.timeStamp, moved: false }
        : null;
  });
  canvas.addEventListener('pointermove', (event) => {
    const from = pointers.get(event.pointerId);
    if (!from) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_PIXELS) {
      press.moved = true;
    }
    if (press && !press.moved) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size > 1) return;
    touch();
    // The street sticks to the finger: a drag across the screen is one field of view.
    const perPixel = 1.25 / canvas.clientHeight;
    turn(-dx * perPixel, dy * perPixel);
    spin = Math.max(-3, Math.min(3, -dx * perPixel * 45));
  });
  const release = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (event.type === 'pointerup' && press && !press.moved && event.timeStamp - press.at < TAP_MS) {
      touch();
      tap(event);
    }
    press = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  document.addEventListener('keydown', (event) => {
    const way = KEYS[event.code];
    if (!active || !way || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element).closest('input, dialog')) return;
    event.preventDefault();
    held.add(way);
    touch();
  });
  document.addEventListener('keyup', (event) => {
    const way = KEYS[event.code];
    if (way) held.delete(way);
  });
  addEventListener('blur', () => held.clear());
  clock.subscribe(({ playing }, previous) => {
    if (!playing || previous.playing) return;
    steered = false;
    wandering = 0;
  });

  return {
    start(from: View): void {
      view = from;
      goal = null;
      spin = 0;
      last = 0;
      active = true;
      steered = false;
      fit();
      scene.look(view);
      onMove(view.spot);
      scene.render(performance.now(), !reducedMotion);
      requestAnimationFrame(step);
    },
    spot: () => view.spot,
    stop(): View {
      active = false;
      held.clear();
      pointers.clear();
      return view;
    },
  };
}
