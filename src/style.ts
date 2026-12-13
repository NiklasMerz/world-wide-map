import type { StyleSpecification } from 'maplibre-gl';

/** Atlas palette: hypsometric tints (green lowlands → brown peaks), blue sea, sepia ink. */
const ATLAS = {
  sea: '#8fbdd3',
  seaDeep: '#76a9c2',
  shelf: '#b5d6e4',
  // lowland greens, one per country tint, close enough to read as the same elevation
  land: ['#a9cc8c', '#a3c886', '#adcf91', '#9fc482', '#a6ca89', '#b0d194'],
  ink: '#4a3b2a',
  inkSoft: '#7a6650', // lines only; too light for text
  inkText: '#5c4a36', // secondary text, ≥ 7:1 against the label halo
  // elevation bands, lowest first: yellow-green, yellow, tan, ochre, brown, dark brown
  hills: ['#cfdb8c', '#efdd85', '#e9b86c', '#d29052', '#ab673c', '#7c4b2d'],
  hillsOpacity: 0.9,
  contour: '#6e4e32',
  contourOpacity: 0.6,
  route: '#8c5a3c',
  coast: '#4a3b2a',
  border: '#4a3b2a',
  borderOpacity: 0.75,
  halo: '#f3ead2',
  spec: '#f7f0dc',
  group: '#7d4b6e',
};

/** Swiss topo: pale land, grey relief shading, clean blue water, purple borders, red routes. */
const TOPO: typeof ATLAS = {
  sea: '#b4d7ee',
  seaDeep: '#9cc8e6',
  shelf: '#cfe5f4',
  land: ['#eef0e4', '#ebeee0', '#f0f1e6', '#e9ecdd', '#edefe2', '#f1f2e8'],
  ink: '#262a2e',
  inkSoft: '#6b7178',
  inkText: '#3c4248',
  // relief: the same grey-brown, stacked darker as activity rises
  hills: ['#d9dcc8', '#c9cdb6', '#b8bba3', '#a5a78f', '#8f907a', '#777863'],
  hillsOpacity: 0.85,
  contour: '#a07850',
  contourOpacity: 0.55,
  route: '#c8392b',
  coast: '#3d7fb5',
  border: '#9a3d8f',
  borderOpacity: 0.8,
  halo: '#ffffff',
  spec: '#ffffff',
  group: '#9a3d8f',
};

/**
 * Pale (after GSI's 淡色地図): the base map steps back so the places carry the colour. Land is
 * near-white, relief a faint grey, lines thin and light; specs, groups and routes stay strong.
 */
const PALE: typeof ATLAS = {
  sea: '#dbe8ef',
  seaDeep: '#cfe0ea',
  shelf: '#e6eff4',
  land: ['#f7f6f2', '#f5f4f0', '#f8f7f3', '#f4f3ee', '#f6f5f1', '#f9f8f4'],
  ink: '#2b2b2b',
  inkSoft: '#8a8a8a',
  inkText: '#4a4a4a',
  hills: ['#efede6', '#e8e6de', '#e0ddd4', '#d7d4c9', '#ccc8bc', '#bfbbad'],
  hillsOpacity: 0.9,
  contour: '#c2a98c',
  contourOpacity: 0.45,
  route: '#d0632a',
  coast: '#9fbccc',
  border: '#9a9a9a',
  borderOpacity: 0.7,
  halo: '#ffffff',
  spec: '#ffffff',
  group: '#b0306f',
};

const SCHEMES = { atlas: ATLAS, topo: TOPO, pale: PALE };
export type Scheme = keyof typeof SCHEMES;
const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('scheme');
/** The colour scheme in use: ?scheme=atlas|topo|pale, pale by default. */
export const SCHEME: Scheme = asked && asked in SCHEMES ? (asked as Scheme) : 'pale';
export const C = SCHEMES[SCHEME];

const FONT = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Medium'];
const FONT_ITALIC = ['Noto Sans Italic'];

