// Jobs and canvas nodes persist only an error code and a human-readable message.
export const quoteSpecCode = 'QUOTE_SPEC_UNAVAILABLE';
export const quoteFields = {
  resolution: 'Resolution', profile: 'Image format', quality: 'Quality', audio: 'Audio',
  ratio: 'Aspect ratio', duration: 'Duration', count: 'Output count', references: 'Reference media',
  settings: 'Generation settings',
};
export type QuoteField = keyof typeof quoteFields;

const resolution = /^(?:360p|480p|540p|720p|768p|1080p|1440p|2160p|[1248]K)$/i;
const ratio = /^(?:1:1|4:3|3:4|16:9|9:16|3:2|2:3|21:9|4:5|5:4|2\.39:1)$/;

export function validQuoteOption(field: QuoteField, value: string): boolean {
  switch (field) {
    case 'profile': {
      const [aspect, size, ...extra] = value.split(' / ');
      return !extra.length && ratio.test(aspect) && resolution.test(size);
    }
    case 'resolution': return resolution.test(value);
    case 'ratio': return ratio.test(value);
    case 'duration': return /^(?:[1-9]|[1-5]\d|60)s$/.test(value);
    case 'quality': return /^(?:low|medium|high|standard|hd)$/i.test(value);
    case 'count': return /^[1-4]$/.test(value);
    case 'audio': return /^(?:true|false|On|Off)$/.test(value);
    default: return false;
  }
}

export function quoteSpecMessage(field: QuoteField, options: string[]) {
  if (field === 'references' && !options.length) {
    return 'Reference media unavailable. Replace or remove it, then request a new quote.';
  }
  const separator = field === 'audio' && options.every(v => v === 'On' || v === 'Off') ? ' / ' : ', ';
  const choices = options.length ? ' Available options include ' + options.join(separator) + '.' : '';
  return quoteFields[field] + ' unavailable.' + choices + ' Adjust the settings and request a new quote.';
}

// Reconstruct only messages our worker could have written. Never interpolate
// an arbitrary persisted message into a localized quote prompt.
export function readQuoteSpec(message: string): { field: QuoteField; options: string[] } {
  if (message === 'Reference media unavailable. Adjust the settings and request a new quote.') {
    return { field: 'references', options: [] };
  }
  const field = (Object.keys(quoteFields) as QuoteField[]).find(key => message.startsWith(quoteFields[key] + ' unavailable.'));
  if (field) {
    const list = / Available options include (.+)\. Adjust the settings/.exec(message)?.[1];
    const options = list?.split(field === 'audio' ? /, | \/ / : ', ') ?? [];
    if (options.length <= 6 && options.every(value => validQuoteOption(field, value)) && quoteSpecMessage(field, options) === message) {
      // Older jobs stored boolean tokens. Convert them only after validating the saved message.
      if (field === 'audio') return { field, options: options.map(value => value === 'true' || value === 'On' ? 'On' : 'Off') };
      return { field, options };
    }
  }
  return { field: 'settings', options: [] };
}
