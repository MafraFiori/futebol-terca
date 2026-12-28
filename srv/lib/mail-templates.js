// Modelos de e-mail (issue #7; modelos editáveis na #23, seção 3.3).
//
// Cada tipo de aviso tem um modelo em EmailTemplates (assunto, corpo e texto do
// botão) que o admin pode mudar. O corpo é texto simples com variáveis
// {{nome}}, {{data}}...: o admin não mexe em HTML, e o layout (cores, botão,
// estilos inline) fica aqui. Os padrões abaixo viram o seed e são a reserva se
// a linha do banco sumir.
import cds from '@sap/cds';
import { currentGroup } from './group-scope.js';

const { SELECT } = cds.ql;

// Reserva quando quem chama não informa o grupo: o nome do app (APP_BRAND, branding.js).
const DEFAULT_GROUP = 'Dez ou Dois';
export const TEMPLATES = 'futebol.EmailTemplates';

/** Variáveis aceitas nos modelos, com o que cada uma traz (ajuda na tela do admin). */
export const VARIABLES = {
  nome: 'apelido (ou nome) de quem recebe',
  grupo: 'nome do grupo',
  titulo: 'evento ou cobrança',
  data: 'data e hora do evento, ou o vencimento',
  local: 'local do evento',
  prazo: 'prazo para responder ou votar',
  valor: 'valor em R$',
  motivo: 'motivo do cancelamento ou da rejeição, ou o que mudou no gol',
  quem: 'quem informou o pagamento ou lançou o gol',
  validade: 'validade do link (convite e senha)',
  link: 'endereço do botão',
};

const P = (...paragraphs) => paragraphs.join('\n\n');

