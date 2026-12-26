// Estrutura da consola: cinco áreas na barra lateral e as páginas de cada uma na
// navegação da própria área. Os endereços não mudam com a arrumação.
// `cap`: capacidade que a página exige (services/platformAccess.js); esconder é
// só conveniência, a API aplica as mesmas regras. `dept`: departamento do
// catálogo (services/platformCatalog.js), quando a página depende dele.
(() => {
const page = (key, path, title, name, extra = {}) => ({ key, path, title, page: name, cap: 'read', ...extra });
const record = (key, path, title, kind, dept, cap, preset) => page(key, path, title, 'workspace', { kind, dept, cap, preset });

const groups = [
  { area: 'hoje', title: 'Hoje', icon: 'list-checks', items: [
    page('geral', '/plataforma', 'Hoje', 'hoje'),
    page('minhas', '/plataforma/minhas-tarefas', 'As minhas tarefas', 'tarefas'),
    page('tarefas', '/plataforma/tarefas', 'Tarefas da equipa', 'tarefas'),
  ] },
  { area: 'clientes', title: 'Clientes', icon: 'building-2', items: [
    page('clientes', '/plataforma/clientes', 'Estabelecimentos', 'clientes'),
    record('profiles', '/plataforma/clientes/acompanhamento', 'Acompanhamento', 'profile', 'clients', 'read'),
    record('subscriptions', '/plataforma/financas/subscricoes', 'Subscrições', 'subscription', 'finance', 'admin'),
    record('payments', '/plataforma/financas/pagamentos', 'Pagamentos', 'entry', 'finance', 'admin', 'income'),
    page('finance', '/plataforma/financas', 'Resumo financeiro', 'workspaceDashboard', { dept: 'finance', cap: 'admin' }),
  ] },
  { area: 'suporte', title: 'Suporte', icon: 'inbox', items: [
    page('suporte', '/plataforma/suporte', 'Pedidos', 'suporte', { cap: 'support' }),
    page('supportModels', '/plataforma/suporte/respostas', 'Respostas guardadas', 'workspaceReplies', { cap: 'support' }),
    record('issues', '/plataforma/produto/pedidos', 'Bugs e sugestões', 'issue', 'product', 'read'),
  ] },
  { area: 'vendas', title: 'Vendas', icon: 'handshake', items: [
    record('leads', '/plataforma/comercial/contactos', 'Contactos', 'lead', 'sales', 'sales'),
    record('proposals', '/plataforma/comercial/propostas', 'Propostas', 'proposal', 'sales', 'sales'),
    page('trials', '/plataforma/comercial/acessos', 'Demonstrações e testes', 'workspaceTrials', { cap: 'sales' }),
    record('campaigns', '/plataforma/marketing/campanhas', 'Campanhas', 'campaign', 'marketing', 'sales'),
    record('content', '/plataforma/marketing/conteudos', 'Conteúdos', 'content', 'marketing', 'sales'),
    record('materials', '/plataforma/marketing/materiais', 'Materiais', 'material', 'marketing', 'sales'),
    page('comunicados', '/plataforma/comunicados', 'Comunicados', 'comunicados', { cap: 'sales' }),
    page('marketing', '/plataforma/marketing', 'Resumo de marketing', 'workspaceDashboard', { dept: 'marketing', cap: 'sales' }),
  ] },
  { area: 'sistema', title: 'Sistema', icon: 'activity', items: [
    page('system', '/plataforma/operacoes', 'Estado do sistema', 'workspaceOperations'),
    page('incidentes', '/plataforma/incidentes', 'Incidentes', 'incidentes'),
    page('evolucao', '/plataforma/evolucao', 'Evolução', 'evolucao'),
    page('utilizacao', '/plataforma/utilizacao', 'Utilização', 'utilizacao', { cap: 'admin' }),
    record('maintenance', '/plataforma/operacoes/manutencoes', 'Manutenções', 'maintenance', 'operations', 'read'),
    record('releases', '/plataforma/produto/versoes', 'Versões', 'release', 'product', 'read'),
    page('exports', '/plataforma/operacoes/exportacoes', 'Exportação interna', 'workspaceExport', { cap: 'admin' }),
    page('team', '/plataforma/administracao/equipa', 'Equipa', 'workspaceTeam', { cap: 'admin' }),
    page('pacotes', '/plataforma/pacotes', 'Pacotes', 'pacotes', { cap: 'admin' }),
    record('expenses', '/plataforma/financas/despesas', 'Despesas', 'entry', 'finance', 'admin', 'expense'),
    page('settings', '/plataforma/administracao/configuracoes', 'Configurações', 'workspaceSettings', { cap: 'admin' }),
    page('registo', '/plataforma/registo', 'Registo de ações', 'registo', { cap: 'admin' }),
  ] },
];
const routes = groups.flatMap(group => group.items.map(item => ({ area: group.area, ...item })));
// Definições da pessoa (conta, aspeto, versão, sessão): não é uma área de trabalho.
routes.push({ area: null, key: 'definicoes', path: '/plataforma/definicoes', title: 'Definições', page: 'definicoes', cap: 'read' });

const listRoute = kind => routes.find(r => r.kind === kind);
function recordHref(kind, id) {
  const route = listRoute(kind);
  return route ? `${route.path}/${encodeURIComponent(id)}` : '/plataforma';
}
AppModules.define('consola', { areas: { get: () => ({ groups, routes, listRoute, recordHref }) } });
})();
