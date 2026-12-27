// Portal do hóspede: topo, cartão «Próximo passo», passos, informações de
// chegada e coluna lateral. Desenha a partir do que reservation-status.js
// carregou; o pagamento online e o cancelamento continuam nesse ficheiro.
(() => {
  const { t, plural, hours } = window.GuestI18n;
  const $ = id => document.getElementById(id);
  const money = value => window.ReservationMoney.format(value);
  const day = (value, options) => window.ReservationDates.formatDayLabel(value, { year: true, ...options });
  const addDays = (iso, n) => window.ReservationDates.addDays(iso, n);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const DEFAULT_COLOR = '#843424';
  // «sáb, 21 nov 2026, às 10:30 (hora de Portugal)».
  const deadline = iso => window.ReservationDates.formatDeadline(iso);
  let calendarUrl = '';
  // Regresso da Stripe com o pagamento feito: a confirmação passa à frente de
  // tudo e o parâmetro sai do endereço, para um refresco não a repetir.
  let returnedFromPayment = new URLSearchParams(location.search).get('payment') === 'return';
  const hasPaymentParam = () => new URLSearchParams(location.search).has('payment');

  const safePath = path => (typeof path === 'string' && /^\/pre-checkin\/[A-Za-z0-9_-]+$/.test(path) ? path : '');
  function safeUrl(value) {
    if (!String(value || '').trim()) return '';
    try {
      const url = new URL(String(value || ''), location.origin);
      return url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === location.origin) ? url.href : '';
    } catch { return ''; }
  }

  // Cor de destaque: a do alojamento, se o texto branco tiver contraste de
  // pelo menos 4,5:1 sobre ela; senão o terracota por omissão.
  function contrastWithWhite(hex) {
    const rgb = hex.slice(1).match(/../g).map(h => parseInt(h, 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    return 1.05 / (lum + 0.05);
  }
  function accent(color) {
    return /^#[0-9a-f]{6}$/i.test(color || '') && contrastWithWhite(color) >= 4.5 ? color : DEFAULT_COLOR;
  }

  // Fase da reserva, pela ordem do percurso.
  function phaseOf(r) {
    const p = r.portal || {};
    const today = p.today || new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Lisbon' });
    const missing = Math.max(0, (Number(r.total_amount) || 0) - (Number(r.amount_paid) || 0));
    if (r.status === 'cancelada') return 'cancelada';
    if (['pendente', 'pre_reserva'].includes(r.status)) return 'pedido';
    if (r.status === 'check_out' || (r.check_out && today > r.check_out)) return 'depois';
    if (r.status === 'aguardar_pagamento') return 'sinal';
    if (r.status === 'check_in' || (r.check_in && today >= r.check_in)) return 'estadia';
    if (r.precheckin && !r.precheckin.submitted && safePath(r.precheckin.path)) return 'pre_checkin';
    // O restante só é o passo principal quando já se pode pagar: com o sinal
    // pago e o vencimento ainda longe, a reserva está confirmada («chegada»).
    const plan = r.online_payment?.policy;
    if (missing > 0.004 && (!plan || r.pays_in_full || plan.balanceNoticeSent || String(plan.dueAt || '').slice(0, 10) <= today)) return 'restante';
    return 'chegada';
  }

  // Dinheiro de uma reserva cancelada ou reembolsada: o que foi pago e o que
  // volta ao hóspede (valores online; a Stripe é a fonte depois do reembolso).
  function refundView(r, phase) {
    const op = r.online_payment || {};
    const refunded = phase === 'cancelada' || r.payment_status === 'reembolsado' || ['refunded', 'partially_refunded'].includes(op.status);
    if (!refunded) return null;
    const paid = Math.max(Number(r.amount_paid) || 0, Number(op.captured) || 0, r.money_resolution === 'refunded' ? Number(r.money_refunded) || 0 : 0);
    const c = op.policy?.cancellation || null;
    const returned = Number(op.refunded) || 0;
    let state = 'none';
    let amount = 0;
    if (r.money_resolution === 'refunded') { amount = Number(r.money_refunded) || 0; state = 'done'; }
    else if (r.money_resolution === 'retained') state = 'retained';
    else if (c) { amount = c.amount; state = c.state === 'complete' ? 'sent' : c.state === 'manual_review' ? 'manual' : 'pending'; }
    else if (returned > 0) { amount = returned; state = 'sent'; }
    else if (paid > 0) state = 'manual';
    if (!['manual', 'retained'].includes(state) && amount <= 0) state = paid > 0 ? 'zero' : 'none';
    return { paid, amount, state };
  }

  // «hoje», «amanhã» ou «qua, 25 nov».
  function relativeDay(iso, today) {
    if (iso === today) return t('hoje');
    if (today && iso === addDays(today, 1)) return t('amanhã');
    return day(iso);
  }

  function stepsFor(r, phase, brand) {
    const payment = r.online_payment || {};
    const plan = payment.policy;
    const paid = Number(r.amount_paid) || 0;
    const missing = Math.max(0, (Number(r.total_amount) || 0) - paid);
    const precheckin = r.precheckin;
    const due = plan?.dueAt ? day(plan.dueAt.slice(0, 10)) : '';
    const full = Boolean(r.pays_in_full);   // sem política de pagamento: paga-se o total
    const steps = [];
    if (phase === 'pedido') {
      steps.push({ state: 'done', title: t('Pedido enviado'), text: t('Recebemos o seu pedido de reserva.') });
      steps.push({ state: 'now', title: t('Aceitação do alojamento'), text: t('Confirmamos a disponibilidade e respondemos por email.') });
      steps.push({ state: 'later', title: full ? t('Pagamento') : t('Sinal'), text: t`Depois de aceite, tem ${hours(r.deposit_ttl_hours)} para o pagar online.` });
    } else {
      steps.push({ state: 'done', title: t('Pedido aceite'), text: t`${brand || t('O alojamento')} confirmou a disponibilidade.` });
    }
    if (paid > 0) {
      steps.push({ state: 'done', title: missing > 0 && !full ? t('Sinal pago') : (missing > 0 ? t('Pagamento parcial') : t('Pagamento feito')), text: t`${money(paid)} recebidos.` });
    } else if (phase === 'sinal') {
      const amount = Number(payment.amount_due) || 0;
      steps.push({ state: 'now', title: full ? (amount > 0 ? t`Pagamento de ${money(amount)}` : t('Pagamento')) : (amount > 0 ? t`Sinal de ${money(amount)}` : t('Sinal')), text: r.deposit_deadline ? t`Até ${deadline(r.deposit_deadline)}, para confirmar a reserva.` : t('Para confirmar a reserva.') });
    }
    const path = safePath(precheckin?.path);
    steps.push({
      state: precheckin?.submitted ? 'done' : (phase === 'pre_checkin' ? 'now' : 'later'),
      title: t('Pré-check-in'),
      text: precheckin?.submitted ? t('Recebido. Pode corrigir até ao dia de chegada.') : t('Documentos e hora de chegada. Poupa tempo à chegada.'),
      action: path ? { href: path, label: precheckin.submitted ? t('Rever o pré-check-in') : t('Fazer o pré-check-in') } : null,
    });
    if (missing > 0 && paid > 0) {
      steps.push({ state: phase === 'restante' ? 'now' : 'later', title: t`Restante de ${money(missing)}`, text: due ? t`Até ${due}.` : t('Antes da chegada.') });
    }
    steps.push({ state: 'later', title: t('Tudo para a sua chegada'), text: t('Como chegar, como entrar e Wi-Fi — aparecem aqui antes da chegada.') });
    return steps;
  }

  function stepsHtml(steps) {
    const labels = { done: t('Feito'), now: t('Agora'), later: '' };
    return `<ol class="gp-steps">${steps.map((s, i) => `<li class="${s.state}"${s.state === 'now' ? ' aria-current="step"' : ''}>
      <span class="gp-dot" aria-hidden="true">${s.state === 'done' ? '✓' : i + 1}</span>
      <div><strong>${esc(s.title)}</strong><span>${esc(s.text)}${s.action ? ` <a class="pn-step-action" href="${esc(s.action.href)}">${esc(s.action.label)}</a>` : ''}</span></div>
      <span class="gp-step-state">${labels[s.state] ? `<span class="gp-sr">${t('Estado:')} </span>${labels[s.state]}` : ''}</span>
    </li>`).join('')}</ol>`;
  }

  function calendarFile(r, brand) {
    const d = value => value.replaceAll('-', '');
    const clean = value => String(value || '').replace(/[,;\\\n]/g, ' ');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Reservas//Reserva//PT', 'BEGIN:VEVENT',
      `UID:${r.id}@reservas`, `DTSTART;VALUE=DATE:${d(r.check_in)}`, `DTEND;VALUE=DATE:${d(r.check_out)}`,
      `SUMMARY:${t('Estadia')} — ${clean(r.accommodation_name)}${brand && brand !== r.accommodation_name ? ` (${clean(brand)})` : ''}`,
      `DESCRIPTION:${t`Reserva ${r.id}`}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    if (calendarUrl) URL.revokeObjectURL(calendarUrl);
    calendarUrl = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    return calendarUrl;
  }

  function renderHero(r, p, phase, image, brand) {
    const hero = $('pn-rs-hero');
    const img = $('gp-hero-img');
    if (image) {
      if (img.getAttribute('src') !== image.src) {
        img.src = image.src;
        if (image.srcset) img.srcset = image.srcset; else img.removeAttribute('srcset');
        if (image.srcset) img.sizes = image.sizes || '100vw'; else img.removeAttribute('sizes');
      }
      img.style.objectPosition = image.position || '';
      img.hidden = false;
      img.onerror = () => { img.hidden = true; hero.classList.remove('has-photo'); };
    } else img.hidden = true;
    hero.classList.toggle('has-photo', Boolean(image));

    // Logótipo do alojamento (herdado do principal); sem ele, o nome da marca.
    const logo = safeUrl(p.logo_url);
    const logoImg = $('gp-logo-img');
    $('pn-brand').textContent = brand;
    if (logo) { logoImg.src = logo; logoImg.alt = brand; logoImg.hidden = false; }
    logoImg.onerror = () => { logoImg.hidden = true; $('gp-logo').classList.remove('has-logo'); };
    $('gp-logo').classList.toggle('has-logo', Boolean(logo));
    // Sem logótipo e com a marca igual à unidade, o nome aparece só no título.
    $('gp-logo').hidden = !brand || (!logo && brand === r.accommodation_name);

    $('pn-rs-ref').textContent = t`Reserva ${r.id}`;
    $('pn-rs-ref').hidden = false;
    const name = p.guest_first_name;
    const eve = p.today && r.check_in === addDays(p.today, 1) && !['cancelada', 'pedido'].includes(phase);
    $('gp-hello').textContent = name ? (eve ? t`Olá, ${name} — até amanhã!` : t`Olá, ${name}`) : (eve ? t('Até amanhã!') : '');
    $('gp-hello').hidden = !$('gp-hello').textContent;
    $('rs-accommodation').textContent = r.accommodation_name || t('A sua reserva');
    const nights = Number(p.nights) || window.ReservationDates.countNights(r.check_in, r.check_out);
    $('gp-hero-dates').textContent = [`${day(r.check_in)} → ${day(r.check_out)}`, nights ? plural(nights, 'noite', 'noites') : '',
      plural(r.num_guests, 'hóspede', 'hóspedes')].filter(Boolean).join(' · ');
  }

  function tile(label, value, note = '', cls = '') {
    return `<div class="gp-tile"><small>${esc(label)}</small><b class="${cls}">${esc(value)}</b>${note ? `<span>${note}</span>` : ''}</div>`;
  }

  // Cartão «Próximo passo»: etiqueta única, título, conteúdo e ação principal.
  function nextCard(r, p, phase, brand) {
    const justPaid = returnedFromPayment && r.online_payment?.status === 'paid' && ['pre_checkin', 'chegada'].includes(phase);
    const payment = r.online_payment || {};
    const plan = payment.policy;
    const paid = Number(r.amount_paid) || 0;
    const total = Number(r.total_amount) || 0;
    const missing = Math.max(0, total - paid);
    const access = p.access || null;
    const precheckinPath = safePath(r.precheckin?.path);
    const booking = safeUrl(p.booking_url);
    const review = safeUrl(p.review_url);
    const checkinAt = p.checkin_time ? t`a partir das ${esc(p.checkin_time)}` : '';
    const checkoutAt = p.checkout_time ? t`até às ${esc(p.checkout_time)}` : '';
    const codeTile = access?.door_code
      ? tile(t('Código da porta'), access.door_code, p.checkin_time && phase !== 'estadia' ? t`Válido a partir das ${esc(p.checkin_time)} do dia da entrada` : '', 'gp-code') : '';
    const pendingTile = p.access_opens_on
      ? tile(t('Código da porta e Wi-Fi'), t`a partir de ${day(p.access_opens_on)}`, missing > 0 ? t('Com a reserva paga na totalidade.') : t('Aparecem aqui, na véspera da chegada.')) : '';
    const arrivalNote = p.arrival_time
      ? `${t`Chegada indicada: ${esc(p.arrival_time)}`}${precheckinPath ? ` · <a href="${esc(precheckinPath)}">${t('alterar')}</a>` : ''}` : '';
    const card = { tone: 'ok', pill: t('Reserva confirmada'), title: '', body: '', actions: [] };

    switch (phase) {
      case 'pedido':
        Object.assign(card, { tone: 'wait', pill: t('A aguardar aceitação'), title: t('Recebemos o seu pedido'),
          body: `<p class="gp-text">${t`${esc(brand || t('O alojamento'))} confirma a disponibilidade e responde por email.`} ${r.pays_in_full
            ? t`Hoje não paga nada: depois de aceite, tem ${hours(r.deposit_ttl_hours)} para pagar a reserva.`
            : t`Hoje não paga nada: depois de aceite, tem ${hours(r.deposit_ttl_hours)} para pagar o sinal.`}</p>` });
        break;
      case 'sinal':
        Object.assign(card, { tone: 'wait', pill: r.pays_in_full ? t('Próximo passo · Falta o pagamento') : t('Próximo passo · Falta o sinal'), title: r.pays_in_full ? t('Pague a reserva para garantir as datas') : t('Pague o sinal para garantir as datas'),
          body: payment.available ? '' : `<p class="gp-text">${(limit => (r.pays_in_full
            ? (limit ? t`O alojamento vai indicar-lhe como pagar a reserva até ${limit}. Depois desse prazo, as datas voltam a ficar livres.` : t('O alojamento vai indicar-lhe como pagar a reserva.'))
            : (limit ? t`O alojamento vai indicar-lhe como pagar o sinal até ${limit}. Depois desse prazo, as datas voltam a ficar livres.` : t('O alojamento vai indicar-lhe como pagar o sinal.'))))(r.deposit_deadline ? esc(deadline(r.deposit_deadline)) : '')} ${t('Se tiver dúvidas, fale connosco.')}</p>` });
        break;
      case 'pre_checkin':
        Object.assign(card, { pill: missing > 0 ? t('Reserva confirmada') : t('Reserva confirmada e paga'), title: t('Faça o pré-check-in'),
          body: justPaid ? `<p class="gp-text">${t('Falta só o pré-check-in: hora de chegada e documento de cada hóspede. Leva poucos minutos.')}</p>`
            : `<p class="gp-text">${t('Hora de chegada e documento de cada hóspede (a lei obriga ao registo). Leva poucos minutos e poupa tempo à chegada.')}</p>`,
          actions: [`<a class="gp-btn" href="${esc(precheckinPath)}">${t('Fazer o pré-check-in')}</a>`] });
        break;
      case 'restante': {
        const due = plan?.dueAt ? day(plan.dueAt.slice(0, 10)) : '';
        Object.assign(card, { tone: 'wait', pill: paid > 0 ? t('Próximo passo · Falta o restante') : t('Próximo passo · Pagamento'),
          title: paid > 0 ? t('Pague o restante da estadia') : t('Pague a estadia'),
          body: payment.available ? '' : `<div class="gp-due"><div class="gp-due-line"><span class="gp-due-amount">${money(missing)}</span>${due ? `<span class="gp-due-when">${t`até ${esc(due)}`}</span>` : ''}</div>
            <p>${plan?.automatic ? t('Será cobrado automaticamente no cartão autorizado.') : t('Antes da data, recebe por email o link para pagar.')}</p></div>` });
        break;
      }
      case 'chegada':
        Object.assign(card, { pill: missing > 0.004 ? t('Reserva confirmada') : t('Reserva confirmada e paga'), title: t('Tudo para a sua chegada'),
          body: `<div class="gp-tiles">${tile(t('Check-in'), `${relativeDay(r.check_in, p.today)}${checkinAt ? `, ${checkinAt}` : ''}`, arrivalNote)}${codeTile || pendingTile}</div>` });
        break;
      case 'estadia':
        Object.assign(card, { pill: t('Estadia em curso'), title: p.guest_first_name ? t`Boa estadia, ${p.guest_first_name}!` : t('Boa estadia!'),
          body: `<div class="gp-tiles">${codeTile}${tile(t('Saída'), `${relativeDay(r.check_out, p.today)}${checkoutAt ? `, ${checkoutAt}` : ''}`)}</div>` });
        break;
      case 'depois':
        Object.assign(card, { tone: 'off', pill: t('Estadia concluída'), title: p.guest_first_name ? t`Obrigado pela visita, ${p.guest_first_name}` : t('Obrigado pela visita'),
          body: `<p class="gp-text">${brand ? t`Esperamos que tenha gostado de ${esc(brand)}.` : t('Esperamos que tenha gostado.')} ${review ? t('A sua avaliação ajuda outros hóspedes e ajuda-nos a melhorar.') : t('Será um prazer recebê-lo de novo.')}</p>`,
          actions: [
            review ? `<a class="gp-btn" href="${esc(review)}" target="_blank" rel="noopener noreferrer">${t('Deixar uma avaliação')}</a>` : '',
            booking ? `<a class="${review ? 'gp-btn-ghost' : 'gp-btn'}" href="${esc(booking)}">${t('Voltar a reservar')}</a>` : '',
          ].filter(Boolean) });
        break;
      case 'cancelada': {
        const m = refundView(r, phase);
        const contact = t`Se tiver dúvidas, fale com ${esc(brand || t('o alojamento'))} pelo WhatsApp ou email.`;
        let title = t('Esta reserva foi cancelada');
        let text = t('As datas ficaram livres. Se tiver alguma dúvida, fale connosco.');
        if (m?.state === 'sent') {
          title = t`Reembolso de ${money(m.amount)} enviado`;
          text = t('Vai para o cartão que usou no pagamento. Costuma aparecer em 5 a 10 dias úteis, conforme o banco.');
        } else if (m?.state === 'pending') {
          title = t`Reembolso de ${money(m.amount)} em processamento`;
          text = t('Vai para o cartão que usou no pagamento. Costuma aparecer em 5 a 10 dias úteis depois de processado, conforme o banco.');
        } else if (m?.state === 'manual') {
          title = t('Reembolso a tratar pelo alojamento');
          text = t`${esc(brand || t('O alojamento'))} está a verificar o seu reembolso e fala consigo.`;
        } else if (m?.state === 'done') {
          title = t`Reembolso de ${money(m.amount)} feito`;
          text = t`${esc(brand || t('O alojamento'))} já lhe devolveu o valor. O prazo para o ver na conta depende da forma de pagamento.`;
        } else if (m?.state === 'retained') {
          title = t('Reserva cancelada');
          text = t`${esc(brand || t('O alojamento'))} vai contactá-lo sobre o valor pago.`;
        } else if (m?.state === 'zero') {
          title = t('Reserva cancelada sem reembolso');
          text = t('Segundo as condições que aceitou, esta reserva já não tinha direito a reembolso.');
        }
        Object.assign(card, { tone: 'off', pill: t('Reserva cancelada'), title,
          body: `<p class="gp-text">${text}</p>${m && m.state !== 'none' ? `<p class="gp-text">${t('As datas ficaram livres.')}${['sent', 'pending'].includes(m.state) ? ` ${t('Também lhe enviámos isto por email.')}` : ''}${['manual', 'retained'].includes(m.state) ? ` ${contact}` : ''}</p>` : ''}`,
          actions: booking ? [`<a class="gp-btn" href="${esc(booking)}">${t('Fazer um novo pedido')}</a>`] : [] });
        break;
      }
      default: break;
    }
    if (justPaid) {
      card.tone = 'ok';
      card.pill = t('✓ Pagamento recebido');
      card.title = phase === 'chegada' && missing <= 0.004 ? t('A sua reserva está confirmada e paga') : t('A sua reserva está confirmada');
      card.note = t`${money(Number(r.online_payment.last_paid) || paid)} · agora`;
      // Já viu a confirmação: um refresco ou um regresso mais tarde não a repete.
      if (hasPaymentParam()) try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* sem history */ }
    }
    const pill = $('rs-status');
    pill.textContent = card.pill;
    pill.dataset.tone = card.tone;
    $('rs-status-note').textContent = card.note || '';
    $('rs-status-note').hidden = !card.note;
    $('gp-next-title').textContent = card.title;
    $('gp-next-body').innerHTML = card.body;
    $('gp-next-action').innerHTML = card.actions.join('');
  }

  // Valor por pagar, dentro do painel do pagamento online. No passo
  // principal («sinal», «restante») é o valor grande; nos outros casos (sinal
  // pago, pré-check-in a fazer) é uma linha discreta com a data.
  function dueHtml(r, phase, p) {
    const payment = r.online_payment || {};
    const plan = payment.policy;
    const paid = Number(r.amount_paid) || 0;
    const total = Number(r.total_amount) || 0;
    const due = Number(payment.amount_due) || 0;
    if (!payment.available || due <= 0) return '';
    if (!['sinal', 'restante'].includes(phase)) {
      const full = Boolean(r.pays_in_full);
      const dueDay = plan?.dueAt ? plan.dueAt.slice(0, 10) : '';
      const today = p.today || new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Lisbon' });
      let when = '';
      if (paid > 0 && !full && plan) {
        if (plan.balanceNoticeSent && plan.deadline) when = t`Pague até ${day(String(plan.deadline).slice(0, 10))}.`;
        else if (dueDay > today) when = `${t`Até ${day(dueDay)}.`} ${plan.automatic ? t('Cobramos automaticamente o cartão autorizado.') : t('Enviamos-lhe o link uns dias antes.')}`;
        else if (dueDay) when = t`Venceu a ${day(dueDay)}.`;
      }
      return `<b>${paid > 0 && !full ? t('Restante') : t('Falta pagar')}: ${money(due)}</b>${when ? `<span>${esc(when)}</span>` : ''}`;
    }
    const balance = plan?.balanceCents ? plan.balanceCents / 100 : 0;
    const when = paid === 0 && r.deposit_deadline ? t`até ${esc(deadline(r.deposit_deadline))}`
      : plan?.dueAt && paid > 0 ? t`até ${esc(day(plan.dueAt.slice(0, 10)))}` : '';
    return `<div class="gp-due-line"><span class="gp-due-amount">${money(due)}</span>${when ? `<span class="gp-due-when">${when}</span>` : ''}</div>
      ${paid === 0 && r.deposit_deadline ? `<p>${t('Depois desse prazo, as datas voltam a ficar livres.')}</p>` : ''}
      ${plan && paid === 0 && balance > 0 ? `<p class="gp-note">${t`Sinal de ${plan.depositPercent}% de ${money(total)} · o restante (${money(balance)}) fica para ${esc(day(plan.dueAt.slice(0, 10)))}.`}</p>` : ''}`;
  }

  // Como chegar, como entrar e o dia da saída (reserva confirmada).
  function concierge(r, p, phase) {
    if (!['pre_checkin', 'restante', 'chegada', 'estadia'].includes(phase)) return '';
    const sections = [];
    const a = p.arrival || {};
    const maps = safeUrl(a.maps_url);
    if (phase !== 'estadia' && (a.address || a.instructions)) {
      sections.push(`<section class="gp-card gp-section" aria-labelledby="gp-arrive-title"><h3 id="gp-arrive-title">${t('Como chegar')}</h3>
        ${a.address ? `<div class="gp-address"><span>${esc(a.address)}</span>${maps ? `<a class="gp-btn-ghost gp-btn-small" href="${esc(maps)}" target="_blank" rel="noopener noreferrer">${t('Abrir no Google Maps')} <span aria-hidden="true">↗</span></a>` : ''}</div>` : ''}
        ${a.instructions ? `<p class="gp-text">${esc(a.instructions)}</p>` : ''}</section>`);
    }
    if (p.access?.entry_instructions) {
      sections.push(`<section class="gp-card gp-section" aria-labelledby="gp-enter-title"><h3 id="gp-enter-title">${t('Como entrar')}</h3>
        <p class="gp-text">${esc(p.access.entry_instructions)}</p></section>`);
    } else if (p.access_opens_on && phase !== 'chegada') {
      sections.push(`<section class="gp-card gp-section" aria-labelledby="gp-enter-title"><h3 id="gp-enter-title">${t('Como entrar')}</h3>
        <p class="gp-text">${Number(r.amount_paid) < Number(r.total_amount)
          ? t`As instruções de entrada, o código da porta e o Wi-Fi aparecem aqui a partir de ${esc(day(p.access_opens_on))}, com a reserva paga na totalidade.`
          : t`As instruções de entrada, o código da porta e o Wi-Fi aparecem aqui a partir de ${esc(day(p.access_opens_on))}.`}</p></section>`);
    }
    const steps = p.checkout_steps || [];
    if (steps.length || p.checkout_time) {
      sections.push(`<section class="gp-card gp-section" aria-labelledby="gp-leave-title"><h3 id="gp-leave-title">${t('No dia da saída')}</h3>
        <span class="gp-text">${esc(day(r.check_out))}${p.checkout_time ? `, ${t`até às ${esc(p.checkout_time)}`}` : ''}</span>
        ${steps.length ? `<ol class="gp-checklist">${steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}</section>`);
    }
    return sections.join('');
  }

  function sidebar(r, p, phase, brand) {
    const paid = Number(r.amount_paid) || 0;
    const total = Number(r.total_amount) || 0;
    const missing = Math.max(0, total - paid);

    // Wi-Fi: só chega do servidor dentro da janela (véspera → saída, paga).
    const wifi = p.access && !p.no_wifi && (p.access.wifi_name || p.access.wifi_password) ? p.access : null;
    $('gp-wifi').hidden = !wifi;
    $('gp-wifi').innerHTML = wifi ? `<h3 id="gp-wifi-title">Wi-Fi</h3><dl class="gp-lines">
      ${wifi.wifi_name ? `<div class="gp-wifi-row"><dt>${t('Rede')}</dt><dd>${esc(wifi.wifi_name)}</dd></div>` : ''}
      ${wifi.wifi_password ? `<div class="gp-wifi-row"><dt>${t('Palavra-passe')}</dt><dd><span id="gp-wifi-pass">${esc(wifi.wifi_password)}</span>
        <button type="button" class="gp-copy" id="gp-wifi-copy" aria-label="${t('Copiar a palavra-passe do Wi-Fi')}">${t('Copiar')}</button></dd></div>` : ''}
      </dl>` : '';

    // Pré-check-in na lateral quando os passos não aparecem.
    const path = safePath(r.precheckin?.path);
    const showPc = path && ['chegada', 'estadia'].includes(phase);
    $('gp-precheckin').hidden = !showPc;
    $('gp-precheckin').innerHTML = showPc ? `<div class="gp-head"><h3 id="gp-precheckin-title">${t('Pré-check-in')}</h3>
      <span class="gp-pill" data-tone="${r.precheckin.submitted ? 'ok' : 'wait'}">${r.precheckin.submitted ? t('Feito') : t('Em falta')}</span></div>
      <p class="gp-note">${r.precheckin.submitted ? t('Pode corrigir os dados até à chegada.') : t('Documentos e hora de chegada de cada hóspede.')}
      <a href="${esc(path)}">${r.precheckin.submitted ? t('Rever') : t('Fazer agora')}</a></p>` : '';

    // Resumo da estadia.
    const nights = Number(p.nights) || window.ReservationDates.countNights(r.check_in, r.check_out);
    $('pn-rs-stay').innerHTML = `<div class="gp-stay-dates">
        <div><small>${t('Entrada')}</small><b>${esc(day(r.check_in))}</b>${p.checkin_time ? `<span>${t`a partir das ${esc(p.checkin_time)}`}</span>` : ''}</div>
        <div><small>${t('Saída')}</small><b>${esc(day(r.check_out))}</b>${p.checkout_time ? `<span>${t`até às ${esc(p.checkout_time)}`}</span>` : ''}</div>
      </div>
      <dl class="gp-lines"><div><dt>${t('Estadia')}</dt><dd>${[nights ? plural(nights, 'noite', 'noites') : '', plural(r.num_guests, 'hóspede', 'hóspedes')].filter(Boolean).join(' · ')}</dd></div>
      ${r.accommodation_name ? `<div><dt>${t('Unidade')}</dt><dd>${esc(r.accommodation_name)}</dd></div>` : ''}</dl>
      ${!['cancelada', 'depois'].includes(phase) ? `<a class="gp-btn-ghost pn-calendar" download="${t('reserva')}-${esc(r.id)}.ics" href="${calendarFile(r, brand)}">${t('Adicionar ao calendário')}</a>` : ''}`;

    // Pagamentos. Numa reserva cancelada ou reembolsada não há «Falta»: mostra
    // o que foi pago e o que volta ao hóspede.
    const percent = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
    const refund = refundView(r, phase);
    const showPay = refund ? refund.paid > 0 : total > 0;
    $('pn-rs-payments').hidden = !showPay;
    if (showPay && refund) {
      const value = { sent: money(refund.amount), done: money(refund.amount), retained: t('o alojamento vai contactá-lo'), pending: t`${money(refund.amount)} (em processamento)`, manual: t('a tratar pelo alojamento'),
        zero: t('sem reembolso'), none: t('a tratar pelo alojamento') }[refund.state];
      $('pn-rs-payments').innerHTML = `<h3 id="gp-payments-title">${t('Pagamentos')}</h3>
        <dl class="gp-lines">
          <div><dt>${t('Pago')}</dt><dd><strong>${money(refund.paid)}</strong></dd></div>
          <div><dt>${t('Reembolso')}</dt><dd>${esc(value)}</dd></div>
        </dl>
        ${r.online_payment?.policy ? `<a href="#gp-policy" class="gp-note" id="gp-policy-link">${t('Ver as condições de pagamento e cancelamento')}</a>` : ''}`;
    } else if (showPay) {
      $('pn-rs-payments').innerHTML = `<h3 id="gp-payments-title">${t('Pagamentos')}</h3>
      <div class="gp-progress${percent >= 100 ? ' full' : ''}" role="progressbar" aria-label="${t('Pago')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-valuetext="${t`${percent}% pago`}"><i style="width:${percent}%"></i></div>
      <dl class="gp-lines">
        <div><dt>${t('Pago')}</dt><dd><strong>${money(paid)}</strong></dd></div>
        ${r.status === 'pendente' ? `<div><dt>${t('A pagar')}</dt><dd>${t('depois de aceite')}</dd></div>` : `<div><dt>${t('Falta')}</dt><dd>${money(missing)}</dd></div>`}
        <div class="gp-total"><dt>${t('Total')}</dt><dd>${money(total)}</dd></div>
      </dl>
      ${r.online_payment?.policy ? `<a href="#gp-policy" class="gp-note" id="gp-policy-link">${t('Ver as condições de pagamento e cancelamento')}</a>` : ''}`;
    }

    // Contacto do alojamento (o da organização, em falta).
    const phone = String(r.contact?.phone || '').trim();
    const email = String(r.contact?.email || '').trim();
    let digits = phone.replace(/[^\d+]/g, '');
    if (digits.startsWith('00')) digits = `+${digits.slice(2)}`;
    const wa = digits.startsWith('+') ? digits.slice(1) : (digits.length === 9 && /^[29]/.test(digits) ? `351${digits}` : '');
    const links = [
      wa && (!wa.startsWith('351') || wa.startsWith('3519')) ? `<a href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener noreferrer"><b>WhatsApp</b><span class="gp-contact-value">· ${esc(phone)}</span></a>` : '',
      phone ? `<a href="tel:${esc(digits)}"><b>${t('Ligar')}</b><span class="gp-contact-value">· ${esc(phone)}</span></a>` : '',
      email ? `<a href="mailto:${esc(email)}"><b>Email</b><span class="gp-contact-value">· ${esc(email)}</span></a>` : '',
    ].filter(Boolean);
    $('gp-contact').hidden = !links.length;
    $('gp-contact').innerHTML = links.length ? `<h3 id="gp-contact-title">${['chegada', 'estadia'].includes(phase) ? t('Precisa de ajuda?') : t('Dúvidas?')}</h3>
      <p class="gp-note">${phase === 'cancelada' ? t`Se tiver dúvidas, fale com ${esc(brand || t('o alojamento'))} pelo WhatsApp ou email.` : t`Fale diretamente com ${esc(brand || t('o alojamento'))}.`}</p><div class="gp-contact">${links.join('')}</div>` : '';
  }

  function render(r, image = null) {
    const p = r.portal || {};
    const phase = phaseOf(r);
    const brand = String(r.brand_name || r.accommodation_name || '').trim();
    document.body.dataset.reservationStatus = r.status;
    document.body.dataset.phase = phase;
    document.documentElement.style.setProperty('--brand', accent(p.color));
    if (brand) document.title = t`A sua reserva — ${brand}`;

    renderHero(r, p, phase, image, brand);
    nextCard(r, p, phase, brand);
    $('pn-rs-due').innerHTML = dueHtml(r, phase, p);
    // O pagamento fica dentro do cartão «Próximo passo» quando é o passo
    // principal; senão passa a um cartão discreto logo a seguir.
    const panel = $('rs-payment-panel');
    const later = !['sinal', 'restante'].includes(phase);
    panel.classList.toggle('later', later);
    panel.classList.toggle('gp-card', later);
    if (later) { if (panel.previousElementSibling !== $('gp-next')) $('gp-next').after(panel); }
    else if (panel.parentElement !== $('gp-next')) $('gp-next').append(panel);

    const steps = ['pedido', 'sinal', 'pre_checkin', 'restante'].includes(phase) ? stepsFor(r, phase, brand) : [];
    $('pn-rs-steps').hidden = !steps.length;
    $('pn-rs-steps').innerHTML = steps.length ? `<h3 id="gp-steps-title">${t('A sua estadia, passo a passo')}</h3>${stepsHtml(steps)}` : '';
    $('gp-concierge').innerHTML = concierge(r, p, phase);
    sidebar(r, p, phase, brand);
    return { phase };
  }

  // Ação principal fixa em baixo no telemóvel: o pagamento, se estiver à
  // vista no cartão, senão a ação do cartão «Próximo passo».
  function setSticky(phase, payVisible) {
    const payPrimary = payVisible && ['sinal', 'restante'].includes(phase);
    const sticky = payPrimary ? 'pay' : $('gp-next-action').children.length && !payPrimary ? 'action' : '';
    if (sticky) document.body.dataset.sticky = sticky; else delete document.body.dataset.sticky;
  }

  // Abrir as condições a partir dos links «condições…».
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href="#gp-policy"]');
    if (link) {
      const details = $('gp-policy');
      if (details.hidden) return;
      event.preventDefault();
      details.open = true;
      details.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      details.querySelector('summary').focus({ preventScroll: true });
      return;
    }
    if (event.target.id === 'gp-wifi-copy') {
      const button = event.target;
      const value = $('gp-wifi-pass')?.textContent || '';
      Promise.resolve(navigator.clipboard?.writeText(value)).then(() => { button.textContent = t('Copiado'); })
        .catch(() => { button.textContent = t('Copie à mão'); })
        .finally(() => setTimeout(() => { button.textContent = t('Copiar'); }, 2500));
    }
  });

  window.ReservationStatusNovo = Object.freeze({ render, setSticky, phaseOf, accent });
})();
