// Países aceites pelo SIBA (tabela ICAO publicada em
// https://siba.ssi.gov.pt/s/documentacao/DocPaisesNH.aspx, lida em 26/12/2026;
// «não serão aceites outras tabelas»). Atenção: a Alemanha é «D», não «DEU».
// A base guarda o nome do país em português: aqui passa-se do nome (português,
// inglês ou alternativo) ou do código ISO para o código do SIBA.
const OFFICIAL = `AFG:AF ALB:AL DZA:DZ AND:AD AGO:AO ATG:AG ARG:AR ARM:AM AUS:AU AUT:AT AZE:AZ BHS:BS BHR:BH BGD:BD BRB:BB BLR:BY
PLW:PW BEL:BE BLZ:BZ BEN:BJ BMU:BM BTN:BT BOL:BO BIH:BA BWA:BW BRA:BR BRN:BN BGR:BG BFA:BF MMR:MM BDI:BI KHM:KH CMR:CM CAN:CA CPV:CV
CAF:CF TCD:TD CHL:CL CHN:CN COL:CO COM:KM COG:CG COK:CK CRI:CR HRV:HR CZE:CZ CUB:CU CYP:CY DNK:DK DJI:DJ DMA:DM DOM:DO TLS:TL ECU:EC
EGY:EG SLV:SV GNQ:GQ ERI:ER EST:EE ETH:ET FJI:FJ FIN:FI FRA:FR GAB:GA GMB:GM GEO:GE D:DE GHA:GH GRC:GR GRD:GD GUM:GU GTM:GT GIN:GN
GNB:GW GUY:GY HTI:HT HND:HN HKG:HK HUN:HU ISL:IS IND:IN IDN:ID IRN:IR IRQ:IQ IRL:IE ISR:IL ITA:IT CIV:CI JAM:JM JPN:JP JOR:JO KAZ:KZ
KEN:KE KIR:KI PRK:KP KOR:KR RKS:XK KWT:KW KGZ:KG LAO:LA LVA:LV LBN:LB LSO:LS LBR:LR LBY:LY LIE:LI LTU:LT LUX:LU MAC:MO MKD:MK MDG:MG
MWI:MW MYS:MY MDV:MV MLI:ML MLT:MT MHL:MH MRT:MR MUS:MU MYT:YT MEX:MX FSM:FM MDA:MD MCO:MC MNG:MN MSR:MS MNE:ME MAR:MA MOZ:MZ NAM:NA
NRU:NR NPL:NP NLD:NL NCL:NC NZL:NZ NIC:NI NER:NE NGA:NG NIU:NU NOR:NO OMN:OM PAK:PK PSE:PS PAN:PA PNG:PG PRY:PY PER:PE PHL:PH POL:PL
PRT:PT PRI:PR QAT:QA COD:CD REU:RE ROU:RO RUS:RU RWA:RW STP:ST VCT:VC WSM:WS SMR:SM SAU:SA SEN:SN SRB:RS SYC:SC SLE:SL SGP:SG SVK:SK
SVN:SI SLB:SB SOM:SO ZAF:ZA SSD:SS ESP:ES LKA:LK KNA:KN LCA:LC SDN:SD SUR:SR SWZ:SZ SWE:SE CHE:CH SYR:SY TWN:TW TJK:TJ TZA:TZ THA:TH
TGO:TG TON:TO TTO:TT TUN:TN TUR:TR TKM:TM TUV:TV UGA:UG UKR:UA ARE:AE GBR:GB URY:UY USA:US UZB:UZ VUT:VU VAT:VA VEN:VE VNM:VN YEM:YE
ZMB:ZM ZWE:ZW`.split(/\s+/).map(pair => pair.split(':'));

// Os mesmos nomes alternativos das listas do frontend (domain/countries.js e
// hospedes/paises.js), e o «DEU» que alguém possa ter escrito.
const ALIASES = {
  DE: ['DEU', 'Deutschland'],
  GB: ['UK', 'Inglaterra', 'England', 'Escócia', 'Scotland', 'Gales', 'País de Gales', 'Wales', 'Great Britain', 'Grã-Bretanha', 'Britain'],
  US: ['EUA', 'U.S.A.', 'United States of America', 'Estados Unidos da América', 'América', 'America'],
  NL: ['Holanda', 'Holland', 'Nederland'], CZ: ['República Checa', 'Czech Republic', 'Czechia', 'Chéquia'],
  TR: ['Turkey', 'Türkiye'], AE: ['Emirados Árabes', 'UAE', 'Dubai'], BA: ['Bósnia', 'Bósnia Herzegovina'],
  MK: ['Macedónia'], ES: ['España'], IT: ['Italia'], AT: ['Österreich'], CH: ['Schweiz', 'Suisse', 'Svizzera'],
  CI: ['Ivory Coast', 'Costa do Marfim'], KR: ['South Korea', 'Korea', 'Coreia do Sul'], KP: ['North Korea', 'Coreia do Norte'],
  MM: ['Burma', 'Birmânia'], CV: ['Cape Verde'], SZ: ['Swaziland', 'Essuatíni', 'Suazilândia'],
  CD: ['Congo-Kinshasa', 'DR Congo'], CG: ['Congo'], MO: ['Macau', 'Macao'], VA: ['Vaticano', 'Vatican'], BH: ['Barém', 'Bahrein'], RU: ['Federação Russa'],
};

const fold = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

const names = Object.fromEntries(['pt-PT', 'pt', 'en'].map(locale => [locale, new Intl.DisplayNames([locale], { type: 'region' })]));
const index = new Map();
const byCode = new Map();
for (const [code, iso2] of OFFICIAL) {
  byCode.set(code, { code, iso2, name: names['pt-PT'].of(iso2) || code });
  for (const name of [code, iso2, ...Object.values(names).map(n => n.of(iso2)), ...(ALIASES[iso2] || [])]) index.set(fold(name), code);
}

// Código do SIBA, ou null (país desconhecido ou fora da tabela oficial).
const toSiba = value => index.get(fold(value)) || null;
const countryName = code => byCode.get(code)?.name || null;

const list = () => [...byCode.values()].map(({ iso2, name }) => ({ iso2: iso2.toLowerCase(), name }));

module.exports = { toSiba, countryName, list, CODES: OFFICIAL.map(([code]) => code) };
