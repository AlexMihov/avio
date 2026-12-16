import type { NormalizedZone, Restriction } from '../../shared/zone';
import messagesEn from './messages.en.json' with { type: 'json' };

const SOURCE_ID = 'bulgaria';
const TRANSLATIONS = messagesEn as Record<string, string>;

const RESTRICTIONS: Record<string, Restriction> = {
  PROHIBITED: 'PROHIBITED',
  REQ_AUTHORISATION: 'REQ_AUTHORISATION',
  CONDITIONAL: 'CONDITIONAL',
};

const MERCATOR_R = 6_378_137;

/** Web Mercator metres to [lon, lat], kept to about a centimetre. */
function toLonLat([x, y]: [number, number]): [number, number] {
  const degrees = (radians: number) => Number(((radians * 180) / Math.PI).toFixed(7));
  return [degrees(x / MERCATOR_R), degrees(2 * Math.atan(Math.exp(y / MERCATOR_R)) - Math.PI / 2)];
}

function ringsBbox(rings: [number, number][][]): [number, number, number, number] {
  let minLon = 180;
  let minLat = 90;
  let maxLon = -180;
  let maxLat = -90;
  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  return [minLon, minLat, maxLon, maxLat];
}

/**
 * The authority states required notice inside the free-text message rather than in a
 * dedicated field, e.g. "5 работни дни преди планираната дата" or "1 месец".
 */
function noticeDaysFrom(message: string | null): number | undefined {
  if (!message) return undefined;
  if (/месец/i.test(message)) return 30;
  const m = message.match(/(\d+)\s*(?:работни|раб\.?)?\s*дни/i);
  return m ? Number(m[1]) : undefined;
}

function translate(source: string | null): Record<string, string> {
  if (!source) return {};
  const en = TRANSLATIONS[source];
  return en ? { en } : {};
}

export function normalize(raw: string): { zones: NormalizedZone[]; warnings: string[] } {
  const warnings: string[] = [];
  const doc = JSON.parse(raw);
  if (!Array.isArray(doc?.features)) {
    throw new Error('unexpected payload: no features array');
  }

  const zones: NormalizedZone[] = [];
  for (const { geometry: g, properties: p } of doc.features) {
    if (p.is_deleted) continue;

    // Zones carried over from the old ED-269 file keep their identifier here. The number at the
    // end of the name is not reliable: two zones are called "…-0001146".
    const information: string = p.information?.trim() ?? '';
    const identifier = information.match(/^Identifier: (\d+)/)?.[1];
    const id = identifier ? `BGR-${identifier}` : `BGR-CAA${p.zone_id}`;

    const restriction = RESTRICTIONS[String(p.restriction_code ?? '').toUpperCase()];
    if (!restriction) {
      warnings.push(`${id}: unknown restriction "${p.restriction_code}"`);
      continue;
    }
    if (g?.type !== 'Polygon') {
      warnings.push(`${id}: unsupported geometry type "${g?.type}"`);
      continue;
    }
    const rings = (g.coordinates as [number, number][][]).map((ring) => ring.map(toLonLat));

    // Trailing whitespace varies between otherwise identical messages upstream.
    const source: string | null = p.message?.trim() || (identifier ? null : information) || null;
    const translations = translate(source);
    if (source && !translations['en']) {
      warnings.push(`${id}: no english translation for message`);
    }

    zones.push({
      id,
      sourceId: SOURCE_ID,
      name: p.name?.replace(/-\d{7}$/, '').trim() || id,
      restriction,
      // The layer does not say why a zone exists.
      reasons: [],
      altitude: {
        lower: p.vertical_min_agl ?? 0,
        upper: p.vertical_max_agl,
        unit: 'm',
        reference: 'AGL',
      },
      geometry: { kind: 'polygon', rings },
      bbox: ringsBbox(rings),
      applicability:
        p.is_permanent || !p.immediate_period_end
          ? { permanent: true }
          : { permanent: false, start: p.immediate_period_start, end: p.immediate_period_end },
      authority: {
        name: p.applicant?.trim() || 'unknown',
        contactName: p.contact_name || undefined,
        email: p.contact_email || undefined,
        phone: p.contact_phone || undefined,
        noticeDays: noticeDaysFrom(source),
      },
      text: { source, translations },
      conditions: p.restriction_conditions ? [p.restriction_conditions.trim()] : [],
    });
  }

  return { zones, warnings };
}
