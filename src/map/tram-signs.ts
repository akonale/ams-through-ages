import type { LineColor, TramSignProps } from '../data/trams';
import { NO_LINE_COLOR, stripes, TRAM_COLORS, TRAM_INK } from './tram-colors';

type SignLine = TramSignProps['lines'][number];

/** All sizes in CSS pixels. */
const ROW = 20;
const SQUARE = 14;
const PADDING = 3;
const POLE = 16;
/** Load this font before drawing, or the numbers fall back to a plain one. */
export const SIGN_FONT = '700 13px "Gabarito Variable", sans-serif';
/** Islands on the sign of line 13, in squares along each side. */
const GRID = 5;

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
  const width = Math.ceil(PADDING * 3 + SQUARE + text + 3);
  const height = lines.length * ROW + PADDING;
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
    const top = i * ROW + (ROW + PADDING - SQUARE) / 2;
    context.save();
    context.translate(PADDING + 1, top);
    drawSquare(context, line);
    context.restore();
    context.fillStyle = '#ffffff';
    context.fillText(line.line, PADDING * 2 + SQUARE + 2, top + SQUARE / 2 + 1);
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
  const parts = stripes(color);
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
    context.fillStyle = TRAM_COLORS[color.islands];
    const cell = s / GRID;
    for (let x = 1; x < GRID; x += 2) {
      for (let y = 1; y < GRID; y += 2) context.fillRect(x * cell, y * cell, cell, cell);
    }
  }
}
