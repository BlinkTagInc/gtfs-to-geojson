import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { openPromise } from 'yauzl';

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

export async function assertArchiveMatchesFiles({
  archivePath,
  outputDirectory,
  files,
}) {
  const archive = await openPromise(archivePath, {
    lazyEntries: true,
    autoClose: false,
    strictFileNames: true,
  });
  try {
    const remaining = new Set(files);
    for await (const entry of archive.eachEntry()) {
      assert.ok(
        remaining.delete(entry.fileName),
        `Unexpected entry: ${entry.fileName}`,
      );
      const contents = await buffer(await archive.openReadStreamPromise(entry));
      assert.equal(crc32(contents), entry.crc32);
      assert.deepEqual(
        contents,
        await readFile(path.join(outputDirectory, entry.fileName)),
      );
    }
    assert.deepEqual([...remaining], []);
  } finally {
    const closed = once(archive, 'close');
    archive.close();
    await closed;
  }
}
