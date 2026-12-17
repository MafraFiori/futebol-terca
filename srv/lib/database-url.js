// DATABASE_URL → credenciais do CAP (issue #10; seção 9.3 da especificação).
//
// O Render entrega o banco como uma URL (postgresql://user:senha@host:5432/banco),
// mas o @cap-js/postgres só entende os campos separados (host, user...).

/**
 * @param {string} url ex.: postgresql://futebol:s3nh@@dpg-abc-a:5432/futebol?sslmode=require
 * @returns {{ host: string, port: number, user: string, password: string, database: string, ssl?: object }}
 */
export function credentialsFromUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('DATABASE_URL inválida (esperado postgresql://usuario:senha@host:porta/banco)');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error(`DATABASE_URL precisa ser postgres:// ou postgresql://, veio ${parsed.protocol}`);
  }
  const credentials = {
    host: parsed.hostname,
    port: Number(parsed.port) || 5432,
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
  };
  // A URL interna do Render (mesma região) não usa SSL; a externa exige.
  // O certificado do Render não é de uma CA pública que o Node conheça.
  const sslmode = parsed.searchParams.get('sslmode');
  if (sslmode && sslmode !== 'disable') credentials.ssl = { rejectUnauthorized: false };
  return credentials;
}
