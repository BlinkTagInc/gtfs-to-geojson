import assert from 'node:assert/strict';
import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { exportGeoJSON } from '../dist/index.js';
import { features, gallery, tempDirectory } from './helpers/fixture.mjs';

const sources = [{ schedule: { path: gallery } }];
const layers = [
  'network',
  'shape-lines',
  'route-lines',
  'stop-points',
  'service-areas',
  'route-buffers',
  'stop-buffers',
  'route-coverage',
  'stop-coverage',
  'bounding-box',
  'convex-hull',
];

test('exports the gallery network, Flex zone and derived polygons', async (t) => {
  const out = path.join(await tempDirectory(t), 'out');
  const { files } = await exportGeoJSON({
    sources,
    export: { outputDirectory: out, layers },
  });
  assert.deepEqual(
    files,
    layers.map((layer) => 'default/' + layer + '.geojson').sort(),
  );
  const data = {};
  for (const layer of layers) {
    data[layer] = await features(out, 'default/' + layer + '.geojson');
  }

  const junction = [-122.435, 37.766];
  const transfer = [-122.4315, 37.767];
  const east = [-122.409, 37.769];
  const west = [-122.45, 37.76];
  const north = [-122.423, 37.78];
  const south = [-122.421, 37.754];
  const routes = Object.fromEntries(
    data['route-lines'].map((f) => [f.properties.route_id, f.geometry]),
  );
  // Whichever branch is read first, the shared segment occurs once per route.
  const segments = routes.A.coordinates.flatMap((line) =>
    line.slice(1).map((end, i) => [line[i], end]),
  );
  assert.equal(routes.A.type, 'MultiLineString');
  assert.deepEqual(
    segments.sort(),
    [
      [west, junction],
      [junction, north],
      [junction, transfer],
      [transfer, east],
    ].sort(),
  );
  assert.deepEqual(routes.B, {
    type: 'MultiLineString',
    coordinates: [[south, transfer, east]],
  });
  assert.deepEqual(
    data['shape-lines'].find((f) => f.properties.shape_id === 'A2').geometry,
    { type: 'LineString', coordinates: [west, junction, transfer, east] },
  );
  assert.deepEqual(
    data.network.filter((f) => f.geometry.type === 'Point'),
    data['stop-points'],
  );
  assert.deepEqual(
    data.network.filter((f) => f.geometry.type === 'MultiLineString'),
    data['route-lines'],
  );
  const stopIds = ['east', 'junction', 'north', 'south', 'transfer', 'west'];
  assert.deepEqual(
    data['stop-points'].map((f) => f.properties.stop_id).sort(),
    stopIds,
  );
  const shared = data['stop-points'].find(
    (f) => f.properties.stop_id === 'east',
  );
  assert.deepEqual(shared.properties.routes.map((r) => r.route_id).sort(), [
    'A',
    'B',
  ]);
  const [zone] = JSON.parse(
    await readFile(path.join(gallery, 'locations.geojson')),
  ).features;
  assert.deepEqual(
    data['service-areas'].map((f) => [
      f.id,
      f.properties.stop_name,
      f.geometry,
    ]),
    [[zone.id, 'Flex zone', zone.geometry]],
  );

  assert.deepEqual(
    data['stop-buffers'].map((f) => f.properties.stop_id).sort(),
    stopIds,
  );
  assert.deepEqual(
    data['route-buffers'].map((f) => f.properties.route_id).sort(),
    ['A', 'B'],
  );
  for (const polygon of [...data['stop-buffers'], ...data['route-buffers']]) {
    assert.equal(polygon.geometry.type, 'Polygon');
    const [ring] = polygon.geometry.coordinates;
    assert.deepEqual(ring[0], ring.at(-1));
  }
  for (const layer of [
    'route-coverage',
    'stop-coverage',
    'bounding-box',
    'convex-hull',
  ]) {
    assert.deepEqual(
      data[layer].map((f) => f.properties),
      [{ source_id: 'default' }],
    );
  }
  assert.equal(data['route-coverage'][0].geometry.type, 'Polygon');
  assert.equal(data['stop-coverage'][0].geometry.type, 'MultiPolygon');
  // Junction and transfer buffers overlap. Each of the four other stops is isolated.
  assert.equal(data['stop-coverage'][0].geometry.coordinates.length, 5);
  for (const [layer, vertices] of [
    [
      'bounding-box',
      [
        [west[0], south[1]],
        [east[0], south[1]],
        [east[0], north[1]],
        [west[0], north[1]],
      ],
    ],
    ['convex-hull', [west, north, east, south]],
  ]) {
    const {
      type,
      coordinates: [ring],
    } = data[layer][0].geometry;
    assert.equal(type, 'Polygon');
    assert.deepEqual(ring[0], ring.at(-1));
    assert.deepEqual(ring.slice(1).sort(), vertices.sort());
  }
});

