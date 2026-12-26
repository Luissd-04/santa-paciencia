// Textos portugueses que as páginas do hóspede traduzem: os do HTML e os das
// chamadas t(), T() e plural() dos scripts que cada página carrega.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const walk = require('acorn-walk');
const FRONTEND = path.resolve(__dirname, '../../../frontend');
const PAGES = ['public-reservation', 'reservation-status', 'pre-checkin', 'public-success'];

// Chaves t('…'), t`…` e plural(n, '…', '…') de um ficheiro de JavaScript.
function keysOf(source) {
  const keys = new Set();
  walk.simple(acorn.parse(source, { ecmaVersion: 'latest' }), {
    TaggedTemplateExpression(node) {
      if (node.tag.name === 't') keys.add(node.quasi.quasis.map((part, i) => (i ? `{${i - 1}}` : '') + part.value.cooked).join(''));
    },
    CallExpression(node) {
      const name = node.callee.name || node.callee.property?.name;
      const texts = ['t', 'T'].includes(name) ? node.arguments.slice(0, 1) : name === 'plural' ? node.arguments.slice(1) : [];
      const add = arg => {
        if (arg.type === 'Literal' && typeof arg.value === 'string') keys.add(arg.value);
        if (arg.type === 'ConditionalExpression') { add(arg.consequent); add(arg.alternate); }
      };
      texts.forEach(add);
    },
  });
  return [...keys].filter(key => /\p{L}/u.test(key.replace(/\{\d+\}/g, '')));
}

function pageTexts() {
  const keys = new Set(), scripts = new Set();
  const add = text => { const key = text.replace(/\s+/g, ' ').trim(); if (/\p{L}/u.test(key)) keys.add(key); };
  for (const page of PAGES) {
    const source = fs.readFileSync(path.join(FRONTEND, `${page}.html`), 'utf8');
    for (const [, src] of source.matchAll(/<script src="\/([^"?]+)/g)) scripts.add(src);
    const html = source.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<div class="guest-lang"[\s\S]*?<\/div>/g, '');
    for (const [, text] of html.matchAll(/>([^<]+)</g)) add(text);
    for (const [, text] of html.matchAll(/\b(?:placeholder|aria-label|title|alt)="([^"]+)"/g)) add(text);
  }
  for (const file of scripts) {
    const full = path.join(FRONTEND, file);
    if (fs.existsSync(full)) keysOf(fs.readFileSync(full, 'utf8')).forEach(key => keys.add(key.replace(/\s+/g, ' ')));
  }
  return [...keys];
}

module.exports = { FRONTEND, keysOf, pageTexts };
