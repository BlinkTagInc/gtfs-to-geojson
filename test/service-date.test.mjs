import assert from 'node:assert/strict';
import { cp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { exportGeoJSON } from '../dist/index.js';
import { gallery, tempDirectory } from './helpers/fixture.mjs';

test('selects routes running on any day of an inclusive service range', async (t) => {
  const tmp = await tempDirectory(t);
  const feed = path.join(tmp, 'feed');
  const database = { path: path.join(tmp, 'feed.sqlite') };
  const options = {
    outputDirectory: path.join(tmp, 'out'),
    groupBy: 'route',
    layers: ['network'],
    overwrite: true,
  };
  await cp(gallery, feed, { recursive: true });
  await writeFile(
    path.join(feed, 'calendar.txt'),
    [
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
      'thursdays,0,0,0,1,0,0,0,20240201,20240229',
      'sundays,0,0,0,0,0,0,1,20240225,20240303',
    ].join('\n') + '\n',
  );
  await writeFile(
    path.join(feed, 'calendar_dates.txt'),
    [
      'service_id,date,exception_type',
      'thursdays,20240229,2',
      'thursdays,20240301,1',
      'leap,20240229,1',
    ].join('\n') + '\n',
  );
  await writeFile(
    path.join(feed, 'trips.txt'),
    [
      'route_id,service_id,trip_id,shape_id',
      'A,thursdays,A1,A1',
      'A,thursdays,A2,A2',
      'B,leap,B1,B1',
      'F,sundays,flex,',
    ].join('\n') + '\n',
  );
  await exportGeoJSON({
    database,
    sources: [{ schedule: { path: feed } }],
    export: options,
  });

  for (const [serviceDate, routes] of [
    [{ end: 20240131 }, []],
    [{ end: 20240201 }, ['A']],
    [{ start: 20240223, end: 20240224 }, []],
    [{ start: 20240222, end: 20240229 }, ['A', 'B', 'F']],
    [{ start: 20240229, end: 20240229 }, ['B']],
    [20240229, ['B']],
    [{ start: 20240301, end: 20240302 }, ['A']],
    [{ start: 20240303 }, ['F']],
    [{ start: 20240304 }, []],
  ]) {
    const { files } = await exportGeoJSON({
      database,
      export: { ...options, serviceDate },
    });
    assert.deepEqual(
      files,
      routes.map((id) => 'default/route/' + id + '/network.geojson'),
      JSON.stringify(serviceDate),
    );
  }
});
