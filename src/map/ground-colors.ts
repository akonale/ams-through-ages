import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

/** Paper and thin washes of paint, like the hand-coloured city maps of the 1600s. */
export const GROUND_COLORS = {
  land: '#efe3c6',
  water: '#a9cdc4',
  green: '#cdd3a2',
  street: '#faf3e1',
  kerb: '#c2ae88',
  rail: '#a8946d',
  text: '#3b2c30',
} as const;

/**
 * Shop icons, one-way arrows and road shields would compete with the buildings.
 * The 'park' layers are protected areas, which here means the whole old city.
 * Real parks and lawns come from 'landcover'.
 */
const HIDDEN = /^(natural_earth|park|poi_|road_one_way|highway-shield|road_shield)/;

/** Repaints the OpenStreetMap ground. Widths, filters and opacity stay as they are. */
export function recolorGround(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.filter((layer) => !HIDDEN.test(layer.id)).map(recolor),
  };
}

function recolor(layer: LayerSpecification): LayerSpecification {
  const { land, water, green, street, kerb, rail, text } = GROUND_COLORS;
  const source = 'source-layer' in layer ? (layer['source-layer'] ?? '') : '';

  switch (layer.type) {
    case 'background':
      return { ...layer, paint: { ...layer.paint, 'background-color': land } };
    case 'fill': {
      // Patterns bring their own colours, so they give way to a flat fill.
      const { 'fill-pattern': _, 'fill-outline-color': __, ...paint } = layer.paint ?? {};
      const color =
        source === 'water'
          ? water
          : source === 'transportation'
            ? street
            : source === 'landcover'
              ? green
              : land;
      return { ...layer, paint: { ...paint, 'fill-color': color } };
    }
    case 'line': {
      const color =
        source === 'waterway'
          ? water
          : source !== 'transportation' || layer.id.includes('casing')
            ? kerb
            : layer.id.includes('rail')
              ? rail
              : street;
      return { ...layer, paint: { ...layer.paint, 'line-color': color } };
    }
    case 'symbol':
      return {
        ...layer,
        paint: {
          ...layer.paint,
          'text-color': text,
          'text-halo-color': street,
          'text-halo-width': 1.5,
        },
      };
    default:
      return layer;
  }
}
