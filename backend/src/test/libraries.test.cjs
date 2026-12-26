const { runFrontend } = require('../test-support/frontend.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
function browser() {
  const nodes = [];
  const context = vm.createContext({ window: {}, setTimeout, clearTimeout,
    document: { createElement: tag => ({ tag, remove() { this.removed = true; } }), head: { appendChild: node => nodes.push(node) } },
  });
  runFrontend(fs.readFileSync(path.resolve(__dirname, '../../../frontend/js/domain/libraries.js'), 'utf8'), context);
  return { context, nodes };
}
test('bibliotecas só carregam por pedido; consumidores concorrentes partilham o recurso', async () => {
  const { context, nodes } = browser();
  assert.equal(nodes.length, 0);
  const a = vm.runInContext('loadLibrary("xlsx")', context);
  const b = vm.runInContext('loadLibrary("xlsx")', context);
  assert.equal(nodes.length, 1); assert.equal(nodes[0].src, '/js/vendor/xlsx-0.20.3.min.js');
  context.window.XLSX = {}; nodes[0].onload();
  await Promise.all([a, b]);
  await vm.runInContext('loadLibrary("xlsx")', context);
  assert.equal(nodes.length, 1);
});
test('falha de rede remove recurso incompleto e permite nova tentativa', async () => {
  const { context, nodes } = browser();
  const first = vm.runInContext('loadLibrary("chart")', context);
  nodes[0].onerror();
  await assert.rejects(first, /Não foi possível/);
  assert.equal(nodes[0].removed, true);
  const retry = vm.runInContext('loadLibrary("chart")', context);
  assert.equal(nodes.length, 2);
  assert.equal(nodes[1].src, '/js/vendor/chart.js-4.4.0.umd.js');
  context.window.Chart = function() {}; nodes[1].onload(); await retry;
});
test('plugin de tabelas PDF carrega depois do jsPDF', async () => {
  const { context, nodes } = browser();
  const pending = vm.runInContext('loadLibrary("pdf")', context);
  assert.equal(nodes.length, 1); assert.match(nodes[0].src, /^\/js\/vendor\/jspdf-4\.2\.1\./);
  context.window.jspdf = { jsPDF: { API: {} } }; nodes[0].onload();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.length, 2); assert.match(nodes[1].src, /^\/js\/vendor\/jspdf-autotable-5\.0\.8\./);
  context.window.jspdf.jsPDF.API.autoTable = function() {}; nodes[1].onload(); await pending;
});
test('as bibliotecas e as letras vêm todas da app; as folhas de letras apontam para ficheiros que existem', () => {
  const frontend = path.resolve(__dirname, '../../../frontend');
  const sources = ['index.html', 'plataforma.html', 'public-reservation.html', 'pre-checkin.html', 'reservation-status.html', 'public-success.html', 'test-reservation.html', 'js/domain/libraries.js', 'css/v2/aparencia.css'];
  for (const name of sources) {
    const text = fs.readFileSync(path.join(frontend, name), 'utf8');
    assert.doesNotMatch(text, /unpkg|jsdelivr|cdnjs|googleapis|gstatic/, name);
    for (const [file] of text.matchAll(/\/(?:js|css)\/vendor\/[\w./-]+/g)) assert.ok(fs.existsSync(path.join(frontend, file)), `${name}: ${file}`);
  }
  const flags = path.join(frontend, 'css/vendor/flag-icons-7.5.0');
  const flagSheet = fs.readFileSync(path.join(flags, 'flag-icons.min.css'), 'utf8');
  assert.doesNotMatch(flagSheet, /https?:/);
  for (const [, file] of flagSheet.matchAll(/url\(([^)]+)\)/g)) assert.ok(fs.existsSync(path.join(flags, file)), file);
  // Cada letra da página incorporada tem folha, ficheiros e licença.
  const embed = fs.readFileSync(path.resolve(__dirname, '../services/embedStyle.js'), 'utf8');
  const names = [...embed.slice(embed.indexOf('const FONTS'), embed.indexOf('const CHOICE_FONTS')).matchAll(/^ {2}'?([A-Z][\w ]+?)'?: '/gm)].map(m => m[1]);
  assert.equal(names.length, 33);
  const dir = path.join(frontend, 'css/vendor/fontes');
  for (const name of names) {
    const slug = name.toLowerCase().replaceAll(' ', '-');
    const css = fs.readFileSync(path.join(dir, `${slug}-6.0.0.css`), 'utf8');
    const files = [...css.matchAll(/url\("([^"]+)"\)/g)].map(m => m[1]);
    assert.ok(css.includes(`font-family: "${name}"`) && files.length, name);
    for (const file of files) assert.ok(fs.existsSync(path.join(dir, file)), file);
    assert.ok(fs.existsSync(path.join(dir, 'licencas', `${slug}.txt`)), name);
  }
});
