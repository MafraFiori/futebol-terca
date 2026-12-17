// Backup e renovação do banco do Render (issue #37). Uso, pelos workflows
// backup.yml e rotate-db.yml ou à mão (README, "Backup e renovação do banco"):
//   node scripts/render-db.js backup  <saida.dump.gpg>
//   node scripts/render-db.js prepare <saida.dump.gpg>
//   node scripts/render-db.js swap
//   node scripts/render-db.js resume
//   node scripts/render-db.js restore <arquivo.dump.gpg>
// Precisa de Docker, gpg, RENDER_API_KEY e BACKUP_PASSPHRASE.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as pg from './lib/pg-tools.js';
import { renderApi } from './lib/render-api.js';
import * as db from './lib/rotate.js';

const { env } = process;
const [command, file] = process.argv.slice(2);
const work = env.RUNNER_TEMP || tmpdir();
const stateFile = join(work, 'futebol-rotate-state.json');
const dump = join(work, 'futebol-rotate.dump');
const databaseName = env.RENDER_DATABASE || 'futebol-db';
const serviceName = env.RENDER_SERVICE || 'futebol-terca';
const passphrase = env.BACKUP_PASSPHRASE;

const log = (message) => console.log(`[banco] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const saveState = (state) => writeFile(stateFile, JSON.stringify(state), { mode: 0o600 });
const loadState = () => readFile(stateFile, 'utf8').then(JSON.parse, () => null);

// O log do Actions é público: senha e endereço do banco aparecem como ***.
function withMask(api) {
  if (!env.GITHUB_ACTIONS) return api;
  const connection = async (id) => {
    const info = await api.connection(id);
    for (const value of [info.password, new URL(info.externalConnectionString).hostname, new URL(info.internalConnectionString).hostname]) {
      if (value) console.log(`::add-mask::${value}`);
    }
    return info;
  };
  return { ...api, connection };
}

async function main() {
  if (['backup', 'prepare', 'restore'].includes(command) && !file) throw new Error(`Uso: node scripts/render-db.js ${command} <arquivo.dump.gpg>`);
  const poll = env.RENDER_POLL_MS && { pollMs: Number(env.RENDER_POLL_MS) };
  const api = withMask(renderApi({ key: env.RENDER_API_KEY, ...(env.RENDER_API_URL && { base: env.RENDER_API_URL }), ...poll }));
  const ctx = { api, pg, log, sleep };
  switch (command) {
    case 'backup':
      return db.backup(ctx, { databaseName, file, passphrase });
    case 'prepare': {
      const settle = env.ROTATE_SETTLE_MS && { settleMs: Number(env.ROTATE_SETTLE_MS) };
      const state = await db.prepare(ctx, { databaseName, serviceName, dump, file, passphrase, scheduled: env.GITHUB_EVENT_NAME === 'schedule', saveState, ...settle });
      if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `due=${!!state}\n`);
      return;
    }
    case 'swap':
      await db.swap(ctx, { databaseName, dump, state: await loadState(), saveState });
      return pg.remove(dump);
    case 'resume':
      return db.resume(ctx, { state: await loadState(), saveState });
    case 'restore':
      return db.restoreBackup(ctx, {
        databaseName, serviceName, file, passphrase,
        // Só usado se o banco não existir mais. ipAllowList: o acesso externo usado aqui.
        ownerTemplate: { version: env.PG_VERSION || '18', region: 'virginia', ipAllowList: [{ cidrBlock: '0.0.0.0/0', description: 'todos' }] },
      });
    default:
      throw new Error('Comandos: backup, prepare, swap, resume, restore');
  }
}

main().catch((err) => {
  console.error(`[banco] ERRO: ${err.message}`);
  process.exitCode = 1;
});
