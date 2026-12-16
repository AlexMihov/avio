import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { publishedAtFrom } from './fetch';
import { normalize } from './normalize';

const rawJson = gunzipSync(
  readFileSync(new URL('./__fixtures__/bgr_zones_20261216.json.gz', import.meta.url)),
).toString('utf8');

const { zones, warnings } = normalize(rawJson);
const byId = (id: string) => zones.find((z) => z.id === id)!;
const aec = byId('BGR-0000001');

function variant(properties: object, geometry?: object) {
  const doc = JSON.parse(rawJson);
  const feature = doc.features[0];
  Object.assign(feature.properties, properties);
  if (geometry) feature.geometry = geometry;
  return normalize(JSON.stringify({ features: [feature] }));
}

describe('bulgaria normalize', () => {
  it('returns every feature under a unique id', () => {
    expect(zones).toHaveLength(889);
    expect(new Set(zones.map((z) => z.id)).size).toBe(889);
  });

  it('maps restrictions without loss', () => {
    const counts = zones.reduce<Record<string, number>>(
      (a, z) => ((a[z.restriction] = (a[z.restriction] ?? 0) + 1), a),
      {},
    );
    expect(counts).toEqual({ PROHIBITED: 223, REQ_AUTHORISATION: 582, CONDITIONAL: 84 });
  });

  it('turns Web Mercator into degrees without losing metres', () => {
    // Published until July 2026 as a 5 km circle around 23.778889, 43.74.
    const [minLon, minLat, maxLon, maxLat] = aec.bbox;
    expect((minLon + maxLon) / 2).toBeCloseTo(23.778889, 4);
    expect((minLat + maxLat) / 2).toBeCloseTo(43.74, 4);
    expect(((maxLat - minLat) / 2) * 111_195).toBeGreaterThan(4950);
    expect(((maxLat - minLat) / 2) * 111_195).toBeLessThan(5050);
  });

  it('keeps the identifier and name a zone had in the old file', () => {
    expect(aec.name).toBe('AEC');
    expect(byId('BGR-0001146').name).toBe('PORT BURGAS');
  });

  it('gives a zone that reuses another number its own id', () => {
    expect(byId('BGR-CAA1081').name).toBe('DR Zone 38');
  });

  it('normalizes altitude limits to metres AGL', () => {
    expect(aec.altitude).toEqual({ lower: 0, upper: 120, unit: 'm', reference: 'AGL' });
  });

  it('carries authority contact details', () => {
    expect(aec.authority.email).toBe('uas@caa.bg');
    expect(aec.authority.name).toBe('ГД ГВА');
  });

  it('shows the description of a zone that has no message', () => {
    expect(byId('BGR-CAA1123').text.source).toContain('Зона за сигурност');
    expect(zones.some((z) => z.text.source?.startsWith('Identifier:'))).toBe(false);
  });

  it('extracts the notice period from the message when stated', () => {
    const fiveWorkingDays = zones.find((z) => (z.text.source ?? '').includes('5 работни дни'))!;
    expect(fiveWorkingDays.authority.noticeDays).toBe(5);
    expect(aec.authority.noticeDays).toBeUndefined();
  });

  it('keeps the window of a temporary zone', () => {
    const start = '2027-01-01T00:00:00Z';
    const end = '2027-02-01T00:00:00Z';
    const { zones: temporary } = variant({
      is_permanent: false,
      immediate_period_start: start,
      immediate_period_end: end,
    });
    expect(temporary[0].applicability).toEqual({ permanent: false, start, end });
  });

  it('drops deleted zones and reports shapes it cannot draw', () => {
    expect(variant({ is_deleted: true })).toEqual({ zones: [], warnings: [] });
    expect(variant({}, { type: 'MultiPolygon', coordinates: [] }).warnings).toHaveLength(1);
  });

  it('dates the release by its newest zone, in Bulgarian time', () => {
    expect(publishedAtFrom(JSON.parse(rawJson))).toBe('2026-12-02');
  });

  it('translates every message and produces no warnings for the known-good fixture', () => {
    expect(warnings).toEqual([]);
  });
});
