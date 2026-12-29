import { describe, expect, it } from 'vitest';
import { fit, freeFrame } from '../src/map/opening-view';

describe('opening view', () => {
  const frame = { left: 0, top: 100, right: 400, bottom: 500 };

  it('leaves a shape that already fits alone', () => {
    const { right, down, zoom } = fit(frame, frame);
    expect([right, down, zoom]).toEqual([0, 0, 0]);
  });

  it('zooms out for the side that sticks out most', () => {
    expect(fit({ left: 0, top: 100, right: 400, bottom: 900 }, frame).zoom).toBe(-1);
    expect(fit({ left: 0, top: 100, right: 1600, bottom: 900 }, frame).zoom).toBe(-2);
  });

  it('moves towards a shape that is off to the side', () => {
    const { right, down } = fit({ left: 50, top: 80, right: 450, bottom: 480 }, frame);
    expect([right, down]).toEqual([50, -20]);
  });

  it('goes on behind a panel that leaves too little room', () => {
    const panel = { left: 12, top: 200, right: 378, bottom: 440 };
    expect(freeFrame(390, 664, 220, panel)).toEqual(freeFrame(390, 664, 220, null));
  });

  it('stays above a wide panel and next to a narrow one', () => {
    const whole = freeFrame(390, 844, 220, null);
    const above = freeFrame(390, 844, 220, { left: 12, top: 340, right: 378, bottom: 620 });
    expect(above.bottom).toBeLessThan(340);
    expect(above.left).toBe(whole.left);
    const beside = freeFrame(1280, 800, 130, { left: 16, top: 380, right: 416, bottom: 670 });
    expect(beside.left).toBeGreaterThan(416);
    expect(beside.bottom).toBe(freeFrame(1280, 800, 130, null).bottom);
  });
});