/** Modelos padrão: seed do EmailTemplates e reserva do envio. */
export const DEFAULT_TEMPLATES = {
  INVITATION: {
    subject: 'Convite para o {{grupo}}',
    buttonText: 'Criar minha senha',
    body: P(
      'Olá, {{nome}}!',
      'Você foi convidado para o app do {{grupo}}. Por ele você confirma presença nos jogos e churrascos, paga com PIX e avalia os colegas depois do jogo.',
      'Para entrar, crie sua senha no botão abaixo. O convite vale por {{validade}}.',
      'Se não reconhece este convite, ignore este e-mail.',
    ),
  },
  PASSWORD_RESET: {
    subject: 'Redefinição de senha — {{grupo}}',
    buttonText: 'Redefinir senha',
    body: P(
      'Olá, {{nome}}!',
      'Recebemos um pedido para redefinir a sua senha. Para escolher uma nova, use o botão abaixo.',
      'O link vale por {{validade}} e só pode ser usado uma vez. Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.',
    ),
  },
  NEW_EVENT: {
    subject: 'Novo evento: {{titulo}}',
    buttonText: 'Responder no app',
    body: P('Olá, {{nome}}!', '{{titulo}} foi marcado para {{data}}.', 'Local: {{local}}', 'Responda até {{prazo}} se você vai ou não.'),
  },
  CONFIRMATION_REMINDER: {
    subject: 'Falta você responder: {{titulo}}',
    buttonText: 'Responder agora',
    body: P('Olá, {{nome}}!', 'Você ainda não disse se vai em {{titulo}} ({{data}}).', 'O prazo para responder termina em {{prazo}}.'),
  },
  PROMOTED_FROM_WAITLIST: {
    subject: 'Abriu vaga: {{titulo}}',
    buttonText: 'Ver o evento',
    body: P(
      'Olá, {{nome}}!',
      'Você saiu da lista de espera e está confirmado em {{titulo}}, {{data}}.',
      'Local: {{local}}',
      'Se não puder ir, avise no app para liberar a vaga.',
    ),
  },
  EVENT_CANCELLED: {
    subject: 'Cancelado: {{titulo}}',
    buttonText: 'Ver no app',
    body: P('Olá, {{nome}}!', 'O evento {{titulo}} de {{data}} foi cancelado.', 'Motivo: {{motivo}}'),
  },
  CHARGE: {
    subject: 'Nova cobrança: {{titulo}}',
    buttonText: 'Pagar com PIX',
    body: P(
      'Olá, {{nome}}!',
      'Saiu uma cobrança para você: {{titulo}}, de {{valor}}, com vencimento em {{data}}.',
      'Pague com PIX pelo app: o código copia e cola e o QR Code já estão lá.',
    ),
  },
  PAYMENT_REPORTED: {
    subject: 'Pagamento para conferir: {{quem}}',
    buttonText: 'Conferir',
    body: P('Olá, {{nome}}!', '{{quem}} informou o pagamento de {{titulo}} ({{valor}}).', 'Confira o comprovante e aprove ou rejeite.'),
  },
  PAYMENT_APPROVED: {
    subject: 'Pagamento aprovado: {{titulo}}',
    buttonText: 'Ver no app',
    body: P('Olá, {{nome}}!', 'Seu pagamento de {{titulo}} ({{valor}}) foi aprovado. Obrigado!'),
  },
  PAYMENT_REJECTED: {
    subject: 'Pagamento rejeitado: {{titulo}}',
    buttonText: 'Ver a cobrança',
    body: P(
      'Olá, {{nome}}!',
      'O pagamento de {{titulo}} ({{valor}}) foi rejeitado.',
      'Motivo: {{motivo}}',
      'Confira os dados e envie o comprovante de novo.',
    ),
  },
  CHARGE_CANCELLED: {
    subject: 'Cobrança cancelada: {{titulo}}',
    buttonText: 'Ver no app',
    body: P('Olá, {{nome}}!', 'A cobrança {{titulo}} ({{valor}}) foi cancelada: não precisa pagar.', 'Motivo: {{motivo}}'),
  },
  ABSENCE: {
    subject: 'Falta registrada: {{titulo}}',
    buttonText: 'Ver no app',
    body: P('Olá, {{nome}}!', 'Uma falta sua foi registrada em {{titulo}} ({{data}}).', '{{motivo}}', 'Se foi engano, fale com o organizador.'),
  },
  PAYMENT_REMINDER: {
    subject: 'Lembrete de pagamento: {{titulo}}',
    buttonText: 'Pagar com PIX',
    body: P('Olá, {{nome}}!', '{{motivo}}', 'Total em aberto: {{valor}}.', 'Se já pagou, informe o pagamento no app e envie o comprovante.'),
  },
  DB_EXPIRING: {
    subject: 'O banco do {{grupo}} expira em {{validade}}',
    buttonText: 'Abrir o painel',
    body: P(
      'Olá, {{nome}}!',
      'O banco de dados gratuito do app expira em {{validade}}, no dia {{data}}. Depois disso o app para de funcionar, e os dados podem ser apagados.',
      'Faça a renovação antes: o passo a passo está no README do projeto, em "Renovação do banco".',
    ),
  },
  FEEDBACK: {
    subject: 'Retorno sobre o app: {{quem}}',
    buttonText: 'Abrir o painel',
    body: P('Olá, {{nome}}!', '{{quem}} escreveu sobre o app:', '{{motivo}}'),
  },
  VOTING_OPEN: {
    subject: 'Votação aberta: {{titulo}}',
    buttonText: 'Votar agora',
    body: P(
      'Olá, {{nome}}!',
      'Já dá para avaliar quem jogou com você em {{titulo}} ({{data}}).',
      'A votação vale até {{prazo}}. É rápido: estrelas para cada um e o craque do jogo.',
    ),
  },
  TEAMS_PUBLISHED: {
    subject: 'Times de hoje: {{titulo}}',
    buttonText: 'Ver os times',
    body: P('Olá, {{nome}}!', 'Saíram os times de {{titulo}} ({{data}}). Você está no {{time}}.'),
  },
  ASSIST_CREDITED: {
    subject: 'Assistência para você: {{titulo}}',
    buttonText: 'Ver os gols',
    body: P('Olá, {{nome}}!', '{{quem}} registrou uma assistência sua em {{titulo}} ({{data}}).', 'Se não foi você, conteste no app.'),
  },
  GOAL_REVIEW: {
    subject: 'Gol para conferir: {{titulo}}',
    buttonText: 'Conferir',
    body: P('Olá, {{nome}}!', '{{motivo}}', 'Abra o app para validar, corrigir ou rejeitar.'),
  },
  GOAL_UPDATED: {
    subject: 'Mudança em gol seu: {{titulo}}',
    buttonText: 'Ver os gols',
    body: P('Olá, {{nome}}!', '{{motivo}}'),
  },
};

