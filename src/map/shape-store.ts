import { fetchUnzipped } from '../data/unzip';
import type { Overview } from '../data/overview';
import { readShapes, type Shapes } from './shapes';

const AT_ONCE = 4;
/** After a failure, wait before asking for the same square again. */
const RETRY_MS = 10_000;

/** Gets squares of real shapes, a few at a time. */
export class ShapeStore {
  private readonly loading = new Map<string, Promise<Shapes>>();
  private readonly failed = new Map<string, number>();
  private readonly squareOf = new Map<string, string>();

  constructor(
    private readonly url: string,
    { buildings, squares }: Overview,
    private readonly get: (url: string) => Promise<ArrayBuffer> = fetchUnzipped,
  ) {
    for (const { key, first, count } of squares) {
      for (const { properties } of buildings.features.slice(first, first + count)) {
        this.squareOf.set(properties.id, key);
      }
    }
  }

  /** Whether asking for this square now makes sense. */
  canLoad(key: string): boolean {
    return (
      this.loading.size < AT_ONCE &&
      !this.loading.has(key) &&
      performance.now() >= (this.failed.get(key) ?? 0)
    );
  }

  load(key: string): Promise<Shapes> {
    let request = this.loading.get(key);
    if (!request) {
      request = this.get(`${this.url}${key}.bin`)
        .then(readShapes)
        .catch((error: unknown) => {
          this.failed.set(key, performance.now() + RETRY_MS);
          throw error;
        })
        .finally(() => this.loading.delete(key));
      this.loading.set(key, request);
    }
    return request;
  }

  /** The square with the shape of one building. */
  loadFor(id: string): Promise<Shapes> {
    const key = this.squareOf.get(id);
    return key ? this.load(key) : Promise.reject(new Error(`No square has building ${id}`));
  }
}
