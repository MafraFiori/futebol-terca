# Piloto com o grupo

Roteiro para lançar o app em ondas (seção 10.3 da [especificação](especificacao.md)). **Meta:** maioria do grupo confirmando pelo app por 2 semanas seguidas.

## Antes de convidar alguém

- [ ] App no ar e login do admin funcionando ([README](../README.md), "Deploy no Render")
- [ ] E-mail de verdade ligado: peça "Esqueci a senha" para você mesmo e veja se chega ("E-mail pela API do Gmail")
- [ ] Chave PIX cadastrada e um PIX de teste lido em dois bancos
- [ ] Jobs e backup rodando ("Jobs de hora em hora" e "Backup e renovação do banco")
- [ ] **Configurações** conferidas: dia, hora e local do jogo, vagas, valor da mensalidade e horário silencioso
- [ ] Jogadores cadastrados, com e-mail conferido

## As três ondas

| Onda | Quem | Quanto tempo | Passa para a próxima quando |
|---|---|---|---|
| 1 | Admins | 1 jogo | Confirmaram, pagaram R$ 1 de teste, sortearam times e votaram sem travar |
| 2 | 4 a 6 jogadores de confiança, com celulares diferentes (iPhone e Android) | 1 ou 2 jogos | Ninguém precisou de ajuda para confirmar e pagar |
| 3 | O grupo inteiro | 2 semanas | Meta atingida |

Na onda 2, mantenha a lista do WhatsApp como segurança. Na onda 3, **pare a lista do WhatsApp**: com as duas, ninguém troca.

Para convidar: **Jogadores → abrir o jogador → Convidar**. O convite vale por tempo limitado; se passar, reenvie no mesmo lugar.

## Mensagens prontas

Troque o que está entre colchetes.

### Onda 2: jogadores de confiança

> Fala, pessoal! Fiz um app para o nosso futebol: confirmar presença, pagar por PIX, ver os times e votar no craque. Antes de abrir para todo mundo, queria a ajuda de vocês.
>
> 1. Vocês vão receber um e-mail de *[e-mail do grupo]* com o assunto "Convite". Se cair no spam, marquem como *não é spam*, senão os próximos avisos também se perdem.
> 2. Criem a senha pelo botão do e-mail.
> 3. Confirmem o jogo de terça pelo app.
>
> Se algo travar ou ficar confuso, toquem na bolinha com as suas iniciais, no canto de cima, e em *Problema ou ideia*. Podem ser chatos, é para isso mesmo.

### Onda 3: grupo inteiro

> ⚽ *A partir de [terça, dd/mm], a lista do futebol é pelo app!*
>
> 👉 [endereço do app]
>
> *Como entrar*
> 1. Procurem o e-mail de *[e-mail do grupo]* com o convite. Não achou? Olhe no *spam* e marque como *não é spam*.
> 2. Criem a senha pelo botão.
> 3. Em *Agenda*, toquem no jogo e em *Confirmar*.
>
> *O que muda*
> ✅ Só conta presença confirmada no app, até [prazo]
> 💰 Mensalidade e diária com PIX copia e cola, e o comprovante vai por lá
> ⭐ Depois do jogo, dá para votar no craque e ver o ranking
>
> Dica: no celular, usem "Adicionar à tela inicial" no navegador para abrir como um aplicativo.
>
> Dúvida ou problema: toquem nas suas iniciais, no canto de cima, e em *Problema ou ideia*, ou falem comigo.

### Lembrete para quem ainda não entrou (no privado)

> Oi, [nome]! Vi que você ainda não entrou no app do futebol. O convite está no seu e-mail ([e-mail]), talvez no spam. Se não achar, me avisa que eu mando de novo. É rapidinho, e a lista de terça agora é só por lá.

## Toda semana

Abra o **Painel** do admin, card **Uso do app**:

| O que olhar | Sinal de alerta | O que fazer |
|---|---|---|
| Responderam no app | Abaixo da metade (fica amarelo) | Lembrete no privado para quem não entrou |
| Pagamentos com comprovante | Muitos sem comprovante | Lembrar no grupo onde anexar |
| Votos | Menos da metade | Comentar o craque da semana no grupo: puxa curiosidade |

O primeiro acesso do dia pode levar 1 minuto se o servidor estiver dormindo. Se reclamarem, ligue o "Manter acordado" do README.

### Registro

| Semana | Responderam no app | Pagamentos (com comprovante) | Votos | Observações |
|---|---|---|---|---|
| | | | | |

## Retorno do grupo

As mensagens de **Problema ou ideia** chegam nas notificações dos admins e no card **Retorno dos jogadores** do Painel, com a tela em que a pessoa estava. O que virar tarefa, abra no GitHub com o modelo "Bug / retorno do grupo" e depois toque em **Resolvido**. O repositório é público: não copie nome nem dados da pessoa para a issue.
