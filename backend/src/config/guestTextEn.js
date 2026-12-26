// Inglês (britânico) do que o servidor escreve ao hóspede. A chave é o texto
// em português que está no código (ver services/guestLanguage.js); os
// marcadores {0}, {1}… são os mesmos nas duas línguas.

// Emails e Stripe.
const TEXT = {
  // Estado da reserva
  'Está tudo pronto para {0}': 'Everything is ready for {0}',
  'A sua reserva está confirmada': 'Your booking is confirmed',
  'A sua reserva está confirmada. Guardámos aqui o essencial.': 'Your booking is confirmed. Here are the essentials.',
  'Pré-reserva': 'Provisional booking',
  'Datas guardadas para si': 'We are holding these dates for you',
  'Guardámos estas datas para si. Falta confirmar a reserva; entramos em contacto com os próximos passos.':
    'We are holding these dates for you. The booking is not confirmed yet; we will be in touch with the next steps.',
  'Pedido de reserva recebido': 'Booking request received',
  'Pedido recebido': 'Request received',
  'Recebemos o seu pedido': 'We have received your request',
  'Vamos confirmar a disponibilidade e responder em breve. Ainda não precisa de pagar nada.':
    'We will check availability and reply soon. You do not need to pay anything yet.',
  'Reserva por confirmar': 'Booking awaiting confirmation',
  'Aguarda o sinal': 'Awaiting deposit',
  'Falta o sinal para confirmar': 'Pay the deposit to confirm',
  'Guardámos as datas. A reserva fica confirmada assim que recebermos o sinal.':
    'We are holding your dates. Your booking will be confirmed as soon as we receive the deposit.',
  'Reserva cancelada': 'Booking cancelled',
  'A sua reserva foi cancelada': 'Your booking has been cancelled',
  'A sua reserva foi cancelada.': 'Your booking has been cancelled.',
  'A sua reserva': 'Your booking',
  'Aqui ficam os detalhes da sua reserva.': 'Here are the details of your booking.',
  'Aguarda o pagamento': 'Awaiting payment',
  'Falta o pagamento para confirmar': 'Pay now to confirm',
  'Guardámos as datas. A reserva fica confirmada assim que recebermos o pagamento.':
    'We are holding your dates. Your booking will be confirmed as soon as we receive your payment.',
  'Reserva confirmada': 'Booking confirmed',

  // Estadia
  'Alojamento': 'Accommodation',
  'Check-in': 'Check-in',
  '{0} às {1}': '{0} at {1}',
  'Check-out': 'Check-out',
  '{0} até às {1}': '{0} by {1}',
  '{0}, até às {1}': '{0}, by {1}',
  '{0}, às {1}': '{0}, at {1}',
  'Noites': 'Nights',
  'Hóspedes': 'Guests',
  'Referência': 'Reference',
  'a partir das {0}': 'from {0}',
  'até às {0}': 'by {0}',
  'noite': 'night',
  'noites': 'nights',
  'hóspede': 'guest',
  'hóspedes': 'guests',
  'Ref. {0}': 'Ref. {0}',
  'Entrada': 'Check-in',
  'Saída': 'Check-out',
  'Datas': 'Dates',

  // Próximos passos
  'Como chegar': 'Getting here',
  'Próximo passo': 'Next step',
  'Complete o pré-check-in: hora de chegada e dados dos hóspedes.': 'Complete your online check-in: arrival time and guest details.',
  'Fazer o pré-check-in': 'Check in online',
  'Pagar a reserva': 'Pay for the booking',
  'Pagar o sinal': 'Pay the deposit',
  'Confirmamos a disponibilidade': 'We check availability',
  'Enviamos o link para pagar a reserva': 'We send you a link to pay for the booking',
  'Enviamos o link para pagar o sinal': 'We send you a link to pay the deposit',
  'Prepara a chegada com o pré-check-in': 'You get ready for your arrival with online check-in',
  'Acompanhar o pedido': 'Follow your request',
  'Ver a reserva': 'View your booking',
  'A seguir': 'Next',
  'Complete o pré-check-in: hora de chegada e dados de cada hóspede, que a lei nos obriga a registar.':
    'Complete your online check-in: arrival time and the details of each guest, which we are required by law to register.',
  'Estamos a confirmar a disponibilidade. Avisamos por email assim que o pedido for aceite; até lá não precisa de pagar nada.':
    'We are checking availability. We will email you as soon as your request is accepted; you do not need to pay anything until then.',
  'Para confirmar a reserva, falta pagar {0}{1}{2}.': 'To confirm your booking, please pay {0}{1}{2}.',
  'Falta pagar {0}{1}.': 'You still have {0} to pay{1}.',
  'Está tudo tratado. Perto da chegada, enviamos as informações para chegar e entrar.':
    'Everything is sorted. Close to your arrival, we will send you directions and how to get in.',

  // Acesso
  'Código da porta': 'Door code',
  'Rede Wi-Fi': 'Wi-Fi network',
  'Senha do Wi-Fi': 'Wi-Fi password',
  'Senha': 'Password',
  'Abrir no mapa': 'Open in maps',
  'Como entrar': 'How to get in',
  'No dia da saída · até às {0}': 'On the day you leave · by {0}',
  'No dia da saída': 'On the day you leave',
  'Precisa de sair mais tarde? Responda a este email: se o alojamento estiver livre, tentamos ajudar.':
    'Need to leave later? Reply to this email: if the accommodation is free, we will try to help.',

  // Cancelamento
  'Pedido expirado': 'Request expired',
  'Não conseguimos confirmar o seu pedido': 'We could not confirm your request',
  'O seu pedido para {0} em {1} não chegou a ser confirmado e as datas ficaram livres. Não lhe foi cobrado nada.':
    'Your request for {0} at {1} was not confirmed and the dates are available again. You have not been charged.',
  'Prazo terminado': 'Deadline passed',
  'As datas voltaram a ficar livres': 'The dates are available again',
  'o pagamento': 'the payment',
  'o sinal': 'the deposit',
  'Não recebemos {0} da sua reserva para {1} em {2} dentro do prazo, por isso as datas voltaram a ficar livres. Não lhe foi cobrado nada.':
    'We did not receive {0} for your booking for {1} at {2} in time, so the dates are available again. You have not been charged.',
  'Vamos tratar do reembolso': 'We will arrange your refund',
  'o pagamento de {0}': 'your payment of {0}',
  'um pagamento': 'a payment',
  'A sua reserva ({0}) estava cancelada quando recebemos {1}. O alojamento vai tratar do reembolso e entra em contacto consigo. Não precisa de fazer nada.':
    'Your booking ({0}) was already cancelled when we received {1}. The property will arrange the refund and contact you. You do not need to do anything.',
  'Pedido não aceite': 'Request not accepted',
  'Não foi possível aceitar o seu pedido': 'We could not accept your request',
  '; pode escolher outras datas na nossa página de reservas': '; you can choose other dates on our booking page',
  'Lamentamos, mas o seu pedido para {0} em {1} não pôde ser aceite. As datas escolhidas já não estão disponíveis para si{2}. Não lhe foi cobrado nada.':
    'We are sorry, but your request for {0} at {1} could not be accepted. The dates you chose are no longer available to you{2}. You have not been charged.',
  'Escolher outras datas': 'Choose other dates',
  'A sua reserva ({0}) foi cancelada. Se não esperava este email ou tem alguma pergunta, responda a esta mensagem.':
    'Your booking ({0}) has been cancelled. If you were not expecting this email or have any questions, reply to this message.',
  'Confirmamos o cancelamento da sua reserva ({0}).': 'We confirm that your booking ({0}) has been cancelled.',
  'A sua reserva ({0}) foi cancelada.': 'Your booking ({0}) has been cancelled.',
  'Fazer um novo pedido': 'Make a new request',
  'Reembolso de {0}': 'Refund of {0}',

  // Pedido aceite
  'Reserva aceite': 'Booking accepted',
  'Aceitámos o seu pedido': 'We have accepted your request',
  'Está tudo marcado': 'You are all booked',
  'o sinal de ': 'the deposit of ',
  ' até {0}. Depois disso, as datas voltam a ficar livres': ' by {0}. After that, the dates become available to others',
  'Aceitámos o seu pedido. Para confirmar a reserva, falta pagar {0}{1}{2}.': 'We have accepted your request. To confirm your booking, please pay {0}{1}{2}.',
  'Aceitámos o seu pedido e a sua reserva ({0}) está confirmada.': 'We have accepted your request and your booking ({0}) is confirmed.',
  'Pagamento seguro através da Stripe.': 'Secure payment through Stripe.',
  'Como pagar': 'How to pay',
  'Indique a referência {0} no pagamento. Assim que o recebermos, confirmamos a reserva.':
    'Please quote the reference {0} with your payment. As soon as we receive it, we will confirm your booking.',
  'Reserva aceite — falta o pagamento': 'Booking accepted — payment due',
  'Reserva aceite — falta o sinal': 'Booking accepted — deposit due',

  // Pagamentos
  'Obrigado. Recebemos o pagamento de {0}: a sua reserva ({1}) está confirmada e paga na totalidade.':
    'Thank you. We have received your payment of {0}: your booking ({1}) is confirmed and paid in full.',
  'Obrigado. Recebemos {0}, que completam o sinal de {1}: a sua reserva ({2}) está confirmada.':
    'Thank you. We have received {0}, which completes the deposit of {1}: your booking ({2}) is confirmed.',
  'Obrigado. Recebemos o sinal de {0} e a sua reserva ({1}) está confirmada.':
    'Thank you. We have received the deposit of {0} and your booking ({1}) is confirmed.',
  ' Não falta pagar nada.': ' There is nothing left to pay.',
  ' até {0}': ' by {0}',
  ' Para confirmar a reserva ainda falta {0}{1}.': ' To confirm your booking, you still need to pay {0}{1}.',
  'Obrigado. Registámos o pagamento de {0} da sua reserva ({1}).{2}': 'Thank you. We have recorded your payment of {0} for your booking ({1}).{2}',
  'Total previsto': 'Estimated total',
  'Pagar {0}': 'Pay {0}',
  'Pagar': 'Pay',
  'Total pago': 'Total paid',
  'A devolver': 'To be refunded',
  'Total': 'Total',
  'Total {0}': 'Total {0}',
  'Pago': 'Paid',
  'Pago na totalidade': 'Paid in full',
  'Falta {0}{1}': '{0} still to pay{1}',
  'Já pago': 'Already paid',
  'Falta pagar': 'Still to pay',
  'Em falta': 'Outstanding',
  'Nada': 'Nothing',
  'Recebemos o sinal de {0}': 'We have received your deposit of {0}',
  'Recebemos o sinal': 'We have received your deposit',
  'Pagamento concluído': 'Payment complete',
  'A reserva está paga na totalidade': 'Your booking is paid in full',
  'Pagamento recebido': 'Payment received',
  'Recebemos {0}': 'We have received {0}',
  'Pagamento em falta': 'Payment due',
  'Faltam {0} para concluir': '{0} left to pay',
  'Importante': 'Important',
  'Se o pagamento não chegar até {0} (hora de Lisboa), a reserva é cancelada e os montantes já pagos não são devolvidos.':
    'If we do not receive the payment by {0} (Lisbon time), the booking will be cancelled and the amounts already paid will not be refunded.',
  'Ver a reserva e os pagamentos': 'View your booking and payments',

  // Reserva alterada
  'Reserva alterada': 'Booking changed',
  'Alterámos a sua reserva': 'We have changed your booking',
  'A reserva continua confirmada.': 'Your booking is still confirmed.',
  'Fizemos uma alteração à sua reserva ({0}). {1} Aqui ficam os valores atuais.': 'We have made a change to your booking ({0}). {1} Here are the current details.',
  '{0} (antes: {1})': '{0} (previously: {1})',
  'Diferença a devolver': 'Difference to be refunded',
  'Já pagou mais do que o novo total. O alojamento entra em contacto consigo para devolver {0}.':
    'You have already paid more than the new total. The property will contact you to refund {0}.',
  'Faltam {0}, até {1}. Pode pagar na página da sua reserva.': 'You still have {0} to pay by {1}. You can pay on your booking page.',

  // Pré-check-in, chegada e saída
  'Falta um passo': 'One step left',
  'Complete o pré-check-in': 'Complete your online check-in',
  'Hora prevista de chegada': 'Expected arrival time',
  'Nome e documento de cada hóspede (obrigatório por lei)': 'Name and ID document of each guest (required by law)',
  'Pedidos especiais (berço, almofadas, alergias)': 'Special requests (cot, pillows, allergies)',
  'Completar o pré-check-in': 'Complete online check-in',
  'Chegada': 'Arrival',
  'Tudo para a sua chegada': 'Everything for your arrival',
  'Boas-vindas, {0}': 'Welcome, {0}',
  'Boas-vindas a {0}': 'Welcome to {0}',
  'Conhecer o alojamento': 'Explore the accommodation',
  'Lembrete': 'Reminder',
  'Check-out {0}, até às {1}': 'Check-out {0}, by {1}',
  'Lembrete de check-out': 'Check-out reminder',
  'Deixe as chaves conforme o combinado': 'Leave the keys as agreed',
  'Feche as janelas e desligue as luzes e o ar condicionado': 'Close the windows and turn off the lights and air conditioning',
  'Verifique se não fica nada esquecido': 'Check that you have not left anything behind',
  'Precisa de mais tempo?': 'Need more time?',
  'Responda a este email: se o alojamento estiver livre, tentamos ajudar com um check-out mais tarde.':
    'Reply to this email: if the accommodation is free, we will try to help with a later check-out.',
  'Obrigado': 'Thank you',
  'Obrigado pela visita, {0}': 'Thank you for staying with us, {0}',
  'Obrigado pela visita': 'Thank you for staying with us',
  'Deixar uma avaliação': 'Leave a review',
  'Voltar a reservar': 'Book again',

  // Rodapé e contacto
  'Licença AL: {0}': 'Local accommodation licence (AL): {0}',
  'escreva para {0}': 'write to {0}',
  'ligue para {0}': 'call {0}',
  ' ou ': ' or ',
  'Dúvidas? Responda a este email{0}.': 'Any questions? Reply to this email{0}.',

  // Stripe (página de pagamento e extrato)
  'Reserva {0}': 'Booking {0}',
  'Reserva {0} — {1}': 'Booking {0} — {1}',
  '{0} a {1}': '{0} to {1}',
  'Restante da reserva {0}': 'Balance for booking {0}',
};

