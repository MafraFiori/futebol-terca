// Anotações da Central de Configurações → Notificações (issue #23; seção 7.0):
// matriz tipo de aviso x canal e modelos de e-mail.
using { AdminService } from '../admin-service';

annotate AdminService.NotificationRules with @(
    UI.LineItem: [
        { Value: notificationType },
        { Value: inApp },
        { Value: email },
    ],
) {
    notificationType      @title: 'Aviso'  @readonly  @Common: { Text: notificationType_text, TextArrangement: #TextOnly };
    notificationType_text @UI.Hidden;
    inApp                 @title: 'No app';
    email                 @title: 'Por e-mail';
}

annotate AdminService.EmailTemplates with @(
    UI.LineItem: [
        { Value: templateType },
        { Value: subject },
        { Value: modifiedAt },
    ],
) {
    templateType      @title: 'Aviso'  @readonly  @Common: { Text: templateType_text, TextArrangement: #TextOnly };
    templateType_text @UI.Hidden;
    subject           @title: 'Assunto';
    body              @title: 'Texto'  @UI.MultiLineText;
    buttonText        @title: 'Texto do botão';
    modifiedAt        @title: 'Alterado em';
}
