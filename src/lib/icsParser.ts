export interface ParsedGoogleEvent {
  title: string;
  startAt: string; // ISO string
  endAt: string | null;
  isAllDay: boolean;
  memo: string | null;
}

function unfoldIcsLines(icsText: string): string[] {
  return icsText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n');
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDateValue(raw: string): { iso: string; isAllDay: boolean } | null {
  const cleaned = raw.trim();
  // All-day: YYYYMMDD
  const dateOnly = cleaned.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return {
      iso: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T00:00:00+09:00`,
      isAllDay: true,
    };
  }

  // DateTime: YYYYMMDDTHHMMSS(Z)?
  const dtMatch = cleaned.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (dtMatch) {
    const [, y, m, d, hh, mm, ss, isUtc] = dtMatch;
    if (isUtc) {
      const utc = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`);
      const jst = new Date(utc.getTime() + 9 * 3600_000);
      const jy = jst.getUTCFullYear();
      const jm = String(jst.getUTCMonth() + 1).padStart(2, '0');
      const jd = String(jst.getUTCDate()).padStart(2, '0');
      const jh = String(jst.getUTCHours()).padStart(2, '0');
      const jmin = String(jst.getUTCMinutes()).padStart(2, '0');
      return { iso: `${jy}-${jm}-${jd}T${jh}:${jmin}:00+09:00`, isAllDay: false };
    }
    return { iso: `${y}-${m}-${d}T${hh}:${mm}:${ss}+09:00`, isAllDay: false };
  }

  return null;
}

/**
 * Googleカレンダーからエクスポートした .ics (iCalendar) をパースする
 */
export function parseIcsCalendar(icsText: string): ParsedGoogleEvent[] {
  const lines = unfoldIcsLines(icsText);
  const events: ParsedGoogleEvent[] = [];

  let inEvent = false;
  let summary = '';
  let description = '';
  let dtStartRaw = '';
  let dtEndRaw = '';

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      summary = '';
      description = '';
      dtStartRaw = '';
      dtEndRaw = '';
      continue;
    }

    if (line === 'END:VEVENT') {
      if (inEvent && dtStartRaw) {
        const start = parseIcsDateValue(dtStartRaw);
        const end = dtEndRaw ? parseIcsDateValue(dtEndRaw) : null;
        if (start) {
          events.push({
            title: summary ? unescapeIcsText(summary) : '無題の予定',
            startAt: start.iso,
            endAt: start.isAllDay ? null : end?.iso ?? null,
            isAllDay: start.isAllDay,
            memo: description ? unescapeIcsText(description) : null,
          });
        }
      }
      inEvent = false;
      continue;
    }

    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;
    const keyPart = line.slice(0, colonIdx).toUpperCase();
    const valuePart = line.slice(colonIdx + 1);
    const propName = keyPart.split(';')[0];

    if (propName === 'SUMMARY') summary = valuePart;
    else if (propName === 'DESCRIPTION') description = valuePart;
    else if (propName === 'DTSTART') dtStartRaw = valuePart;
    else if (propName === 'DTEND') dtEndRaw = valuePart;
  }

  return events;
}
