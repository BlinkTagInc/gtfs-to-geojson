import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { exportGeoJSON } from '../dist/index.js';
import { writeDataset } from '../src/io/output.ts';
import { features, gallery, tempDirectory } from './helpers/fixture.mjs';

const schedule = { path: gallery };

test('IDs with spaces, reserved names and case collisions retain distinct source folders and original properties', async (t) => {
  const out = path.join(await tempDirectory(t), 'out');
  const ids = ['Metro', 'metro', 'Metro West', 'CON'];
  const { files } = await exportGeoJSON({
    sources: ids.map((sourceId) => ({ sourceId, schedule })),
    export: { outputDirectory: out, layers: ['route-lines'] },
  });
  assert.equal(files.length, ids.length);
  assert.equal(new Set(files.map((f) => f.toLowerCase())).size, ids.length);
  const found = [];
  for (const file of files) {
    const [line] = await features(out, file);
    const id = line.properties.source_id;
    found.push(id);
    if (id === 'Metro') {
      assert.equal(file, 'Metro/route-lines.geojson');
    } else {
      assert.match(file, /^[a-z0-9_-]+~[a-f0-9]+\/route-lines\.geojson$/i);
    }
  }
  assert.deepEqual(found.sort(), ids.sort());
});

test('source selection skips other configured imports and missing stored data leaves no output', async (t) => {
  const tmp = await tempDirectory(t);
  const out = path.join(tmp, 'out');
  const options = {
    outputDirectory: out,
    sourceId: 'gallery',
    layers: ['shape-lines'],
  };
  const database = { path: path.join(tmp, 'gallery.sqlite') };
  const result = await exportGeoJSON({
    database,
    sources: [
      { sourceId: 'other', schedule: { path: path.join(tmp, 'missing.zip') } },
      { sourceId: 'gallery', schedule },
    ],
    export: options,
  });
  assert.deepEqual(result, {
    outputDirectory: out,
    files: ['gallery/shape-lines.geojson'],
  });
  const missing = path.join(tmp, 'missing');
  await assert.rejects(
    exportGeoJSON({
      database,
      export: { ...options, sourceId: 'other', outputDirectory: missing },
    }),
    /No imported Schedule data for other/,
  );
  await assert.rejects(readdir(missing), { code: 'ENOENT' });
});

test('protects unowned directories, invalid manifests and existing exports', async (t) => {
  const tmp = await tempDirectory(t);
  const out = path.join(tmp, 'out');
  const config = {
    sources: [{ schedule }],
    export: { outputDirectory: out, overwrite: true },
  };
  await writeFile(out, 'existing file');
  await assert.rejects(exportGeoJSON(config), /dedicated output directory/);
  assert.equal(await readFile(out, 'utf8'), 'existing file');

  config.export.outputDirectory = path.join(tmp, 'maps');
  const maps = config.export.outputDirectory;
  await mkdir(maps);
  await writeFile(path.join(maps, 'notes.txt'), 'keep');
  await assert.rejects(
    exportGeoJSON(config),
    /without a GeoJSON export manifest/,
  );
  await writeFile(
    path.join(maps, 'geojson-manifest.json'),
    JSON.stringify({ generator: 'other', files: [] }),
  );
  await assert.rejects(
    exportGeoJSON(config),
    /Invalid GeoJSON output manifest/,
  );
  assert.equal(await readFile(path.join(maps, 'notes.txt'), 'utf8'), 'keep');

  config.export.outputDirectory = path.join(tmp, 'owned');
  const first = await exportGeoJSON(config);
  config.export.overwrite = false;
  await assert.rejects(exportGeoJSON(config), /enable export.overwrite/);
  const manifest = JSON.parse(
    await readFile(path.join(first.outputDirectory, 'geojson-manifest.json')),
  );
  assert.deepEqual(manifest.files, first.files);
});

test('a missing archive input preserves the published dataset and cleans up staging', async (t) => {
  const tmp = await tempDirectory(t);
  const out = path.join(tmp, 'out');
  await writeDataset(out, false, true, async (stage) => {
    await writeFile(path.join(stage, 'layer.geojson'), 'original');
    return ['layer.geojson'];
  });
  const original = await readFile(path.join(out, 'geojson.zip'));
  await assert.rejects(
    writeDataset(out, true, true, async () => ['missing.geojson']),
    { code: 'ENOENT' },
  );
  assert.deepEqual(await readFile(path.join(out, 'geojson.zip')), original);
  assert.deepEqual(await readdir(tmp), ['out']);
});

test('simultaneous writers and interrupted replacement preserve the published dataset and permit retry', async (t) => {
  const tmp = await tempDirectory(t);
  const out = path.join(tmp, 'out');
  const publish = (generate) => writeDataset(out, true, false, generate);
  const writeVersion = async (stage, value) => {
    await writeFile(path.join(stage, 'version.geojson'), value);
    return ['version.geojson'];
  };
  await publish((stage) => writeVersion(stage, 'original'));
  // Start the competing write while the first writer holds its lock.
  await assert.rejects(
    publish(async (stage) => {
      await writeVersion(stage, 'partial');
      await assert.rejects(
        publish((other) => writeVersion(other, 'competing')),
        { code: 'EEXIST' },
      );
      throw new Error('interrupted');
    }),
    /interrupted/,
  );
  assert.equal(
    await readFile(path.join(out, 'version.geojson'), 'utf8'),
    'original',
  );
  assert.deepEqual(await readdir(tmp), ['out']);
  await publish((stage) => writeVersion(stage, 'replacement'));
  assert.equal(
    await readFile(path.join(out, 'version.geojson'), 'utf8'),
    'replacement',
  );
});
