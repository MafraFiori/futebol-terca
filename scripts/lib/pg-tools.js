// pg_dump, pg_restore e psql rodando pela imagem Docker do Postgres, na MESMA
// versão do banco (dump de uma versão pode não restaurar em outra), e gpg.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Roda um comando; a senha vai por env ou stdin, nunca nos argumentos. */
async function run(command, args, { env = {}, input, inputFile, outputFile } = {}) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stderr.on('data', (d) => (err += d));
  const exit = new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
  const reading = outputFile ? pipeline(child.stdout, createWriteStream(outputFile, { mode: 0o600 })) : child.stdout.forEach((d) => (out += d));
  // Se o comando morrer antes de ler tudo, o erro que interessa é o dele (código de saída).
  const writing = inputFile ? pipeline(createReadStream(inputFile), child.stdin).catch(() => {}) : child.stdin.on('error', () => {}).end(input ?? '');
  const [code] = await Promise.all([exit, reading, writing]);
  if (code !== 0) throw new Error(`${command} ${args.find((a) => /^(pg_|psql)/.test(a)) ?? args[0]} falhou (código ${code}): ${err.trim().slice(-800)}`);
  return out;
}

function pgEnv(url) {
  const u = new URL(url);
  const local = ['localhost', '127.0.0.1'].includes(u.hostname);
  return {
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGSSLMODE: local ? 'prefer' : 'require', // a External URL do Render exige SSL
    PGCONNECT_TIMEOUT: '30',
  };
}

const image = (version) => `postgres:${version}-alpine`;

function pg(version, url, args, io) {
  const env = url ? pgEnv(url) : {};
  const names = Object.keys(env).flatMap((name) => ['-e', name]); // só o nome: o valor vem do ambiente
  return run('docker', ['run', '--rm', '-i', '--network', 'host', ...names, image(version), ...args], { env, ...io });
}

export const dump = (version, url, file) => pg(version, url, ['pg_dump', '-Fc', '--no-owner', '--no-acl'], { outputFile: file });

/** Tudo numa transação só: se falhar no meio, o banco continua vazio. */
export const restore = (version, url, file) =>
  pg(version, url, ['sh', '-c', 'exec pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d "$PGDATABASE"'], { inputFile: file });

export const list = (version, file) => pg(version, null, ['pg_restore', '--list'], { inputFile: file });

export const query = (version, url, sql) => pg(version, url, ['psql', '-X', '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql });

/** Linhas de cada tabela: { futebol_players: 24, ... } */
export async function countRows(version, url) {
  const out = await query(
    version,
    url,
    `select table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
     from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1;`,
  );
  return Object.fromEntries(out.split('\n').filter(Boolean).map((line) => [line.slice(0, line.lastIndexOf('=')), Number(line.slice(line.lastIndexOf('=') + 1))]));
}

/** Sobe um Postgres descartável, roda fn(url) e apaga. */
export async function withScratchDatabase(version, fn) {
  const name = `futebol-restore-${randomUUID().slice(0, 8)}`;
  const password = randomUUID();
  await run('docker', ['run', '-d', '--rm', '--name', name, '-e', 'POSTGRES_PASSWORD', '-p', '127.0.0.1::5432', image(version)], { env: { POSTGRES_PASSWORD: password } });
  try {
    const port = (await run('docker', ['port', name, '5432'])).trim().split('\n')[0].split(':').pop();
    const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
    // Por TCP: durante a inicialização a imagem só escuta no socket local.
    for (let i = 0; ; i++) {
      try {
        await run('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
        break;
      } catch (err) {
        if (i >= 60) throw err;
        await sleep(1000);
      }
    }
    return await fn(url);
  } finally {
    await run('docker', ['rm', '-f', name]).catch(() => {});
  }
}

const GPG = ['--batch', '--yes', '--pinentry-mode', 'loopback', '--passphrase-fd', '0'];

export async function encrypt(file, target, passphrase) {
  await run('gpg', [...GPG, '--symmetric', '--cipher-algo', 'AES256', '--s2k-digest-algo', 'SHA512', '--s2k-count', '65011712', '-o', target, file], { input: passphrase });
}

export async function decrypt(file, target, passphrase) {
  await run('gpg', [...GPG, '-o', target, '--decrypt', file], { input: passphrase });
}

export const remove = (file) => rm(file, { force: true });
