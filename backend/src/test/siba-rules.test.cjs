// SIBA: regras puras — prazo e feriados, caracteres, países, campos do boletim,
// XML validado pelo esquema oficial (xmllint, quando existe) e leitura da resposta.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const rules = require('../services/sibaRules');
const countries = require('../services/sibaCountries');
const xml = require('../services/sibaXml');

const PERSON = { name: 'Jürgen Müller Groß', first_name: 'Jürgen', last_name: 'Müller Groß', nationality: 'Alemanha', birth_date: '1980-05-17', birth_city: 'Köln 1',
  document_type: 'passaporte', document_number: 'c01-x00t 47', document_issuer_country: 'Alemanha', residence_country: 'Suíça', city: 'Zürich' };
const UNIT = { nipc: '500000000', establishment: 0, name: "CASA D'ÁGUA & FILHOS <1>", abbreviation: 'CASA', address: 'RUA INVENTADA 1', city: 'LISBOA', postalCode: '1000', postalZone: '001',
  phone: '210000000', fax: '', contactName: 'ANA SINTÉTICA', contactEmail: 'siba@example.invalid' };

test('Páscoa e feriados nacionais, fixos e móveis', () => {
  assert.deepEqual([2024, 2025, 2026, 2027, 2038].map(rules.easter), ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25']);
  for (const day of ['2026-01-01', '2026-04-03', '2026-04-05', '2026-04-25', '2026-05-01', '2026-06-04', '2026-06-10', '2026-08-15', '2026-10-05', '2026-11-01', '2026-12-01', '2026-12-08', '2026-12-25']) {
    assert.ok(rules.isHoliday(day), day);
  }
  // Carnaval, Véspera de Natal e Santo António (municipal) contam como dias úteis.
  for (const day of ['2026-02-17', '2026-12-24', '2026-06-12']) assert.ok(rules.isWorkingDay(day), day);
});

test('prazo: três dias úteis inteiros a seguir à data', () => {
  assert.equal(rules.deadlineFor('2026-09-07'), '2026-09-10', 'segunda → quinta');
  assert.equal(rules.deadlineFor('2026-09-10'), '2026-09-15', 'quinta → terça');
  assert.equal(rules.deadlineFor('2026-09-12'), '2026-09-16', 'sábado → quarta');
  assert.equal(rules.deadlineFor('2026-04-02'), '2026-04-08', 'Sexta-Feira Santa e Páscoa');
  assert.equal(rules.deadlineFor('2026-06-03'), '2026-06-09', 'Corpo de Deus');
  assert.equal(rules.deadlineFor('2026-12-24'), '2026-12-30', 'Natal');
  assert.equal(rules.deadlineFor('2026-12-30'), '2027-01-05', 'Ano Novo');
});

test('«hoje» é o dia de Lisboa', () => {
  assert.equal(rules.today(new Date('2026-07-01T23:30:00Z')), '2026-07-02');
  assert.equal(rules.today(new Date('2026-01-01T23:30:00Z')), '2026-01-01');
});

test('transliteração: só os caracteres que o SIBA aceita', () => {
  const t = value => rules.transliterate(value).text;
  assert.equal(t('  jürgen   müller '), 'JURGEN MULLER');
  assert.equal(t('Peña Ibáñez'), 'PENA IBÁNEZ');
  assert.equal(t('João Conceição'), 'JOÃO CONCEIÇÃO');
  assert.equal(t('Groß Æbelø Łukasz Þór'), 'GROSS AEBELO LUKASZ THÓR');
  assert.equal(t('O’Brien–Smith, Jr. 3'), "O'BRIEN-SMITH JR");
  assert.equal(t('Hélène Lefèvre Noël'), 'HÉLENE LEFEVRE NOEL');
  assert.equal(t('Đặng Şahin Čapek ı'), 'DANG SAHIN CAPEK I');
  assert.match(t('Ünïcödé Ñandú Àgnès'), /^[A-ZÇÃÁÀÉÊÍÕÔÓÚ' -]+$/);
  assert.equal(rules.transliterate('José').unsupported, false, 'acento decomposto');
  assert.equal(rules.transliterate('Иван').unsupported, true);
  assert.equal(rules.transliterate('李雷').unsupported, true);
});

test('países: tabela oficial, nomes PT/EN e todos os da aplicação reconhecidos ou assinalados', () => {
  assert.equal(countries.CODES.length, 208);
  assert.equal(countries.toSiba('Alemanha'), 'D');
  assert.equal(countries.toSiba('Germany'), 'D');
  assert.equal(countries.toSiba('DE'), 'D');
  assert.equal(countries.toSiba('reino unido'), 'GBR');
  assert.equal(countries.toSiba('Kosovo'), 'RKS');
  assert.equal(countries.toSiba('Portugal'), 'PRT');
  assert.equal(countries.toSiba('Atlântida'), null);
  assert.equal(countries.toSiba(''), null);
  const source = fs.readFileSync(path.join(__dirname, '../../../frontend/js/domain/countries.js'), 'utf8');
  const codes = /const CODES = '([^']+)'/.exec(source)[1].split(' ');
  const names = new Intl.DisplayNames(['pt-PT'], { type: 'region' });
  const missing = codes.filter(code => !countries.toSiba(names.of(code)));
  // Territórios sem código na tabela do SIBA: a equipa tem de escolher o país do documento.
  assert.deepEqual(missing, 'AI AS AW AX BL BQ BV CC CW CX EH FK FO GF GG GI GL GP HM IM IO JE KY MF MP MQ NF PF PM PN SH SJ SX TC TK UM VG VI WF'.split(' ').filter(c => codes.includes(c)));
  const wizard = fs.readFileSync(path.join(__dirname, '../../../frontend/js/features/hospedes/paises.js'), 'utf8');
  const listed = [...wizard.slice(wizard.indexOf('const COUNTRIES'), wizard.indexOf('];')).matchAll(/name: '([^']+)'/g)].map(m => m[1]);
  assert.ok(listed.length > 60);
  assert.deepEqual(listed.filter(name => !countries.toSiba(name)), []);
});

test('campos do boletim: estrangeiro completo, português fora, nome único e nascimento sem dia', () => {
  const p = rules.buildPerson(PERSON, '2026-09-10');
  assert.equal(p.foreign, true); assert.deepEqual(p.issues, []);
  assert.deepEqual(p.fields, { Nacionalidade: 'D', Apelido: 'MULLER GROSS', Nome: 'JURGEN', Data_Nascimento: '1980-05-17', Local_Nascimento: 'KOLN 1',
    Documento_Identificacao: 'C01X00T47', Tipo_Documento: 'P', Pais_Emissor_Documento: 'D', Pais_Residencia_Origem: 'CHE', Local_Residencia_Origem: 'ZURICH' });
  assert.equal(rules.buildPerson({ ...PERSON, nationality: 'Portugal' }).foreign, false);
  const single = rules.buildPerson({ ...PERSON, name: 'Suharto', first_name: 'Suharto', last_name: '' });
  assert.deepEqual([single.fields.Apelido, single.fields.Nome], ['SUHARTO', '']);
  for (const [value, expected] of [['1980', '1980-01-01'], ['1980-00-00', '1980-01-01'], ['1980-05', '1980-05-01'], ['17-05-1980', '1980-05-17']]) assert.equal(rules.birthDate(value), expected);
  assert.deepEqual(['cc', 'bi', 'nie', 'outro', 'passport'].map(document_type => rules.buildPerson({ ...PERSON, document_type }).fields.Tipo_Documento), ['B', 'B', 'O', 'O', 'P']);
});

test('campos em falta ou errados são indicados um a um; localidade é só aviso', () => {
  const issues = (person, now) => rules.buildPerson(person, now).issues.map(i => `${i.field}:${i.code}`);
  assert.deepEqual(issues({ name: 'A B', nationality: 'França' }), ['birth_date:required', 'document_number:required', 'document_type:required', 'document_issuer_country:required', 'residence_country:required']);
  assert.deepEqual(issues({ ...PERSON, nationality: 'Atlântida' }), ['nationality:unknown_country']);
  assert.deepEqual(issues({ ...PERSON, document_number: 'A'.repeat(17) }), ['document_number:too_long']);
  assert.deepEqual(issues({ ...PERSON, birth_date: '2026-09-10' }, '2026-09-10'), ['birth_date:future']);
  assert.deepEqual(issues({ ...PERSON, last_name: 'Иванов' }), ['name:unsupported']);
  const unknown = rules.buildPerson({ ...PERSON, nationality: '', country: 'Portugal' });
  assert.equal(unknown.foreign, null, 'só o país não prova a nacionalidade portuguesa');
  const noCity = rules.buildPerson({ ...PERSON, city: '' });
  assert.deepEqual(noCity.issues, []); assert.equal(noCity.warnings[0].field, 'city');
});

const bulletin = extra => ({ ...rules.buildPerson(PERSON, '2026-09-10').fields, Data_Entrada: '2026-09-07', ...extra });
const files = {
  entrada: xml.buildMovimento({ unit: UNIT, bulletins: [bulletin()], fileNumber: 1, date: '2026-09-07' }),
  saida: xml.buildMovimento({ unit: { ...UNIT, contactEmail: null }, bulletins: [bulletin({ Data_Saida: '2026-09-09', Nome: '', Local_Nascimento: '', Local_Residencia_Origem: '' })], fileNumber: 99999, date: '2026-09-09' }),
};
test('XML: válido pelo BAL.XSD oficial', { skip: spawnSync('xmllint', ['--version']).error ? 'xmllint não instalado' : false }, () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-siba-xsd-'));
  const validate = content => {
    const file = path.join(temp, 'ba.xml'); fs.writeFileSync(file, content);
    return spawnSync('xmllint', ['--nonet', '--noout', '--schema', path.join(__dirname, 'fixtures/siba/bal.xsd'), file], { encoding: 'utf8' });
  };
  try {
    for (const [name, content] of Object.entries(files)) { const r = validate(content); assert.equal(r.status, 0, `${name}: ${r.stderr}`); }
    // O esquema apanha mesmo a ordem errada (o teste não passa por acaso).
    assert.notEqual(validate(files.entrada.replace(/(<Apelido>.*?<\/Apelido>)(<Nome>.*?<\/Nome>)/, '$2$1')).status, 0);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('XML: valores escapados, datas sem fuso, saída só no boletim de saída', () => {
  assert.ok(files.entrada.includes('<Nome>CASA D&apos;ÁGUA &amp; FILHOS &lt;1&gt;</Nome>'));
  assert.ok(files.entrada.includes('<Data_Entrada>2026-09-07T00:00:00</Data_Entrada>'));
  assert.ok(files.entrada.includes('<Estabelecimento>00</Estabelecimento>'));
  assert.ok(!files.entrada.includes('Data_Saida'));
  assert.ok(files.saida.includes('<Data_Entrada>2026-09-07T00:00:00</Data_Entrada><Data_Saida>2026-09-09T00:00:00</Data_Saida>'));
  assert.equal(xml.escape('a\u0000\u0008b\uFFFF]]>'), 'ab]]&gt;');
  const envelope = xml.buildEnvelope({ nipc: '500000000', establishment: 0, accessKey: '123', xml: files.entrada });
  assert.ok(envelope.includes('<Estabelecimento>0</Estabelecimento>'));
  assert.equal(Buffer.from(/<Boletins>(.*?)<\/Boletins>/.exec(envelope)[1], 'base64').toString('utf8'), files.entrada);
});

test('resposta: aceite, recusada, falha SOAP e conteúdo hostil', () => {
  const soap = result => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><EntregaBoletinsAlojamentoResponse xmlns="http://sef.pt/"><EntregaBoletinsAlojamentoResult>${result}</EntregaBoletinsAlojamentoResult></EntregaBoletinsAlojamentoResponse></soap:Body></soap:Envelope>`;
  assert.deepEqual(xml.parseResponse(soap('0')), { kind: 'accepted' });
  const error = '<ErrosBA xmlns="http://www.sef.pt/BAws"><RetornoBA><Codigo_Retorno>75</Codigo_Retorno><Descricao>Data &amp;amp; hora</Descricao></RetornoBA></ErrosBA>';
  assert.deepEqual(xml.parseResponse(soap(error.replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('&amp;amp;', '&amp;amp;'))), { kind: 'rejected', code: '75', description: 'Data & hora' });
  assert.equal(xml.parseResponse(soap(`<![CDATA[${error}]]>`)).code, '75');
  assert.deepEqual(xml.parseResponse('<s:Envelope><s:Body><s:Fault><faultcode>soap:Client</faultcode></s:Fault></s:Body></s:Envelope>'), { kind: 'fault', client: true });
  assert.deepEqual(xml.parseResponse('<s:Fault><faultcode>soap:Server</faultcode></s:Fault>'), { kind: 'fault', client: false });
  assert.deepEqual(xml.parseResponse(`<!DOCTYPE x [<!ENTITY a "aaaa">]>${soap('0')}`), { kind: 'unknown' });
  for (const body of ['', '<html>erro</html>', soap(''), soap('texto solto'), soap('00')]) assert.equal(xml.parseResponse(body).kind, 'unknown', body);
});
