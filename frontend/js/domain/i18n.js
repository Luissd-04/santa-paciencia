// Línguas das páginas do hóspede (reserva, portal, pré-check-in e
// confirmação). O texto português é a chave do dicionário (i18n-en.js):
//   t('Seguinte')      t`Reserva ${id}`  → chave «Reserva {0}»
// Em português o texto sai tal e qual; o que o alojamento escreve não passa aqui.
//
// As línguas são o português e os dicionários carregados antes deste ficheiro
// (GuestI18nText, por código). O servidor tem a sua lista em guestLanguage.js.
//
// Língua: ?lang= > escolha guardada > língua da reserva > língua do browser.
(() => {
const KEY = 'guest-language';
const LANGUAGES = { pt: { TEXT: {}, AMENITIES: {} }, ...window.GuestI18nText };
const valid = value => (Object.hasOwn(LANGUAGES, value ?? '') ? value : '');
const fromUrl = valid(new URLSearchParams(location.search).get('lang'));
let stored = '';
try { stored = valid(localStorage.getItem(KEY)); } catch { /* sem storage (iframe de outra origem) */ }
let explicit = Boolean(fromUrl || stored);
let choice = stored;   // só o uso do seletor conta como escolha do hóspede
let lang = fromUrl || stored || valid((navigator.language || '').slice(0, 2).toLowerCase()) || 'en';

const fill = (text, values) => text.replace(/\{(\d+)\}/g, (match, i) => (values[i] === undefined ? match : String(values[i])));
function t(strings, ...values) {
  const key = Array.isArray(strings) ? strings.reduce((out, part, i) => out + (i ? `{${i - 1}}` : '') + part, '') : String(strings ?? '');
  return fill(Object.hasOwn(LANGUAGES[lang].TEXT, key) ? LANGUAGES[lang].TEXT[key] : key, values);
}
const plural = (n, one, many) => `${n} ${t(Number(n) === 1 ? one : many)}`;
// Prazo em horas configurado no alojamento («48 horas», «3 dias»).
function hours(value) {
  const h = Number(value) > 0 ? Number(value) : 48;
  return h % 24 === 0 && h > 48 ? plural(h / 24, 'dia', 'dias') : plural(h, 'hora', 'horas');
}
// Texto do alojamento com versão própria na língua (`description_en`).
const own = (item, field) => (lang !== 'pt' && String(item?.[`${field}_${lang}`] || '').trim()) || item?.[field] || '';
// Só as comodidades da lista da aplicação; as escritas à mão ficam como estão.
const amenity = name => (Object.hasOwn(LANGUAGES[lang].AMENITIES, name) ? LANGUAGES[lang].AMENITIES[name] : name);

// Textos fixos do HTML. A lista faz-se uma vez, antes de haver dados do
// alojamento na página; um texto que a página entretanto mudou não é tocado.
const ATTRIBUTES = ['placeholder', 'aria-label', 'title', 'alt'];
const fixed = [];
const htmlLang = document.documentElement.lang;
function collect() {
  const add = (get, set) => { const pt = get(); if (/\p{L}/u.test(pt)) fixed.push({ pt, last: pt, get, set }); };
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (/^(SCRIPT|STYLE)$/.test(node.parentElement?.tagName) || node.parentElement?.closest('[data-guest-lang]')) continue;
    add(() => node.data, value => { node.data = value; });
  }
  document.querySelectorAll(ATTRIBUTES.map(name => `[${name}]`).join()).forEach(el => ATTRIBUTES.forEach(name => {
    if (el.hasAttribute(name) && !el.closest('[data-guest-lang]')) add(() => el.getAttribute(name), value => el.setAttribute(name, value));
  }));
}
function apply() {
  document.documentElement.lang = LANGUAGES[lang].HTML_LANG || htmlLang;
  for (const item of fixed) {
    if (item.get() !== item.last) continue;
    const [, before, text, after] = item.pt.match(/^(\s*)([\s\S]*?)(\s*)$/);
    item.last = before + t(text.replace(/\s+/g, ' ')) + after;
    if (item.last !== item.get()) item.set(item.last);
  }
  document.querySelectorAll('[data-guest-lang] button').forEach(button => button.setAttribute('aria-pressed', String(button.value === lang)));
}
function set(next) {
  if (!valid(next) || next === lang) return;
  lang = next;
  apply();
  document.dispatchEvent(new CustomEvent('guest-language'));
}
// Escolha do hóspede no seletor.
function choose(next) {
  explicit = true;
  choice = next;
  try { localStorage.setItem(KEY, next); } catch { /* vale só nesta página */ }
  if (next === lang) return;
  set(next);
  document.dispatchEvent(new CustomEvent('guest-language-chosen'));
}
// Língua gravada na reserva: só conta sem ?lang= nem escolha guardada.
// As línguas que só existem nos emails (es, fr, de) veem a página em inglês.
function adopt(next) { if (!explicit && next) set(valid(next) || 'en'); }
// Enquanto se envia um formulário não se muda de língua.
function lock(on) { document.querySelectorAll('[data-guest-lang] button').forEach(button => { button.disabled = on; }); }
// Grava na reserva a língua escolhida (emails e pagamento seguem-na).
function save(path) {
  document.addEventListener('guest-language-chosen', () => {
    fetch(path, { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify({ language: lang }) })
      .catch(() => { /* a página já mudou; os emails ficam na língua anterior */ });
  });
}
const headers = () => ({ 'X-Guest-Lang': lang });

document.addEventListener('click', event => {
  const button = event.target.closest?.('[data-guest-lang] button');
  if (button) choose(button.value);
});
collect();
apply();

window.GuestI18n = Object.freeze({ t, plural, hours, own, amenity, adopt, lock, save, headers, get lang() { return lang; }, get choice() { return choice; } });
})();
