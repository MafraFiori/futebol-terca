// Datas e horas no fuso do grupo (Settings.timeZone; issue #14).
//
// O servidor (Render) roda em UTC, mas a data e a hora do jogo são locais
// ("terça, 20:00" em Brasília). Para guardar um instante (Timestamp), como o
// prazo de confirmação, é preciso converter do fuso do grupo para UTC. Usa a
// API Intl do Node, então horário de verão (se voltar) é tratado sozinho.

/** Diferença, em ms, entre o relógio do fuso e o UTC num instante (ex.: -3 h). */
function offsetAt(instant, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - (instant.getTime() - instant.getMilliseconds());
}

/**
 * Instante (Date em UTC) de uma data e hora locais no fuso.
 * @param {string} date 'AAAA-MM-DD'
 * @param {string} time 'HH:MM' ou 'HH:MM:SS'
 */
export function zonedToUtc(date, time, timeZone) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss = 0] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm, ss);
  // Duas passadas: a primeira estima o offset, a segunda corrige perto de uma troca de horário.
  let instant = wall - offsetAt(new Date(wall), timeZone);
  instant = wall - offsetAt(new Date(instant), timeZone);
  return new Date(instant);
}

/** Data local 'AAAA-MM-DD' de um instante no fuso. */
export function localDate(instant, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

/** Soma dias a uma data 'AAAA-MM-DD' (sem fuso: é só calendário). */
export function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Soma minutos a uma hora 'HH:MM:SS', limitada a 23:59:59 (o jogo não vira o dia). */
export function addMinutes(time, minutes) {
  const [hh, mm, ss = 0] = time.split(':').map(Number);
  const total = Math.min(hh * 3600 + mm * 60 + ss + minutes * 60, 24 * 3600 - 1);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

/**
 * Próxima data (AAAA-MM-DD) no dia da semana ISO (1 = segunda ... 7 = domingo),
 * contando a partir de hoje no fuso; hoje vale se for o dia.
 */
export function nextWeekday(isoWeekday, timeZone, from = new Date()) {
  const today = localDate(from, timeZone);
  const current = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return addDays(today, (isoWeekday - current + 7) % 7);
}

/** Instante (ms, UTC) do início do evento, a partir da data e hora locais do grupo. */
export function startInstant(event, timeZone) {
  return zonedToUtc(event.eventDate, event.startTime ?? '00:00:00', timeZone).getTime();
}

/** "ter 15/12 às 20:00" no fuso do grupo. */
export function formatWhen(event, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(startInstant(event, timeZone)))
    .replace(',', '')
    .replace(/ (\d{2}:\d{2})$/, ' às $1');
}

/** "15/12 16:00" no fuso do grupo. */
export function formatInstant(instant, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    .format(new Date(instant))
    .replace(',', '');
}

/** Nome de fuso IANA que o Node conhece (ex.: America/Sao_Paulo)? */
export function isValidTimeZone(name) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
