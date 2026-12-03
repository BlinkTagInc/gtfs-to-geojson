import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const gallery = fileURLToPath(
  new URL('../fixtures/gallery/', import.meta.url),
);

export async function tempDirectory(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'gtfs-geojson-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

export async function features(directory, file) {
  const collection = JSON.parse(
    await readFile(path.join(directory, file), 'utf8'),
  );
  assert.equal(collection.type, 'FeatureCollection');
  return collection.features;
}
