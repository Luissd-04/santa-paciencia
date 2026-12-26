// Modelos por omissão nas outras línguas do hóspede, por código de língua. O
// desenho (blocos e a sua ordem) é sempre o de emailTemplateDefaults.js: aqui
// está só o texto, com o português como chave. Tratamento formal. Uma língua
// nova: um código em cada linha e a entrada em services/guestLanguage.js.
// Não se grava nas organizações (ver templateContent em emailService.js).
const { TEMPLATES } = require('./emailTemplateDefaults');

const TEXT = {
  // Assuntos
  'A sua reserva foi alterada': {
    en: 'Your booking has been changed',
    es: 'Su reserva ha sido modificada',
    fr: 'Votre réservation a été modifiée',
    de: 'Ihre Buchung wurde geändert',
  },
  'Boas-vindas a {{alojamento}}, {{primeiro_nome}}': {
    en: 'Welcome to {{alojamento}}, {{primeiro_nome}}',
    es: '{{primeiro_nome}}, le damos la bienvenida a {{alojamento}}',
    fr: 'Bienvenue à {{alojamento}}, {{primeiro_nome}}',
    de: 'Willkommen in {{alojamento}}, {{primeiro_nome}}',
  },
  'Complete o seu pré-check-in': {
    en: 'Complete your online check-in',
    es: 'Complete su check-in online',
    fr: 'Remplissez votre enregistrement en ligne',
    de: 'Füllen Sie Ihren Online-Check-in aus',
  },
  'A sua reserva': {
    en: 'Your booking',
    es: 'Su reserva',
    fr: 'Votre réservation',
    de: 'Ihre Buchung',
  },
  'Tudo para a sua chegada': {
    en: 'Everything for your arrival',
    es: 'Todo para su llegada',
    fr: 'Tout pour votre arrivée',
    de: 'Alles für Ihre Anreise',
  },
  'Lembrete de check-out': {
    en: 'Check-out reminder',
    es: 'Recordatorio de salida',
    fr: 'Rappel de départ',
    de: 'Erinnerung an die Abreise',
  },
  'Pagamento do restante — Reserva {{referencia}}': {
    en: 'Balance payment — Booking {{referencia}}',
    es: 'Pago del resto — Reserva {{referencia}}',
    fr: 'Paiement du solde — Réservation {{referencia}}',
    de: 'Restzahlung — Buchung {{referencia}}',
  },
  'Reserva cancelada': {
    en: 'Booking cancelled',
    es: 'Reserva cancelada',
    fr: 'Réservation annulée',
    de: 'Buchung storniert',
  },
  'Obrigado pela sua visita': {
    en: 'Thank you for your stay',
    es: 'Gracias por su visita',
    fr: 'Merci de votre visite',
    de: 'Vielen Dank für Ihren Besuch',
  },
  // Parágrafos
  'Olá <strong>{{primeiro_nome}}</strong>,': {
    en: 'Hello <strong>{{primeiro_nome}}</strong>,',
    es: 'Hola, <strong>{{primeiro_nome}}</strong>:',
    fr: 'Bonjour <strong>{{primeiro_nome}}</strong>,',
    de: 'Guten Tag <strong>{{primeiro_nome}}</strong>,',
  },
  'Esperamos que a viagem tenha corrido bem. Fica aqui o que pode precisar durante a estadia em {{localidade}}.': {
    en: 'We hope you had a good journey. Here is what you may need during your stay in {{localidade}}.',
    es: 'Esperamos que haya tenido un buen viaje. Aquí tiene lo que puede necesitar durante su estancia en {{localidade}}.',
    fr: 'Nous espérons que vous avez fait bon voyage. Voici ce dont vous pourriez avoir besoin pendant votre séjour à {{localidade}}.',
    de: 'Wir hoffen, Sie hatten eine gute Reise. Hier finden Sie alles, was Sie während Ihres Aufenthalts in {{localidade}} brauchen könnten.',
  },
  'Para termos tudo pronto à sua chegada, precisamos de alguns dados.': {
    en: 'To have everything ready for your arrival, we need a few details from you.',
    es: 'Para tenerlo todo listo a su llegada, necesitamos algunos datos.',
    fr: 'Pour que tout soit prêt à votre arrivée, nous avons besoin de quelques informations.',
    de: 'Damit bei Ihrer Ankunft alles bereit ist, benötigen wir einige Angaben von Ihnen.',
  },
  'Na página da sua reserva (<strong>{{alojamento}}</strong>) encontra os detalhes da estadia, os pagamentos e o pré-check-in, sempre atualizados.': {
    en: 'On your booking page (<strong>{{alojamento}}</strong>) you will find the details of your stay, your payments and online check-in, always up to date.',
    es: 'En la página de su reserva (<strong>{{alojamento}}</strong>) encontrará los detalles de la estancia, los pagos y el check-in online, siempre actualizados.',
    fr: 'Sur la page de votre réservation (<strong>{{alojamento}}</strong>), vous trouverez les détails du séjour, les paiements et l’enregistrement en ligne, toujours à jour.',
    de: 'Auf Ihrer Buchungsseite (<strong>{{alojamento}}</strong>) finden Sie die Details Ihres Aufenthalts, die Zahlungen und den Online-Check-in, immer auf dem neuesten Stand.',
  },
  'Guarde este email: tem tudo o que precisa para a estadia.': {
    en: 'Keep this email: it has everything you need for your stay.',
    es: 'Guarde este correo: tiene todo lo que necesita para su estancia.',
    fr: 'Conservez cet e-mail : il contient tout ce dont vous avez besoin pour votre séjour.',
    de: 'Bewahren Sie diese E-Mail auf: Sie enthält alles, was Sie für Ihren Aufenthalt brauchen.',
  },
  'Esperamos que esteja a gostar. Antes de sair:': {
    en: 'We hope you are enjoying your stay. Before you leave:',
    es: 'Esperamos que esté disfrutando de su estancia. Antes de salir:',
    fr: 'Nous espérons que votre séjour vous plaît. Avant de partir :',
    de: 'Wir hoffen, Sie genießen Ihren Aufenthalt. Bevor Sie abreisen:',
  },
  'Falta concluir o pagamento da sua reserva (<strong>{{alojamento}}</strong>).': {
    en: 'The balance for your booking (<strong>{{alojamento}}</strong>) is still to be paid.',
    es: 'Queda por completar el pago de su reserva (<strong>{{alojamento}}</strong>).',
    fr: 'Il reste à régler le solde de votre réservation (<strong>{{alojamento}}</strong>).',
    de: 'Für Ihre Buchung (<strong>{{alojamento}}</strong>) ist noch der Restbetrag offen.',
  },
  'Pagou por cartão e não ficou concluído? O banco pode pedir uma nova autorização: volte a carregar no botão.': {
    en: 'Did you pay by card and it did not go through? Your bank may ask for a new authorisation: press the button again.',
    es: '¿Pagó con tarjeta y no se completó? Es posible que su banco pida una nueva autorización: vuelva a pulsar el botón.',
    fr: 'Vous avez payé par carte et le paiement n’a pas abouti ? Votre banque peut demander une nouvelle autorisation : appuyez à nouveau sur le bouton.',
    de: 'Sie haben mit Karte bezahlt und die Zahlung wurde nicht abgeschlossen? Ihre Bank verlangt möglicherweise eine neue Freigabe: Klicken Sie erneut auf die Schaltfläche.',
  },
  'A sua reserva (<strong>{{alojamento}}</strong>, {{datas_curtas}}) foi cancelada. Este é o resumo do reembolso, segundo a política aceite na reserva:': {
    en: 'Your booking (<strong>{{alojamento}}</strong>, {{datas_curtas}}) has been cancelled. This is your refund summary, according to the policy you accepted when booking:',
    es: 'Su reserva (<strong>{{alojamento}}</strong>, {{datas_curtas}}) ha sido cancelada. Este es el resumen del reembolso, según la política aceptada al reservar:',
    fr: 'Votre réservation (<strong>{{alojamento}}</strong>, {{datas_curtas}}) a été annulée. Voici le récapitulatif du remboursement, selon les conditions acceptées lors de la réservation :',
    de: 'Ihre Buchung (<strong>{{alojamento}}</strong>, {{datas_curtas}}) wurde storniert. Hier ist die Übersicht Ihrer Erstattung gemäß den bei der Buchung akzeptierten Bedingungen:',
  },
  'Se houver valor a devolver, vai para o cartão que usou no pagamento e costuma aparecer em 5 a 10 dias úteis, conforme o banco.': {
    en: 'If there is an amount to refund, it goes back to the card you paid with and usually appears within 5 to 10 working days, depending on your bank.',
    es: 'Si hay un importe que devolver, se abonará en la tarjeta con la que pagó y suele aparecer en un plazo de 5 a 10 días hábiles, según el banco.',
    fr: 'S’il y a un montant à rembourser, il sera versé sur la carte utilisée pour le paiement et apparaît généralement sous 5 à 10 jours ouvrés, selon la banque.',
    de: 'Falls ein Betrag erstattet wird, geht er auf die Karte zurück, mit der Sie bezahlt haben, und erscheint je nach Bank meist innerhalb von 5 bis 10 Werktagen.',
  },
  'Foi um gosto receber a sua visita ao alojamento <strong>{{alojamento}}</strong>. Se tiver um minuto, a sua avaliação ajuda outras pessoas a escolher e ajuda-nos a melhorar.': {
    en: 'It was a pleasure to host you at <strong>{{alojamento}}</strong>. If you have a minute, your review helps other people choose and helps us improve.',
    es: 'Ha sido un placer recibirle en <strong>{{alojamento}}</strong>. Si tiene un minuto, su reseña ayuda a otras personas a elegir y a nosotros a mejorar.',
    fr: 'Ce fut un plaisir de vous accueillir à <strong>{{alojamento}}</strong>. Si vous avez une minute, votre avis aide d’autres personnes à choisir et nous aide à nous améliorer.',
    de: 'Es war uns eine Freude, Sie in <strong>{{alojamento}}</strong> zu empfangen. Wenn Sie eine Minute Zeit haben: Ihre Bewertung hilft anderen bei der Auswahl und uns, besser zu werden.',
  },
};

// Só blocos e variáveis («{{titulo_estado}} — {{alojamento}}»): nada a traduzir.
const hasWords = text => /\p{L}/u.test(text.replace(/\{\{\w+\}\}/g, ''));
function translate(text, lang) {
  if (!hasWords(text)) return text;
  // Assuntos «Texto — {{alojamento}}»: traduz-se o texto.
  const [, phrase, tail] = TEXT[text] ? [null, text, ''] : text.match(/^(.*?)( — \{\{alojamento\}\})$/) || [null, text, ''];
  const found = TEXT[phrase]?.[lang];
  if (!found) throw new Error(`Modelo de email sem tradução (${lang}): ${text}`);
  return found + tail;
}

const templatesIn = lang => Object.fromEntries(Object.entries(TEMPLATES).map(([slug, { subject, body }]) => [slug, {
  subject: translate(subject, lang),
  body: body.replace(/(<p [^>]*>)([\s\S]*?)(<\/p>)/g, (_, open, text, close) => open + translate(text, lang) + close),
}]));

module.exports = { en: templatesIn('en'), es: templatesIn('es'), fr: templatesIn('fr'), de: templatesIn('de') };