// Dados de exemplo para o e-mail de teste do admin.
export const SAMPLE_VARS = {
  nome: 'Rafa',
  titulo: 'Jogo de terça',
  data: 'ter 15/12 às 20:00',
  local: 'Arena Society',
  prazo: '15/12 12:00',
  valor: 'R$ 80,00',
  motivo: 'exemplo de motivo',
  quem: 'Bia',
  validade: '7 dias',
};

const VARIABLE = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

/** Variáveis usadas no texto que não existem (para recusar ao salvar o modelo). */
export function unknownVariables(text = '') {
  return [...new Set([...String(text).matchAll(VARIABLE)].map((m) => m[1]))].filter((name) => !(name in VARIABLES));
}

/** Escapa texto que vai dentro do HTML (nome digitado pelo admin, por exemplo). */
export function escapeHtml(text = '') {
  return String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

const fill = (text, vars, transform = (v) => v) =>
  String(text).replace(VARIABLE, (_m, name) => transform(vars[name] == null ? '' : String(vars[name])));

// Layout comum: estilos inline, porque muitos clientes de e-mail ignoram <style>.
function layout({ groupName, title, paragraphs, button, footer }) {
  const p = (text) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#1d2d3e">${text}</p>`;
  const action = button
    ? `<p style="margin:24px 0;text-align:center"><a href="${escapeHtml(button.href)}" style="display:inline-block;background:#1B8A3A;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:bold">${escapeHtml(button.text)}</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#556b82">Se o botão não funcionar, copie e cole este endereço no navegador:<br><span style="word-break:break-all">${escapeHtml(button.href)}</span></p>`
    : '';
  return `<!DOCTYPE html>
<html lang="pt-BR"><body style="margin:0;padding:24px;background:#f5f6f7;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px">
<tr><td style="background:#1B8A3A;color:#ffffff;padding:20px 24px;border-radius:12px 12px 0 0;font-size:18px;font-weight:bold">⚽ ${escapeHtml(groupName)}</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 16px;font-size:20px;color:#1d2d3e">${escapeHtml(title)}</h1>
${paragraphs.map(p).join('\n')}
${action}
${footer ? `<p style="margin:16px 0 0;font-size:13px;color:#556b82">${escapeHtml(footer)}</p>` : ''}
</td></tr></table></body></html>`;
}

/**
 * Monta o e-mail de um modelo. Parágrafo que só tinha variáveis vazias some
 * (ex.: "Motivo: {{motivo}}" sem motivo), para não sobrar "Motivo: ".
 * @param template { subject, body, buttonText }
 * @param vars valores das variáveis; link = endereço do botão (sem link, sem botão)
 * @returns {{ subject: string, html: string }}
 */
export function render(template, vars = {}, { footer } = {}) {
  const values = { grupo: DEFAULT_GROUP, ...vars };
  const subject = fill(template.subject, values).replace(/\s+/g, ' ').trim().slice(0, 150);
  const paragraphs = String(template.body ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter((block) => {
      if (!block) return false;
      const used = [...block.matchAll(VARIABLE)].map((m) => m[1]);
      return !used.length || used.some((name) => values[name] != null && String(values[name]).trim() !== '');
    })
    .map((block) => fill(escapeHtml(block), values, escapeHtml).replace(/\r?\n/g, '<br>'));
  const button = values.link && template.buttonText ? { href: values.link, text: fill(template.buttonText, values) } : null;
  return { subject, html: layout({ groupName: values.grupo, title: subject, paragraphs, button, footer }) };
}

/** Modelo do banco (o que o admin editou) ou o padrão, se a linha não existir. */
export async function loadTemplate(type) {
  if (!cds.db) return DEFAULT_TEMPLATES[type]; // sem banco (testes do mailer, scripts)
  // E-mail da conta, fora de um grupo (senha, confirmação de e-mail): o modelo do app (#50).
  if (!currentGroup()) return DEFAULT_TEMPLATES[type];
  const row = await SELECT.one.from(TEMPLATES).columns('subject', 'body', 'buttonText').where({ templateType: type });
  return row ?? DEFAULT_TEMPLATES[type];
}

/** Convite para um jogador novo definir a senha (#6, #13). */
export async function invitation({ name, link, days, groupName = DEFAULT_GROUP }) {
  const validade = `${days} ${days === 1 ? 'dia' : 'dias'}`;
  return render(await loadTemplate('INVITATION'), { nome: name, link, validade, grupo: groupName });
}

// E-mails só da conta (#50): não são de um grupo, então não ficam em
// EmailTemplates (que é por grupo e editável pelo admin) e não têm regra de aviso.
export const ACCOUNT_TEMPLATES = {
  EMAIL_VERIFICATION: {
    subject: 'Confirme o seu e-mail — {{grupo}}',
    buttonText: 'Confirmar e-mail',
    body: P(
      'Olá, {{nome}}!',
      'Falta pouco para a sua conta no app {{grupo}} ficar pronta. Confirme o seu e-mail no botão abaixo.',
      'O link vale por {{validade}}. Se não foi você que se cadastrou, ignore este e-mail: sem a confirmação, a conta não é criada.',
    ),
  },
  // Troca de e-mail pelo perfil (#55): vai para o e-mail novo.
  EMAIL_CHANGE: {
    subject: 'Confirme o seu novo e-mail — {{grupo}}',
    buttonText: 'Confirmar novo e-mail',
    body: P(
      'Olá, {{nome}}!',
      'Você pediu para trocar o e-mail da sua conta no app {{grupo}} para este. Confirme no botão abaixo: até lá, o e-mail antigo continua valendo.',
      'O link vale por {{validade}}. Se não foi você, ignore este e-mail.',
    ),
  },
  // Aviso de que os dados da conta mudaram (#55): vai para o e-mail da conta
  // (o antigo, na troca de e-mail), para a pessoa saber se não foi ela.
  ACCOUNT_CHANGED: {
    subject: 'Os dados da sua conta mudaram — {{grupo}}',
    body: P(
      'Olá, {{nome}}!',
      'Mudou na sua conta do app {{grupo}}: {{mudanca}}.',
      'Se não foi você, troque a senha pelo "Esqueci a senha" e avise o administrador do seu grupo.',
    ),
  },
};

/** Link de confirmação do e-mail de quem se cadastrou (#50). */
export function emailVerification({ name, link, hours, groupName = DEFAULT_GROUP }) {
  return render(ACCOUNT_TEMPLATES.EMAIL_VERIFICATION, { nome: name, link, validade: `${hours} horas`, grupo: groupName });
}

/** Link para confirmar o e-mail novo (#55). */
export function emailChange({ name, link, hours, groupName = DEFAULT_GROUP }) {
  return render(ACCOUNT_TEMPLATES.EMAIL_CHANGE, { nome: name, link, validade: `${hours} horas`, grupo: groupName });
}

/** Aviso de mudança nos dados da conta (#55). */
export function accountChanged({ name, change, groupName = DEFAULT_GROUP }) {
  return render(ACCOUNT_TEMPLATES.ACCOUNT_CHANGED, { nome: name, mudanca: change, grupo: groupName });
}

/** Link de redefinição de senha pedido em "Esqueci a senha" (#6). */
export async function passwordReset({ name, link, minutes, groupName = DEFAULT_GROUP }) {
  return render(await loadTemplate('PASSWORD_RESET'), { nome: name, link, validade: `${minutes} minutos`, grupo: groupName });
}
