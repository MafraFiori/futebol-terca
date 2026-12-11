// Modelos fixos de e-mail (issue #7): convite e redefinição de senha.
// Os modelos editáveis pela Central de Configurações (EmailTemplates) entram na #23.
// Cada função devolve { subject, html }, pronto para mailer.send({ to, ...modelo }).

const DEFAULT_GROUP = 'Futebol de Terça';

/** Escapa texto que vai dentro do HTML (nome digitado pelo admin, por exemplo). */
export function escapeHtml(text = '') {
  return String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

// Layout comum: estilos inline, porque muitos clientes de e-mail ignoram <style>.
function layout({ groupName, title, paragraphs, button, footer }) {
  const p = (text) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#1d2d3e">${text}</p>`;
  return `<!DOCTYPE html>
<html lang="pt-BR"><body style="margin:0;padding:24px;background:#f5f6f7;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px">
<tr><td style="background:#1B8A3A;color:#ffffff;padding:20px 24px;border-radius:12px 12px 0 0;font-size:18px;font-weight:bold">⚽ ${escapeHtml(groupName)}</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 16px;font-size:20px;color:#1d2d3e">${title}</h1>
${paragraphs.map(p).join('\n')}
<p style="margin:24px 0;text-align:center"><a href="${escapeHtml(button.href)}" style="display:inline-block;background:#1B8A3A;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:bold">${button.text}</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#556b82">Se o botão não funcionar, copie e cole este endereço no navegador:<br><span style="word-break:break-all">${escapeHtml(button.href)}</span></p>
<p style="margin:16px 0 0;font-size:13px;color:#556b82">${footer}</p>
</td></tr></table></body></html>`;
}

/** Convite para um jogador novo definir a senha (#6, #13). */
export function invitation({ name, link, days, groupName = DEFAULT_GROUP }) {
  return {
    subject: `Convite para o ${groupName}`,
    html: layout({
      groupName,
      title: `Olá, ${escapeHtml(name)}!`,
      paragraphs: [
        `Você foi convidado para o app do <b>${escapeHtml(groupName)}</b>. Por ele você confirma presença nos jogos e churrascos, paga com PIX e avalia os colegas depois do jogo.`,
        'Para entrar, crie sua senha no botão abaixo.',
      ],
      button: { href: link, text: 'Criar minha senha' },
      footer: `O convite vale por ${days} ${days === 1 ? 'dia' : 'dias'}. Se não reconhece este convite, ignore este e-mail.`,
    }),
  };
}

/** Link de redefinição de senha pedido em "Esqueci a senha" (#6). */
export function passwordReset({ name, link, minutes, groupName = DEFAULT_GROUP }) {
  return {
    subject: `Redefinição de senha — ${groupName}`,
    html: layout({
      groupName,
      title: `Olá, ${escapeHtml(name)}!`,
      paragraphs: ['Recebemos um pedido para redefinir a sua senha. Para escolher uma nova, use o botão abaixo.'],
      button: { href: link, text: 'Redefinir senha' },
      footer: `O link vale por ${minutes} minutos e só pode ser usado uma vez. Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.`,
    }),
  };
}
