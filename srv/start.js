// Comando de start em produção (issue #10; render.yaml): npm run start:prod.
//
// 1. Converte DATABASE_URL (Render) nas credenciais do CAP, via CDS_CONFIG.
//    Precisa ser aqui, antes dos processos do CAP: o cds-deploy não carrega o
//    server.js, então um parse lá só valeria para o cds-serve.
// 2. Deploy do schema: cria ou evolui as tabelas (schema_evolution: auto no
//    package.json). Feito aqui com cds.deploy(), e NÃO com o binário cds-deploy:
//    ele imprime a configuração do banco com a senha (console.debug), e o log do
//    Render fica guardado.
// 3. cds-serve: sobe o servidor. Sinais (SIGTERM do Render ao parar) são repassados.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { credentialsFromUrl } from './lib/database-url.js';
import { createMaintenanceServer, isMaintenance } from './lib/maintenance.js';

// Renovação do banco (#37): só a página de manutenção, sem CAP e sem banco. Fica
// parado aqui até o Render mandar o SIGTERM, no próximo deploy.
if (isMaintenance()) {
  const server = createMaintenanceServer().listen(process.env.PORT || 4004, () => console.log('[start] MODO MANUTENÇÃO'));
  await new Promise((resolve) => process.on('SIGTERM', resolve).on('SIGINT', resolve));
  server.close();
  process.exit(0);
}

const root = join(import.meta.dirname, '..');
const bin = (name) => join(root, 'node_modules', '.bin', name);

if (process.env.DATABASE_URL) {
  const config = JSON.parse(process.env.CDS_CONFIG || '{}');
  config.requires ??= {};
  config.requires.db = { ...config.requires.db, credentials: credentialsFromUrl(process.env.DATABASE_URL) };
  process.env.CDS_CONFIG = JSON.stringify(config);
} else {
  console.warn('[start] DATABASE_URL não definida: usando as credenciais da configuração do CAP');
}

function run(command) {
  return new Promise((resolve) => {
    const child = spawn(bin(command), { cwd: root, stdio: 'inherit', env: process.env });
    const forward = (signal) => child.kill(signal);
    process.on('SIGTERM', forward).on('SIGINT', forward);
    child.on('exit', (code, signal) => {
      process.off('SIGTERM', forward).off('SIGINT', forward);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

// Import só agora: o cds lê a configuração (CDS_CONFIG) na primeira vez que é carregado.
const { default: cds } = await import('@sap/cds');
try {
  await cds.plugins;
  const db = await cds.connect.to('db');
  await cds.deploy('*').to(db);
  await db.disconnect?.();
  console.log('[start] schema do banco atualizado');
} catch (err) {
  console.error('[start] deploy do schema falhou; o servidor não vai subir:', err.message);
  process.exit(1);
}
process.exit(await run('cds-serve'));
