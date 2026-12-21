// Retorno dos jogadores sobre o app (issue #38): guarda a mensagem com a tela e o
// aparelho, e avisa os admins. Aparece no painel até alguém marcar como resolvida.
import cds from '@sap/cds';
import { notify } from './notify.js';

const { SELECT, INSERT } = cds.ql;
const MAX_PER_DAY = 10;

export async function sendFeedback(req) {
  const text = String(req.data.text ?? '').trim();
  if (!text) return req.reject(400, 'Escreva a mensagem', 'text');
  if (text.length > 1000) return req.reject(400, 'A mensagem pode ter até 1000 caracteres', 'text');
  const since = new Date(Date.now() - 86400_000).toISOString();
  const { n } = await SELECT.one.from('futebol.Feedbacks').columns('count(1) as n').where({ player_ID: req.user.id, createdAt: { '>': since } });
  if (Number(n) >= MAX_PER_DAY) return req.reject(429, 'Você já enviou várias mensagens hoje. Tente de novo amanhã');

  await INSERT.into('futebol.Feedbacks').entries({
    player_ID: req.user.id,
    text,
    screen: String(req.data.screen ?? '').slice(0, 100) || null,
    device: String(req.http?.req?.headers['user-agent'] ?? '').slice(0, 200) || null,
  });
  const player = await SELECT.one.from('futebol.Players').columns('fullName', 'nickname').where({ ID: req.user.id });
  const name = player?.nickname || player?.fullName || 'Jogador';
  const admins = await SELECT.from('futebol.Players').columns('ID').where({ isAdmin: true, status: 'ACTIVE' });
  await notify(admins.map((a) => a.ID), 'FEEDBACK', {
    title: `${name} escreveu sobre o app`,
    text,
    link: '/admin/#/',
    vars: { quem: name, motivo: text },
  });
}
