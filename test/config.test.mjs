import assert from 'node:assert/strict';
import test from 'node:test';
import { exportGeoJSON } from '../dist/index.js';

test('rejects invalid export options with a diagnostic for the setting', async () => {
  for (const [options, diagnostic] of [
    [null, /export must be an object/],
    [[], /export must be an object/],
    [{ outputDirectory: '  ' }, /outputDirectory/],
    [{ groupBy: 'trip' }, /groupBy/],
    [{ layers: [] }, /distinct export.layers/],
    [{ layers: ['network', 'network'] }, /distinct export.layers/],
    [{ bufferRadiusMeters: 0 }, /positive bufferRadiusMeters/],
    [{ bufferRadiusMeters: Infinity }, /positive bufferRadiusMeters/],
    [{ coordinateDecimals: -1 }, /coordinateDecimals/],
    [{ coordinateDecimals: 16 }, /coordinateDecimals/],
    [{ coordinateDecimals: 1.5 }, /coordinateDecimals/],
    [{ overwrite: 1 }, /overwrite/],
    [{ archive: 'false' }, /archive/],
    [{ precision: 3 }, /Unknown export option: precision/],
    [
      { serviceDateRange: { start: 20260101 } },
      /Rename export.serviceDateRange/,
    ],
    [{ serviceDate: 20230229 }, /real numeric service date/],
    [{ serviceDate: '20260101' }, /numeric YYYYMMDD/],
    [{ serviceDate: {} }, /range with start, end, or both/],
    [{ serviceDate: { from: 20260101 } }, /range with start, end, or both/],
    [{ serviceDate: { end: 20260431 } }, /real numeric service date/],
    [
      { serviceDate: { start: 20260102, end: 20260101 } },
      /start must be on or before/,
    ],
  ]) {
    await assert.rejects(
      exportGeoJSON({ export: options }),
      diagnostic,
      JSON.stringify(options),
    );
  }
});

test('requires an available source and unambiguous source IDs', async () => {
  for (const sources of [undefined, []]) {
    await assert.rejects(
      exportGeoJSON({ sources }),
      /at least one Schedule source/,
    );
  }
  for (const ids of [['one', 'one'], ['one', undefined], [' ']]) {
    await assert.rejects(
      exportGeoJSON({ sources: ids.map((sourceId) => ({ sourceId })) }),
      /distinct, explicit sourceId/,
    );
  }
  await assert.rejects(
    exportGeoJSON({
      sources: [{ sourceId: 'north' }],
      export: { sourceId: 'south' },
    }),
    /Unknown export.sourceId: south/,
  );
});
