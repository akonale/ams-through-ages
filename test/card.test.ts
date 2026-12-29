import { describe, expect, it } from 'vitest';
import { watchZoom } from '../src/ui/card';

describe('watching a building rise', () => {
  it('comes close to a house and keeps more distance from a church', () => {
    expect(watchZoom(12)).toBe(watchZoom(30));
    expect(watchZoom(85)).toBeLessThan(watchZoom(12));
    expect(watchZoom(1000)).toBe(16);
  });
});
