import { expect, it } from 'vitest';
import { createStutterCheck } from '../src/map/steady';

const run = (gaps: number[]) => {
  const check = createStutterCheck();
  return gaps.filter((gap) => check(gap)).length;
};

it('notices steady stutter, and leaves smooth playback alone', () => {
  expect(run(Array(90).fill(60))).toBe(2);
  expect(run(Array(900).fill(17))).toBe(0);
});

it('ignores a single hitch and a hidden page', () => {
  expect(run([...Array(44).fill(17), 300])).toBe(0);
  expect(run(Array(90).fill(5000))).toBe(0);
});