export function mapStyle(base: string): StyleSpecification {
  const src = (f: string) => ({ type: 'geojson' as const, data: `${base}map/${f}.geojson` });
  return {
    version: 8,
    glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
    sources: {
      continents: src('continents'),
      countries: src('countries'),
      contours: src('contours'),
      routes: src('routes'),
      places: { ...src('places'), promoteId: 'id' } as any,
      labels: src('labels'),
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': C.sea } },
      // soft shelf around the coast
      { id: 'shelf', type: 'line', source: 'continents', paint: { 'line-color': C.shelf, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 6, 8, 30], 'line-blur': 6 } },
      {
        id: 'country-fill',
        type: 'fill',
        source: 'countries',
        paint: { 'fill-color': ['match', ['get', 'tint'], 0, C.land[0], 1, C.land[1], 2, C.land[2], 3, C.land[3], 4, C.land[4], C.land[5]] },
      },
      {
        id: 'hills',
        type: 'fill',
        source: 'contours',
        paint: {
          'fill-color': ['match', ['get', 'level'], 0, C.hills[0], 1, C.hills[1], 2, C.hills[2], 3, C.hills[3], 4, C.hills[4], C.hills[5]],
          'fill-opacity': C.hillsOpacity,
        },
      },
      { id: 'contour-lines', type: 'line', source: 'contours', minzoom: 3, paint: { 'line-color': C.contour, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.4, 8, 1], 'line-opacity': C.contourOpacity } },
      { id: 'country-highlight', type: 'line', source: 'countries', filter: ['==', ['get', 'id'], -1], paint: { 'line-color': C.route, 'line-width': 3 } },
      { id: 'borders', type: 'line', source: 'countries', paint: { 'line-color': C.border, 'line-opacity': C.borderOpacity, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 8, 2.2], 'line-dasharray': [3, 1.5] } },
      { id: 'coast', type: 'line', source: 'continents', paint: { 'line-color': C.coast, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 8, 2] } },
      {
        id: 'routes',
        type: 'line',
        source: 'routes',
        minzoom: 3.5,
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': C.route,
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, ['min', 4, ['*', 0.25, ['sqrt', ['get', 'weight']]]], 8, ['min', 8, ['*', 0.6, ['sqrt', ['get', 'weight']]]]],
          'line-opacity': ['match', ['get', 'kind'], 'ferry', 0.45, 0.75],
          'line-dasharray': ['match', ['get', 'kind'], 'ferry', ['literal', [2, 3]], ['literal', [1, 0]]],
        },
      },
      // villages (web-features)
      {
        id: 'features',
        type: 'circle',
        source: 'places',
        minzoom: 6.5,
        filter: ['==', ['get', 'kind'], 'feature'],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 6.5, 4.5, 8, 6, 10, 9],
          // shape as well as colour: widely = solid, newly = solid with dark ring, limited = hollow
          // darker green than the lowlands, and a thick outline so dots stand out on every elevation band
          'circle-color': ['match', ['get', 'baseline'], 'high', '#2c6a3c', 'low', '#3f78a3', C.halo],
          'circle-stroke-color': ['match', ['get', 'baseline'], 'high', '#fffaf0', 'low', '#14283a', '#8a5a26'],
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6.5, ['match', ['get', 'baseline'], 'none', 1.8, 1.3], 10, ['match', ['get', 'baseline'], 'none', 2.6, 2]],
        },
      },
      // cities (specs), guild halls (groups)
      {
        id: 'cities',
        type: 'circle',
        source: 'places',
        filter: ['!=', ['get', 'kind'], 'feature'],
        minzoom: 3,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, ['match', ['get', 'kind'], 'capital', 3.5, 1.2], 8, ['+', 2.5, ['get', 'size']]],
          'circle-color': ['match', ['get', 'kind'], 'group', C.group, 'capital', C.ink, C.spec],
          'circle-stroke-color': C.ink,
          'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, 1],
        },
      },
      {
        id: 'feature-labels',
        type: 'symbol',
        source: 'places',
        minzoom: 7.5,
        filter: ['==', ['get', 'kind'], 'feature'],
        layout: { 'text-field': ['get', 'label'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 7.5, 10, 10, 12], 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true },
        paint: { 'text-color': C.inkText, 'text-halo-color': C.halo, 'text-halo-width': 1.6 },
      },
      {
        id: 'city-labels',
        type: 'symbol',
        source: 'places',
        filter: ['!=', ['get', 'kind'], 'feature'],
        minzoom: 4.5,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['match', ['get', 'kind'], 'group', ['literal', FONT_ITALIC], 'capital', ['literal', FONT_BOLD], ['literal', FONT]],
          'text-size': ['interpolate', ['linear'], ['zoom'], 5, ['match', ['get', 'kind'], 'capital', 12, 10], 9, ['match', ['get', 'kind'], 'capital', 15, 13]],
          'text-offset': [0, 0.9],
          'text-anchor': 'top',
          'symbol-sort-key': ['get', 'rank'],
          'text-max-width': 9,
        },
        paint: { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': 1.5 },
      },
      // Country names: spaced capitals, like an atlas. A continent with a single country (and every
      // island) has one name only, shown from the start.
      {
        id: 'country-labels',
        type: 'symbol',
        source: 'labels',
        filter: ['all', ['==', ['get', 'kind'], 'country'], ['!', ['get', 'alone']]],
        minzoom: 4.4,
        maxzoom: 7,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT_BOLD,
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.12,
          'text-size': ['interpolate', ['linear'], ['zoom'], 4.4, ['interpolate', ['linear'], ['get', 'size'], 4, 9, 30, 11], 7, ['interpolate', ['linear'], ['get', 'size'], 4, 12, 30, 15]],
          'text-max-width': 8,
          'symbol-sort-key': ['-', ['get', 'size']],
          'text-padding': 4,
        },
        paint: { 'text-color': C.inkText, 'text-halo-color': C.halo, 'text-halo-width': 1.6 },
      },
      {
        id: 'island-labels',
        type: 'symbol',
        source: 'labels',
        filter: ['all', ['!=', ['get', 'kind'], 'country'], ['==', ['get', 'countries'], 1]],
        maxzoom: 7,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT_ITALIC,
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, ['interpolate', ['linear'], ['get', 'size'], 2, 9, 40, 12], 6, ['interpolate', ['linear'], ['get', 'size'], 2, 12, 40, 16]],
          'text-max-width': 9,
          'symbol-sort-key': ['-', ['get', 'size']],
        },
        paint: { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': 1.8 },
      },
      // after the islands: MapLibre places the upper layer's labels first, so a continent's name
      // wins over an islet's
      {
        id: 'continent-labels',
        type: 'symbol',
        source: 'labels',
        filter: ['all', ['==', ['get', 'kind'], 'continent'], ['>', ['get', 'countries'], 1]],
        maxzoom: 4.9,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT_ITALIC,
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, ['interpolate', ['linear'], ['get', 'size'], 20, 10, 150, 13], 4.5, ['interpolate', ['linear'], ['get', 'size'], 20, 16, 150, 22]],
          'text-letter-spacing': 0.06,
          'text-max-width': 8,
          // when the middle is taken, a little above or below rather than no name at all
          'text-variable-anchor': ['center', 'top', 'bottom'],
          'text-radial-offset': 0.8,
          'symbol-sort-key': ['-', ['get', 'size']],
        },
        paint: { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': 2 },
      },
      // The selected place always shows, whatever the label collisions or zoom say
      {
        id: 'selected-dot',
        type: 'circle',
        source: 'places',
        filter: ['==', ['get', 'id'], ''],
        paint: { 'circle-radius': 7, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': C.route, 'circle-stroke-width': 3 },
      },
      {
        id: 'selected-label',
        type: 'symbol',
        source: 'places',
        filter: ['==', ['get', 'id'], ''],
        layout: {
          'text-field': ['get', 'label'],
          'text-font': FONT_BOLD,
          'text-size': 14,
          'text-offset': [0, 1],
          'text-anchor': 'top',
          'text-max-width': 12,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': 2 },
      },
    ],
  };
}
