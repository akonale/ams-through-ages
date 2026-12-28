import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

/** One calm family of canal greens, so the warm building colours stand out. */
export const GROUND_COLORS = {
  land: '#b9ded6',
  water: '#6fb7ba',
  green: '#9fd3b4',
  street: '#dcf1eb',
  kerb: '#a3cfc7',
  rail: '#8dbdb7',
  text: '#1c4a52',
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
