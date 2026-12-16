import { request, retry } from '../http';

/**
 * EPSG:3857 on purpose: the server rounds JSON coordinates to four decimals, which is 10 m in
 * degrees and 0.1 mm in metres.
 */
export const ZONES_URL =
  'https://uas.caa.bg/geoserver/caa-uas/ows?service=WFS&version=2.0.0&request=GetFeature' +
  '&typeNames=caa-uas:VGeoCAAZonesPublic&outputFormat=application/json&srsName=EPSG:3857';

/**
 * The public zone layer behind the CAA's drone platform. It replaced the date-stamped zip on
 * caa.bg, whose page has answered 403 to everyone since autumn 2026.
 */
export async function fetchZones(): Promise<{
  raw: string;
  sourceUrl: string;
  publishedAt: string;
}> {
  const doc = await retry(() =>
    request(ZONES_URL).then((r) => {
      if (!r.ok) throw new Error(`zone layer returned ${r.status}`);
      return r.json();
    }),
  );
  if (doc.numberReturned !== doc.numberMatched) {
    throw new Error(`zone layer is truncated: ${doc.numberReturned} of ${doc.numberMatched}`);
  }
  return { raw: JSON.stringify(doc), sourceUrl: ZONES_URL, publishedAt: publishedAtFrom(doc) };
}

/** The layer has no issue date; the start of its newest zone, in Bulgarian time, is the closest. */
export function publishedAtFrom(doc: {
  features: { properties: { immediate_period_start: string } }[];
}): string {
  const newest = doc.features.map((f) => f.properties.immediate_period_start).sort().at(-1);
  if (!newest) throw new Error('no start date on any zone');
  return new Date(newest).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' });
}
