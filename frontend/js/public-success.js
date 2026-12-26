(() => {
  const { t } = window.GuestI18n;
  const kind = new URLSearchParams(location.search).get('tipo');
  const messages = () => ({
    reserva: [t('Pedido enviado com sucesso!'), t('Recebemos o seu pedido de reserva. A reserva fica pendente de confirmação pelo alojamento.')],
    dados: [t('Dados guardados com sucesso!'), t('O pré-check-in foi enviado com sucesso. Se precisar de corrigir algum dado, pode voltar ao link do pré-check-in até ao dia de chegada.')],
    alteracoes: [t('Alterações guardadas com sucesso!'), t('Os dados do pré-check-in foram atualizados. O alojamento foi avisado das alterações.')],
  });
  if (!Object.hasOwn(messages(), kind)) return;
  const $ = id => document.getElementById(id);
  let receipt;
  try { receipt = JSON.parse(sessionStorage.getItem('public-flow-receipt')); } catch { /* Detalhes opcionais. */ }
  // Marca do alojamento (vem do passo anterior), nunca a da plataforma.
  const brand = receipt?.kind === kind ? String(receipt.brand || '') : '';
  if (brand) {
    $('pn-brand').textContent = brand;
    $('pn-mark').textContent = brand.trim().charAt(0).toUpperCase();
  }
  // Os valores vêm em número (com o texto do passo anterior como recurso).
  const amount = (value, text) => (Number(value) > 0 ? window.ReservationMoney.format(value) : text || '');
  function texts() {
    const [title, message] = messages()[kind];
    document.title = brand ? `${title} — ${brand}` : title;
    $('confirmation-title').textContent = title;
    $('confirmation-message').textContent = message;
    if (receipt?.kind !== kind) return;
    $('confirmation-total').textContent = amount(receipt.totalAmount, receipt.total);
    if (receipt.dueNow) $('confirmation-payment').textContent = t`Pagar ${amount(receipt.dueAmount, receipt.dueNow)} online`;
  }
  texts();
  document.addEventListener('guest-language', texts);
  $('confirmation-close').hidden = false;
  if (receipt?.kind === kind) {
    for (const field of ['reference', 'total']) {
      if (!receipt[field]) continue;
      if (field === 'reference') $('confirmation-reference').textContent = receipt.reference;
      $(`confirmation-${field}-row`).hidden = false;
      $('confirmation-details').hidden = false;
    }
    if (kind !== 'reserva' && /^\/pre-checkin\/[^/?#]+$/.test(receipt.returnPath || '')) {
      $('confirmation-return').href = receipt.returnPath;
      $('confirmation-return').hidden = false;
    }
    const reservationPath = /^\/reserva\/[a-f0-9]{64}$/i.test(receipt.reservationPath || '') ? receipt.reservationPath : '';
    // O botão principal leva sempre de volta à reserva; pagar só aparece se
    // houver valor em dívida, com o valor.
    if (kind !== 'reserva' && reservationPath) {
      $('confirmation-reservation').href = reservationPath;
      $('confirmation-reservation').hidden = false;
      $('confirmation-close').hidden = true;
      if (/^\/reserva\/[a-f0-9]{64}$/i.test(receipt.paymentPath || '') && receipt.dueNow) {
        $('confirmation-payment').href = receipt.paymentPath;
        $('confirmation-payment').hidden = false;
      }
    }
  }
  $('confirmation-title').focus({ preventScroll: true });
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
})();
