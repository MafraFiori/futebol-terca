// Modo manutenção (issue #37; seção 9.5): com MAINTENANCE=true, o start sobe só
// este servidor, sem CAP e sem tocar no banco. A renovação depende disso: nada
// pode gravar enquanto os dados são copiados, e o banco fica fora do ar no meio.
import { createServer } from 'node:http';

const TEXT = 'Estamos em manutenção. Volte em alguns minutos: seus dados estão guardados.';

const PAGE = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60"><title>Em manutenção</title>
<style>body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f6f7;color:#1d2d3e}
main{padding:2rem;max-width:26rem;text-align:center}h1{font-size:1.5rem}</style></head>
<body><main><h1>Já voltamos</h1><p>${TEXT}</p><p>Esta página atualiza sozinha.</p></main></body></html>`;

export const isMaintenance = (value = process.env.MAINTENANCE) => value === 'true';

export function createMaintenanceServer() {
  return createServer((req, res) => {
    const headers = { 'Cache-Control': 'no-store' };
    // O Render só troca a versão no ar se o health check passar.
    if (req.url.split('?')[0] === '/health') {
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'maintenance' }));
    }
    const html = (req.headers.accept ?? '').includes('text/html');
    res.writeHead(503, { ...headers, 'Retry-After': '300', 'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json' });
    res.end(html ? PAGE : JSON.stringify({ error: { code: '503', message: TEXT } }));
  });
}
