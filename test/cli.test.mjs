import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { features, gallery, tempDirectory } from './helpers/fixture.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(
  new URL('../dist/bin/gtfs-to-geojson.js', import.meta.url),
);

function run(cwd, ...args) {
  return exec(process.execPath, [cli, ...args], { cwd });
}

test('help and version go to stdout even when the default config is invalid', async (t) => {
  const cwd = await tempDirectory(t);
  await writeFile(path.join(cwd, 'config.json'), 'invalid');
  const help = await run(cwd, '--help');
  assert.match(help.stdout, /Usage: gtfs-to-geojson/);
  assert.match(help.stdout, /--service-date/);
  assert.equal(help.stderr, '');
  assert.deepEqual(await run(cwd, '-v'), {
    stdout: pkg.version + '\n',
    stderr: '',
  });
});

test('direct input and explicit flags override config.json and retain other settings', async (t) => {
  const cwd = await tempDirectory(t);
  await writeFile(
    path.join(cwd, 'config.json'),
    JSON.stringify({
      sources: [{ sourceId: 'missing', schedule: { path: 'absent.zip' } }],
      export: {
        sourceId: 'missing',
        groupBy: 'route',
        serviceDate: 20260106,
        outputDirectory: 'unused',
        layers: ['shape-lines'],
        coordinateDecimals: 2,
      },
    }),
  );
  const result = await run(
    cwd,
    'export',
    '--input',
    gallery,
    '--source-id',
    'gallery',
    '--group-by',
    'source',
    '--service-date',
    '20260105',
    '--layer',
    'stop-points',
    '--layer',
    'service-areas',
    '--archive',
    '--output',
    'maps',
    '--database',
    'gallery.sqlite',
    '-l',
    'info',
  );
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /wrote 2 GeoJSON files/);
  const out = path.join(cwd, 'maps');
  const files = [
    'gallery/service-areas.geojson',
    'gallery/stop-points.geojson',
  ];
  assert.deepEqual(
    JSON.parse(await readFile(path.join(out, 'geojson-manifest.json'))),
    { generator: 'gtfs-to-geojson', files, archive: true },
  );
  assert.ok((await readdir(out)).includes('geojson.zip'));
  assert.deepEqual(
    (await features(out, files[1])).find(
      (f) => f.properties.stop_id === 'transfer',
    ).geometry.coordinates,
    [-122.43, 37.77],
  );
  // Explicit config and database flags also support re-export without a feed.
  await writeFile(path.join(cwd, 'db.json'), '{}');
  await run(
    cwd,
    '-c',
    'db.json',
    '--database',
    'gallery.sqlite',
    '--source-id',
    'gallery',
    '--output',
    'maps',
    '--overwrite',
    '--layer',
    'route-lines',
    '-l',
    'silent',
  );
  assert.deepEqual(
    (await features(out, 'gallery/route-lines.geojson'))
      .map((f) => f.properties.route_id)
      .sort(),
    ['A', 'B'],
  );
  assert.deepEqual((await readdir(out)).sort(), [
    'gallery',
    'geojson-manifest.json',
  ]);
});

test('invalid arguments and config files exit with diagnostics on stderr', async (t) => {
  const cwd = await tempDirectory(t);
  await writeFile(path.join(cwd, 'bad.json'), '{');
  await writeFile(path.join(cwd, 'array.json'), '[]');
  for (const [args, expected] of [
    [['--config', 'bad.json'], /Invalid JSON in bad.json/],
    [['--config', 'array.json'], /Expected a JSON configuration object/],
    [['-c', 'missing.json'], /missing\.json/],
    [['feed.zip'], /Unexpected positional argument/],
    [['export', 'extra'], /Unexpected positional argument/],
    [
      ['--input', gallery, '--url', 'https://example.org/feed.zip'],
      /Choose --input or --url/,
    ],
    [
      ['--input', gallery, '--service-date', 'yesterday'],
      /real numeric service date/,
    ],
    [[], /at least one Schedule source/],
  ]) {
    await assert.rejects(run(cwd, ...args), {
      code: 1,
      stdout: '',
      stderr: expected,
    });
  }
});
