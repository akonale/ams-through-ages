import type { LineColor, TramSignProps } from '../data/trams';
import { NO_LINE_COLOR, stripes, TRAM_COLORS, TRAM_INK } from './tram-colors';

type SignLine = TramSignProps['lines'][number];

/** All sizes in CSS pixels. */
const ROW = 20;
const SQUARE = 14;
const PADDING = 3;
const POLE = 16;
/** More lines than this stand in two columns. */
const MOST_ROWS = 4;
/** Load this font before drawing, or the numbers fall back to a plain one. */
export const SIGN_FONT = '700 14px "Alegreya Sans", sans-serif';
/** Line 13 has squares inside each other. Each ring is this share of the whole. */
const RING = 1 / 7;

/** Two signs with the same lines look the same and share one picture. */
export function signKey(lines: SignLine[]): string {
  return `tram-sign:${JSON.stringify(lines)}`;
}

/** Draws a stop sign: a row for each line, with its colour square and number, on a pole. */
export function drawSign(lines: SignLine[], scale: number): ImageData {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.font = SIGN_FONT;
  const text = Math.max(...lines.map(({ line }) => context.measureText(line).width));
  const columns = lines.length > MOST_ROWS ? 2 : 1;
  const rows = Math.ceil(lines.length / columns);
  const column = Math.ceil(PADDING * 3 + SQUARE + text + 3);
  const width = column * columns;
  const height = rows * ROW + PADDING;
  canvas.width = width * scale;
  canvas.height = (height + POLE) * scale;
  context.scale(scale, scale);

  context.fillStyle = TRAM_INK;
  context.fillRect(width / 2 - 1, height - 1, 2, POLE + 1);
  context.beginPath();
  context.roundRect(0, 0, width, height, 5);
  context.fill();

  context.font = SIGN_FONT;
  context.textBaseline = 'middle';
  lines.forEach((line, i) => {
    const left = Math.floor(i / rows) * column;
    const top = (i % rows) * ROW + (ROW + PADDING - SQUARE) / 2;
    context.save();
    context.translate(left + PADDING + 1, top);
    drawSquare(context, line);
    context.restore();
    context.fillStyle = '#ffffff';
    context.fillText(line.line, left + PADDING * 2 + SQUARE + 2, top + SQUARE / 2 + 1);
  });
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** The line colour as it is on the tram, split the same way. */
function drawSquare(context: CanvasRenderingContext2D, color: LineColor): void {
  const s = SQUARE;
  if (!color.sign) {
    context.fillStyle = NO_LINE_COLOR;
    context.beginPath();
    context.arc(s / 2, s / 2, s / 4, 0, 2 * Math.PI);
    context.fill();
    return;
  }
  context.beginPath();
  context.rect(0, 0, s, s);
  context.clip();
  const parts = stripes({ sign: color.square ?? color.sign });
  if (color.split === 'diagonal') {
    context.fillStyle = parts[0]!.color;
    context.fillRect(0, 0, s, s);
    context.fillStyle = parts[1]!.color;
    context.beginPath();
    context.moveTo(s, 0);
    context.lineTo(s, s);
    context.lineTo(0, s);
    context.fill();
  } else {
    for (const part of parts) {
      const start = (part.offset + 0.5 - part.width / 2) * s;
      context.fillStyle = part.color;
      if (color.split === 'horizontal') context.fillRect(0, start, s, part.width * s);
      else context.fillRect(start, 0, part.width * s, s);
    }
  }
  if (color.islands) {
    [TRAM_COLORS[color.islands], parts[0]!.color, TRAM_COLORS[color.islands]].forEach((fill, i) => {
      const inset = (i + 1) * RING * s;
      context.fillStyle = fill;
      context.fillRect(inset, inset, s - 2 * inset, s - 2 * inset);
    });
  }
}
