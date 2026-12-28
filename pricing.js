// Adapter-owned public price annotations. This is display metadata only: it is not
// a quote for a particular request, a billing guarantee, or delivery evidence.
//
// A provider adapter normalizes its own catalog into:
//   priceText: one-line headline shown in `ModelName [priceText]`
//   priceSource: the URL whose public data supplied that headline
//   priceCard: {version, summary, kind, details:[{label,value}], notes:[...]}
//   description: optional official model description
// The Creation Center renders these fields generically; adding another site does
// not require editing client.js.

const text = (value, max) => {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, max)
}

export function annotationText(value, max = 2048) {
  return text(value, max)
}

/**
 * Keep only renderable plain text and bound the amount of catalogue-supplied data.
 * Missing or unsupported price formats produce no priceCard; they are never guessed.
 */
export function makePriceCard({ summary = '', kind = 'listed', details = [], notes = [] } = {}) {
  const headline = annotationText(summary, 2048)
  if (!headline) return {}
  const rows = (Array.isArray(details) ? details : []).flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const label = annotationText(item.label, 256)
    const value = annotationText(item.value, 2048)
    return value ? [{ label, value }] : []
  }).slice(0, 64)
  const remarks = (Array.isArray(notes) ? notes : [])
    .map(note => annotationText(note, 8192)).filter(Boolean).slice(0, 8)
  return {
    version: 1,
    summary: headline,
    kind: /^[a-z][a-z-]{0,31}$/.test(kind) ? kind : 'listed',
    details: rows,
    notes: remarks,
  }
}

// DSH's media model-discovery transport forwards only a row's id and name.
// Carry the normalized annotations on a final opaque name line so the Client
// receives the same contract as the Host adapter; it removes this line before
// rendering. It is data, not a second provider-specific code path: every adapter
// goes through the same envelope. Keep it versioned so old Clients can ignore it.
export const DISCOVERY_ANNOTATION_PREFIX = '~cc-annotations-v1:'

export function packDiscoveryAnnotations(row) {
  if (!row || typeof row.name !== 'string' || row.name.includes(DISCOVERY_ANNOTATION_PREFIX)) return row
  const payload = {
    priceSource: typeof row.priceSource === 'string' ? row.priceSource : '',
    priceCard: row.priceCard && typeof row.priceCard === 'object' ? row.priceCard : {},
    description: typeof row.description === 'string' ? row.description : '',
    verification: typeof row.verification === 'string' ? row.verification : '',
    verificationSource: typeof row.verificationSource === 'string' ? row.verificationSource : '',
  }
  return {...row, name: `${row.name}\n${DISCOVERY_ANNOTATION_PREFIX}${JSON.stringify(payload)}`}
}

/** Remove a Host-authored envelope even if malformed; never render envelope text. */
export function unpackDiscoveryAnnotations(name) {
  if (typeof name !== 'string') return {name:'', annotations:{}}
  const marker = `\n${DISCOVERY_ANNOTATION_PREFIX}`
  const at = name.lastIndexOf(marker)
  if (at < 0) return {name, annotations:{}}
  let annotations = {}
  try {
    const parsed = JSON.parse(name.slice(at + marker.length))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) annotations = parsed
  } catch {}
  return {name:name.slice(0, at), annotations}
}
