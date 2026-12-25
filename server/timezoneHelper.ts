interface TimezoneAlias {
  zone: string;
  labelPl: string;
  locativePl: string;
  patterns: RegExp[];
}

const TIMEZONE_ALIASES: TimezoneAlias[] = [
  {
    zone: 'America/New_York',
    labelPl: 'Langley (czas wschodni USA)',
    locativePl: 'Langley (czas wschodni USA)',
    patterns: [/\blangley\b/i],
  },
  {
    zone: 'America/New_York',
    labelPl: 'Nowy Jork / Wschodnie Wybrzeże USA',
    locativePl: 'Nowym Jorku / na Wschodnim Wybrzeżu USA',
    patterns: [/\bnow(?:y|ego|ym)\s*jork\w*\b/i, /\bnew\s*york\b/i, /\bnyc\b/i, /\bwaszyngton\w*\b/i, /\bwashington\b/i, /\bboston\w*\b/i, /\bmiami\b/i, /\batlant\w*\b/i, /\bwirgin\w*\b/i, /\bvirginia\b/i, /\best\b/i, /\bedt\b/i],
  },
  {
    zone: 'America/Chicago',
    labelPl: 'Chicago (czas centralny USA)',
    locativePl: 'Chicago (czas centralny USA)',
    patterns: [/\bchicago\b/i, /\bdallas\b/i, /\bhouston\b/i, /\baustin\b/i],
  },
  {
    zone: 'America/Denver',
    labelPl: 'Denver (czas górski USA)',
    locativePl: 'Denver (czas górski USA)',
    patterns: [/\bdenver\b/i, /\bphoenix\b/i, /\bsalt\s*lake\b/i],
  },
  {
    zone: 'America/Los_Angeles',
    labelPl: 'Los Angeles (czas pacyficzny USA)',
    locativePl: 'Los Angeles (czas pacyficzny USA)',
    patterns: [/\blos\s*angeles\b/i, /\bsan\s*francisco\b/i, /\bseattle\b/i, /\bkaliforni\w*\b/i, /\bpst\b/i, /\bpdt\b/i],
  },
  {
    zone: 'America/Toronto',
    labelPl: 'Toronto',
    locativePl: 'Toronto',
    patterns: [/\btoronto\b/i, /\bmontreal\w*\b/i, /\bottaw\w*\b/i],
  },
  {
    zone: 'America/Vancouver',
    labelPl: 'Vancouver',
    locativePl: 'Vancouver',
    patterns: [/\bvancouver\b/i],
  },
  {
    zone: 'America/Mexico_City',
    labelPl: 'Meksyk',
    locativePl: 'Meksyku',
    patterns: [/\bmeksyk\w*\b/i, /\bmexico\b/i],
  },
  {
    zone: 'America/Sao_Paulo',
    labelPl: 'São Paulo (Brazylia)',
    locativePl: 'São Paulo (Brazylia)',
    patterns: [/\bsao\s*paulo\b/i, /\brio\b/i, /\bbrazyli\w*\b/i],
  },
  {
    zone: 'Europe/London',
    labelPl: 'Londyn',
    locativePl: 'Londynie',
    patterns: [/\blondyn\w*\b/i, /\blondon\b/i, /\bwielk\w*\s*brytani\w*\b/i, /\bangli\w*\b/i, /\bgmt\b/i, /\bbst\b/i],
  },
  {
    zone: 'Europe/Warsaw',
    labelPl: 'Warszawa (Polska)',
    locativePl: 'Warszawie (Polska)',
    patterns: [/\bwarszaw\w*\b/i, /\bwarsaw\b/i, /\bpols(?:ka|ce|ki)\b/i, /\bkrakow\w*\b/i, /\bgdansk\w*\b/i, /\bwroclaw\w*\b/i, /\bpoznan\w*\b/i],
  },
  {
    zone: 'Europe/Berlin',
    labelPl: 'Berlin',
    locativePl: 'Berlinie',
    patterns: [/\bberlin\w*\b/i, /\bmonachium\b/i, /\bfrankfur\w*\b/i, /\bniem(?:cy|czech|iec)\b/i],
  },
  {
    zone: 'Europe/Paris',
    labelPl: 'Paryż',
    locativePl: 'Paryżu',
    patterns: [/\bparyz\w*\b/i, /\bparis\b/i, /\bfrancj\w*\b/i],
  },
  {
    zone: 'Europe/Madrid',
    labelPl: 'Madryt',
    locativePl: 'Madrycie',
    patterns: [/\bmadry\w*\b/i, /\bmadrid\b/i, /\bbarcelon\w*\b/i, /\bhiszpani\w*\b/i],
  },
  {
    zone: 'Europe/Rome',
    labelPl: 'Rzym',
    locativePl: 'Rzymie',
    patterns: [/\brzym\w*\b/i, /\brome\b/i, /\bmediolan\w*\b/i, /\bwloch\w*\b/i],
  },
  {
    zone: 'Europe/Zurich',
    labelPl: 'Zurych',
    locativePl: 'Zurychu',
    patterns: [/\bzurych\w*\b/i, /\bzurich\b/i, /\bgenew\w*\b/i, /\bszwajcari\w*\b/i],
  },
  {
    zone: 'Europe/Kyiv',
    labelPl: 'Kijów',
    locativePl: 'Kijowie',
    patterns: [/\bkijow\w*\b/i, /\bkyiv\b/i, /\bkiev\b/i, /\bukrain\w*\b/i],
  },
  {
    zone: 'Europe/Moscow',
    labelPl: 'Moskwa',
    locativePl: 'Moskwie',
    patterns: [/\bmoskw\w*\b/i, /\bmoscow\b/i, /\bmsk\b/i],
  },
  {
    zone: 'Europe/Istanbul',
    labelPl: 'Stambuł',
    locativePl: 'Stambule',
    patterns: [/\bstambul\w*\b/i, /\bistanbul\b/i, /\bturcj\w*\b/i],
  },
  {
    zone: 'Asia/Dubai',
    labelPl: 'Dubaj',
    locativePl: 'Dubaju',
    patterns: [/\bdubaj\w*\b/i, /\bdubai\b/i, /\babu\s*dhabi\b/i],
  },
  {
    zone: 'Asia/Kolkata',
    labelPl: 'Nowe Delhi (Indie)',
    locativePl: 'Nowym Delhi (Indie)',
    patterns: [/\bdelhi\b/i, /\bmumbaj\w*\b/i, /\bindi(?:e|ach)\b/i],
  },
  {
    zone: 'Asia/Singapore',
    labelPl: 'Singapur',
    locativePl: 'Singapurze',
    patterns: [/\bsingapur\w*\b/i, /\bsingapore\b/i],
  },
  {
    zone: 'Asia/Shanghai',
    labelPl: 'Pekin / Szanghaj',
    locativePl: 'Pekinie / Szanghaju',
    patterns: [/\bpekin\w*\b/i, /\bbeijing\b/i, /\bszanghaj\w*\b/i, /\bshanghai\b/i, /\bchin(?:y|ach)\b/i],
  },
  {
    zone: 'Asia/Tokyo',
    labelPl: 'Tokio',
    locativePl: 'Tokio',
    patterns: [/\btoki\w*\b/i, /\btokyo\b/i, /\bjaponi\w*\b/i, /\bjst\b/i],
  },
  {
    zone: 'Asia/Seoul',
    labelPl: 'Seul',
    locativePl: 'Seulu',
    patterns: [/\bseul\w*\b/i, /\bseoul\b/i, /\bkore\w*\b/i],
  },
  {
    zone: 'Australia/Sydney',
    labelPl: 'Sydney',
    locativePl: 'Sydney',
    patterns: [/\bsydney\b/i, /\bmelbourne\b/i, /\baustrali\w*\b/i],
  },
  {
    zone: 'Pacific/Auckland',
    labelPl: 'Auckland (Nowa Zelandia)',
    locativePl: 'Auckland (Nowa Zelandia)',
    patterns: [/\bauckland\b/i, /\bnow(?:a|ej)\s*zelandi\w*\b/i],
  },
  {
    zone: 'UTC',
    labelPl: 'UTC (czas uniwersalny)',
    locativePl: 'czasie UTC',
    patterns: [/\butc\b/i, /\bzulu\b/i],
  },
];

export function resolveRequestedTimezone(normText: string): { zone: string; labelPl: string; locativePl: string } | null {
  for (const entry of TIMEZONE_ALIASES) {
    if (entry.patterns.some((rx) => rx.test(normText))) {
      return { zone: entry.zone, labelPl: entry.labelPl, locativePl: entry.locativePl };
    }
  }
  return null;
}