// Mensagens que o servidor devolve às páginas públicas (erros e validação).
// Traduzidas à saída por guestLanguage.middleware; uma mensagem que não esteja
// aqui segue em português.
const MESSAGES = {
  // Links e páginas
  'Não encontrámos esta reserva. Verifique se abriu o link completo do email que recebeu; se o problema continuar, contacte o alojamento.':
    'We could not find this booking. Check that you opened the full link from the email you received; if the problem continues, contact the property.',
  'Alojamento não encontrado. Verifique o link do alojamento ou peça-o de novo a quem lho enviou.':
    'Accommodation not found. Check the link or ask the person who sent it to you for a new one.',
  'Página indisponível.': 'Page not available.',
  'Reserva não encontrada.': 'Booking not found.',
  'Endpoint não encontrado.': 'Page not found.',
  'Origem do pedido não permitida.': 'This request is not allowed from this website.',
  'Origem do pedido inválida.': 'This request is not allowed from this website.',
  'Erro interno do servidor.': 'Something went wrong on our side. Please try again.',
  'Língua inválida.': 'Invalid language.',

  // Limites de pedidos
  'Demasiadas tentativas. Tenta novamente em 15 minutos.': 'Too many attempts. Try again in 15 minutes.',
  'Demasiados pedidos. Tenta novamente mais tarde.': 'Too many requests. Try again later.',
  'Demasiadas tentativas. Tenta novamente mais tarde.': 'Too many attempts. Try again later.',
  'Demasiadas tentativas de envio. Tenta novamente mais tarde.': 'Too many submissions. Try again later.',

  // Pedido de reserva
  'Não foi possível processar o pedido. Por favor recarregue a página e tente de novo.': 'We could not process your request. Please reload the page and try again.',
  'CAPTCHA inválido.': 'The security check failed. Please try again.',
  'CAPTCHA em falta.': 'Please complete the security check.',
  'CAPTCHA não configurado no servidor.': 'The security check is not available. Please contact the property.',
  'Não foi possível verificar o CAPTCHA. Tenta novamente.': 'We could not run the security check. Please try again.',
  'Alojamento inválido.': 'Invalid accommodation.',
  'Alojamento indisponível.': 'This accommodation is not available.',
  '{0} já está ocupado nessas datas.': '{0} is already booked on those dates.',
  'Este alojamento já está ocupado nessas datas.': 'This accommodation is already booked on those dates.',
  'Dados do hóspede principal em falta.': 'The lead guest’s details are missing.',
  'A data de chegada já passou.': 'The arrival date is in the past.',
  'A estadia mínima é de 1 noite.': 'The minimum stay is 1 night.',
  'A estadia mínima é de {0} noites.': 'The minimum stay is {0} nights.',
  'É necessário aceitar o RGPD.': 'Please accept the use of your personal data (GDPR).',
  'Datas ou total inválidos.': 'Invalid dates or total.',
  'Datas inválidas ou estadia superior a 366 noites.': 'Invalid dates, or a stay longer than 366 nights.',
  'Este alojamento permite no máximo {0} hóspedes.': 'This accommodation takes up to {0} guests.',
  'Os quartos escolhidos permitem no máximo {0} hóspedes.': 'The rooms you chose take up to {0} guests.',
  'Número de hóspedes inválido.': 'Invalid number of guests.',
  'Valor monetário inválido.': 'Invalid amount.',
  'Data inválida.': 'Invalid date.',
  'Hóspedes inválidos.': 'Invalid guest details.',
  'Hóspede inválido.': 'Invalid guest details.',
  'Dados de hóspede inválidos': 'Invalid guest details',
  'Dados de hóspede demasiado longos.': 'Some guest details are too long.',
  'Dados demasiado longos': 'Some details are too long',
  'Nome é obrigatório': 'Name is required',
  'Email inválido': 'Invalid email',
  'Data de nascimento inválida.': 'Invalid date of birth.',
  'Data de nascimento inválida': 'Invalid date of birth',
  'Notas demasiado longas.': 'The notes are too long.',
  'O total da reserva excede o máximo permitido (999 999,99 €).': 'The booking total is above the maximum allowed (€999,999.99).',

  // Voucher
  'Código obrigatório.': 'Enter a code.',
  'Formato de código inválido.': 'Invalid code format.',
  'Formato de código de voucher inválido.': 'Invalid voucher code format.',
  'Voucher inválido.': 'Invalid voucher.',
  'Voucher não encontrado.': 'Voucher not found.',
  'O voucher atingiu o limite de utilizações.': 'This voucher has reached its usage limit.',
  'Voucher não está ativo.': 'This voucher is not active.',
  'Voucher expirado.': 'This voucher has expired.',
  'Voucher ainda não está ativo.': 'This voucher is not active yet.',
  'O voucher exige pelo menos {0} noites.': 'This voucher requires at least {0} nights.',
  'Voucher não é válido para este alojamento.': 'This voucher is not valid for this accommodation.',

  // Pré-check-in
  'Esta reserva está cancelada. Se precisar de ajuda, contacte o alojamento.': 'This booking is cancelled. If you need help, contact the property.',
  'Este link de pré-check-in expirou. Contacte o alojamento para receber um novo.': 'This online check-in link has expired. Contact the property to get a new one.',
  'O prazo para alterar o pré-check-in terminou. Contacte o alojamento.': 'The deadline for changing your online check-in has passed. Contact the property.',
  'Preencha este campo.': 'Please fill in this field.',
  'Introduza um email válido.': 'Enter a valid email address.',
  'Preencha os dados obrigatórios de todos os hóspedes.': 'Please fill in the required details for all guests.',
  'É necessário aceitar o tratamento dos dados (RGPD).': 'Please accept the use of your personal data (GDPR).',
  'Não foi possível guardar a ficha do hóspede.': 'We could not save the guest details.',

  // Pagamento e cancelamento
  'Pagamento online indisponível. Contacte o alojamento.': 'Online payment is not available. Contact the property.',
  'Pagamentos online indisponíveis. Contacte o alojamento.': 'Online payments are not available. Contact the property.',
  'Existe um pagamento online em curso. Aguarde a conclusão ou o fim da sessão antes de alterar a reserva.':
    'There is an online payment in progress. Wait for it to finish or for the session to end before changing the booking.',
  'Não foi possível abrir o pagamento. Tente novamente; a sua reserva está guardada.': 'We could not open the payment page. Please try again; your booking is saved.',
  'Existe um pagamento real em curso. Aguarde a confirmação antes de mudar o ambiente Stripe.': 'There is a payment in progress. Please wait for confirmation.',
  'Esta reserva não está disponível para pagamento online.': 'This booking cannot be paid online.',
  'O pagamento já foi registado ou está indisponível.': 'The payment has already been recorded or is not available.',
  'O pagamento já foi registado ou a reserva deixou de estar disponível.': 'The payment has already been recorded or the booking is no longer available.',
  'O pagamento está a ser processado. Aguarde a confirmação.': 'Your payment is being processed. Please wait for confirmation.',
  'A reserva foi alterada. Contacte o alojamento.': 'The booking has been changed. Contact the property.',
  'O alojamento já não está disponível. Contacte o alojamento.': 'The accommodation is no longer available. Contact the property.',
  'O valor ou as condições foram atualizados. Reveja a reserva antes de pagar.': 'The amount or the terms have been updated. Review your booking before paying.',
  'Leia e aceite as condições atualizadas da reserva.': 'Please read and accept the updated booking terms.',
  'Montante inválido para pagamento online.': 'This amount cannot be paid online.',
  'A reserva não tem um email válido. Contacte o alojamento.': 'The booking does not have a valid email address. Contact the property.',
  'É necessário reconciliar esta sessão com a Stripe. Contacte o alojamento.': 'We need to check this payment session. Contact the property.',
  'A sessão terminou. Atualize a página para consultar o pagamento.': 'The session has ended. Refresh the page to see your payment.',
  'URL de pagamento inválido.': 'Invalid payment address.',
  'Inconsistência na associação do pagamento.': 'We could not match this payment. Contact the property.',
  'A criação do pagamento está em curso. Tente novamente dentro de instantes.': 'Your payment is being set up. Try again in a moment.',
  'O pagamento está a ser processado. Aguarde a confirmação antes de alterar a reserva.': 'Your payment is being processed. Wait for confirmation before changing the booking.',
  'PaymentIntent não corresponde à reserva.': 'We could not match this payment. Contact the property.',
  'O montante recebido não corresponde à reserva.': 'The amount received does not match the booking. Contact the property.',
  'Reembolso superior ao pagamento.': 'The refund is higher than the payment. Contact the property.',
  'Cobrança incerta: requer reconciliação manual.': 'We need to check this payment. Contact the property.',
  'Cobrança automática inconsistente.': 'We need to check this payment. Contact the property.',
  'Confirme o cancelamento.': 'Please confirm the cancellation.',
  'Existem pagamentos de outro ambiente Stripe nesta reserva.': 'We need to check the payments for this booking. Contact the property.',
  'Pagamento ainda em criação; tente novamente.': 'Your payment is still being set up. Please try again.',
  'Esta reserva não tem uma política de cancelamento online.': 'This booking cannot be cancelled online.',
  'Política de cancelamento indisponível.': 'This booking cannot be cancelled online.',
  'Esta reserva já não pode ser cancelada online.': 'This booking can no longer be cancelled online.',
  'Os valores foram atualizados. Reveja o reembolso antes de confirmar.': 'The amounts have been updated. Review the refund before confirming.',
  'Existe um pagamento em curso.': 'There is a payment in progress.',
  'Ambiente do reembolso inválido.': 'We need to check this refund. Contact the property.',
};

module.exports = { TEXT, MESSAGES };
