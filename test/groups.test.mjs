import assert from 'node:assert/strict';
import { appendFile, cp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { exportGeoJSON } from '../dist/index.js';
import { features, gallery, tempDirectory } from './helpers/fixture.mjs';

test('fallback paths handle reversed segments, repeated stops and Flex gaps in trip order', async (t) => {
  const tmp = await tempDirectory(t);
  const feed = path.join(tmp, 'feed');
  await cp(gallery, feed, { recursive: true });
  await writeFile(
    path.join(feed, 'trips.txt'),
    ['route_id,service_id,trip_id', 'A,day,first', 'A,day,second'].join('\n') +
      '\n',
  );
  await writeFile(
    path.join(feed, 'stop_times.txt'),
    [
      'trip_id,stop_sequence,stop_id,arrival_time,departure_time,location_id,start_pickup_drop_off_window,end_pickup_drop_off_window',
      'first,4,north,08:20:00,08:20:00,,,',
      'first,2,junction,08:10:00,08:10:00,,,',
      'first,1,west,08:00:00,08:00:00,,,',
      'first,3,junction,08:12:00,08:12:00,,,',
      'second,1,north,09:00:00,09:00:00,,,',
      'second,2,junction,09:10:00,09:10:00,,,',
      'second,3,transfer,09:15:00,09:15:00,,,',
      'second,4,,,,zone,09:20:00,09:25:00',
      'second,5,south,09:30:00,09:30:00,,,',
      'second,6,east,09:40:00,09:40:00,,,',
    ].join('\n') + '\n',
  );
  const out = path.join(tmp, 'out');
  await exportGeoJSON({
    sources: [{ schedule: { path: feed } }],
    export: {
      outputDirectory: out,
      groupBy: 'route-direction',
      layers: ['route-lines', 'shape-lines', 'service-areas'],
    },
  });
  const folder = 'default/route-direction/A/unspecified/';
  const lines = await features(out, folder + 'route-lines.geojson');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].properties.direction_id, null);
  const junction = [-122.435, 37.766];
  assert.deepEqual(lines[0].geometry.coordinates, [
    [[-122.45, 37.76], junction, [-122.423, 37.78]],
    [junction, [-122.4315, 37.767]],
    [
      [-122.421, 37.754],
      [-122.409, 37.769],
    ],
  ]);
  assert.deepEqual(await features(out, folder + 'shape-lines.geojson'), []);
  assert.deepEqual(
    (await features(out, folder + 'service-areas.geojson')).map((f) => f.id),
    ['zone'],
  );
});

test('unfiltered shape groups include unused shapes and served points exclude unused stops', async (t) => {
  const tmp = await tempDirectory(t);
  const feed = path.join(tmp, 'feed');
  const out = path.join(tmp, 'out');
  await cp(gallery, feed, { recursive: true });
  await appendFile(
    path.join(feed, 'shapes.txt'),
    'unused,1,-122,37\nunused,2,-122.1,37.1\n',
  );
  await appendFile(path.join(feed, 'stops.txt'), 'unused,Unused,37,-122\n');
  const sources = [{ schedule: { path: feed } }];
  const options = {
    outputDirectory: out,
    overwrite: true,
    layers: ['shape-lines', 'stop-points'],
  };
  await exportGeoJSON({ sources, export: options });
  assert.deepEqual(
    (await features(out, 'default/stop-points.geojson'))
      .map((f) => f.properties.stop_id)
      .sort(),
    ['east', 'junction', 'north', 'south', 'transfer', 'west'],
  );
  await exportGeoJSON({ sources, export: { ...options, groupBy: 'shape' } });
  assert.deepEqual(
    (await features(out, 'default/shape/unused/shape-lines.geojson')).map(
      (f) => f.properties.shape_id,
    ),
    ['unused'],
  );
  assert.deepEqual(
    await features(out, 'default/shape/unused/stop-points.geojson'),
    [],
  );
  const filtered = await exportGeoJSON({
    sources,
    export: { ...options, groupBy: 'shape', serviceDate: 20260105 },
  });
  assert.deepEqual(
    filtered.files.filter((f) => f.endsWith('/shape-lines.geojson')),
    ['A1', 'A2', 'B1'].map(
      (id) => 'default/shape/' + id + '/shape-lines.geojson',
    ),
  );
});