test('buffers use meters and round coordinates after computing geometry', async (t) => {
  const out = path.join(await tempDirectory(t), 'out');
  const options = {
    outputDirectory: out,
    layers: ['stop-buffers'],
    bufferRadiusMeters: 100,
  };
  await exportGeoJSON({ sources, export: options });
  const full = await features(out, 'default/stop-buffers.geojson');
  const [ring] = full.find((f) => f.properties.stop_id === 'west').geometry
    .coordinates;
  const radiusMeters = (Math.max(...ring.map((p) => p[1])) - 37.76) * 111195;
  assert.ok(Math.abs(radiusMeters - 100) < 1, 'expected a 100-meter radius');
  await exportGeoJSON({
    sources,
    export: { ...options, overwrite: true, coordinateDecimals: 4 },
  });
  const rounded = await features(out, 'default/stop-buffers.geojson');
  for (const f of full) {
    f.geometry.coordinates = f.geometry.coordinates.map((r) =>
      r.map((p) => p.map((n) => Math.round(n * 1e4) / 1e4)),
    );
  }
  assert.deepEqual(rounded, full);
});

test('a day without active trips produces an empty collection for every source layer', async (t) => {
  const out = path.join(await tempDirectory(t), 'out');
  const result = await exportGeoJSON({
    sources,
    export: { outputDirectory: out, layers, serviceDate: 20260106 },
  });
  assert.equal(result.files.length, layers.length);
  for (const file of result.files) {
    assert.deepEqual(await features(out, file), [], file);
  }
});

test('a zero-area bounding box reports its group and a single route buffer dissolves to the same polygon', async (t) => {
  const tmp = await tempDirectory(t);
  const feed = path.join(tmp, 'feed');
  const out = path.join(tmp, 'out');
  await cp(gallery, feed, { recursive: true });
  await writeFile(
    path.join(feed, 'shapes.txt'),
    [
      'shape_id,shape_pt_sequence,shape_pt_lon,shape_pt_lat',
      'A1,1,-122.45,37.76',
      'A1,2,-122.43,37.76',
      'A2,1,-122.43,37.76',
      'A2,2,-122.41,37.76',
      'B1,1,-122.41,37.76',
      'B1,2,-122.42,37.77',
    ].join('\n') + '\n',
  );
  const warnings = [];
  const folder = 'default/route-direction/A/unspecified/';
  await exportGeoJSON({
    sources: [{ schedule: { path: feed } }],
    reporting: { level: 'warn', reporter: (e) => warnings.push(e.message) },
    export: {
      outputDirectory: out,
      groupBy: 'route-direction',
      layers: ['bounding-box', 'route-buffers', 'route-coverage'],
    },
  });
  assert.deepEqual(await features(out, folder + 'bounding-box.geojson'), []);
  assert.ok(
    warnings.some(
      (message) =>
        message.includes(folder.slice(0, -1)) && message.includes('zero area'),
    ),
  );
  const [buffer] = await features(out, folder + 'route-buffers.geojson');
  const [coverage] = await features(out, folder + 'route-coverage.geojson');
  assert.deepEqual(coverage.geometry, buffer.geometry);
  assert.deepEqual(coverage.properties, {
    source_id: 'default',
    route_id: 'A',
    direction_id: null,
  });
});
