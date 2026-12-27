# Consola por áreas — 11/11/2026

Trabalho sobre `claude/adoring-ride-pchzjc` (a393db1), juntamente com o lote C.
Desde 26/12/2026 a barra lateral tem cinco áreas (antes eram nove); as páginas
de cada uma estão na navegação da própria área. Nenhuma página foi apagada e
todos os endereços anteriores continuam a funcionar. A arrumação está em
`frontend/js/plataforma/areas.js`: uma área só aparece a quem pode abrir pelo
menos uma das suas páginas.

## Funções disponíveis

| Área | Páginas e funções |
| --- | --- |
| Hoje | Lista única do que há para fazer, quatro números e o sistema numa linha; tarefas pessoais e quadro da equipa |
| Clientes | Estabelecimentos e ficha; acompanhamento (contactos, responsável, próxima ação); subscrições, pagamentos e resumo financeiro (receita mensal contratada, valores por receber) |
| Suporte | Pedidos e conversas; respostas guardadas; bugs e sugestões, com prioridade e ligação ao pedido e à versão |
| Vendas | Contactos, propostas, demonstrações e testes; campanhas, conteúdos por data, materiais, comunicados e resumo de marketing |
| Sistema | Estado e tarefas automáticas, incidentes, evolução (gráficos que estavam na entrada), utilização, manutenções, versões, exportação interna, equipa, pacotes, despesas, configurações e registo de ações |

**Hoje** (`services/platformToday.js`, `GET /api/platform/today`) ordena: falhas
do sistema e dos clientes, pedidos sem resposta, testes a acabar, tarefas da
própria pessoa, clientes em risco e tarefas da equipa com prazo em 7 dias. Cada
linha tem uma ação e só aparece a quem tem o cargo respetivo. Enquanto a
plataforma não cobrar, não mostra valores nem clientes a pagar.

**Ficha do cliente:** uma só página com o motivo do risco, arranque, plano,
conversas e notas, estado, integrações, equipa, registos das outras áreas e
utilização. `?area=` dos separadores antigos leva à secção certa. Sem uma
subscrição registada à mão, mostra «Sem cobrança nesta fase».

**Estado do sistema:** o último resultado de cada tarefa fica em
`scheduled_task_runs` e sobrevive a um reinício. «Ainda sem execuções», «Por
correr desde o arranque», «Atrasada» e «Com falha» são estados diferentes.

Registos têm estados próprios, pesquisa e filtros, paginação de 50 linhas,
comentários com autor/data e ligações a cliente, responsável e origem.
Campanhas podem ter conteúdos e materiais; propostas ligam a contactos;
pagamentos ligam a subscrições; bugs ligam a pedidos e versões. As tarefas
continuam num quadro único, com área, cliente, pedido e registo de origem.
A lista de conteúdos é ordenada pela data de publicação e permite filtrar por mês;
não é uma grelha de mês com arrastar publicações. Finanças permite filtrar pela
data do movimento; a estimativa de receita mensal usa sempre as subscrições ativas.

As referências são verificadas no servidor, incluindo a coerência entre
clientes. A edição exige a revisão atual do registo (409 quando outra pessoa
já o alterou). Registos com dependentes não podem ser apagados sem desligar
as referências. Registos financeiros conservam-se: são anulados/cancelados,
não eliminados. «Exportar CSV» leva todos os registos do filtro (até 10 000; se
houver mais, a última linha e a página dizem-no), com valores em euros, proteção de
células que pudessem ser interpretadas como fórmulas e registo na auditoria.

## Acessos comerciais

- **Demonstração:** cria uma organização nova e independente com uma casa,
  três hóspedes/reservas e uma despesa fictícios. Nenhum dado é copiado de um
  cliente real. Não se partilha o mesmo ambiente entre interessados.
- **Teste privado:** cria uma organização vazia para os dados do cliente.
- Ambos são criados por Administração ou Marketing, com nome, email,
  contacto comercial opcional, pacote opcional e prazo de 1 a 90 dias.
- O convite de proprietário é válido por 7 dias e partilhado manualmente.
  O token é guardado como hash; não aparece na auditoria ou exportação interna.
  Pode ser renovado antes da aceitação, invalidando o anterior.
- O prazo começa na primeira sessão criada (aceitação/login), separadamente
  da validade do convite. Só criar ou visualizar o acesso na consola não o inicia.
- Expiração ou encerramento bloqueiam pedidos autenticados, incluindo sessões
  que já estavam abertas. É possível sair ou mudar de organização; uma pessoa
  com outro espaço ativo consegue continuar a entrar nesse espaço.
- Prolongar repõe o acesso encerrado/expirado. Antes da primeira entrada,
  a duração total não pode ultrapassar 90 dias; depois pode prolongar de 1 a
  90 dias por operação. Prolongar não reativa uma organização suspensa.
- Converter um teste privado é exclusivo da Administração: mantém a organização,
  utilizadores e dados, muda o estado para Ativo e o contacto para Ganho.
  A conversão não subscreve nem cobra automaticamente um pacote financeiro.
- Uma demonstração não é convertida com os dados fictícios: criar o teste
  privado a partir do mesmo contacto comercial, para começar limpo.
- A tarefa `trial_followups` corre de hora a hora e cria uma tarefa Comercial
  quando faltam três dias (ou o prazo já passou), com o responsável do contacto,
  se ainda tiver acesso. Não duplica a tarefa. Encerrar/converter conclui-a;
  prolongar atualiza o prazo e reabre-a. Sem responsável, aparece na equipa.

Nas demonstrações são bloqueados OAuth/email, escrita Google Tasks/push,
leitura de talões por API e importação de backups reais. Os transportes de
email e push e a disponibilidade Stripe também verificam o modo/expiração,
e as páginas públicas não expõem demonstrações nem testes expirados.
Google Tasks/Calendar deixam de considerar válidas as ligações desses acessos.
O utilizador vê uma faixa que identifica o ambiente e o prazo. Os acessos
não são apagados automaticamente ao expirar.

## Permissões

Cada pessoa pode ter vários cargos (Administração, Marketing e comercial,
Suporte) e as permissões somam-se (ver `CONSOLA-LOTE-C.md`). Administração
mantém acesso completo. Marketing pode gerir contactos, propostas,
acompanhamento, campanhas, conteúdos, materiais, bugs/sugestões,
demonstrações/testes, tarefas e comunicados. Suporte vê e responde aos pedidos
de suporte e gere bugs/sugestões e tarefas. Fora da Administração ninguém vê
Finanças, Equipa, Configurações, exportação integral, registo de ações nem
diagnóstico; os pedidos de suporte e anexos são só do Suporte. A API aplica as
mesmas regras quando alguém tenta abrir um endereço diretamente. Tarefas
financeiras/administrativas só aparecem à Administração, nem podem ser
abertas/editadas por identificador.

A página Equipa permite escolher um ou mais cargos de pessoas que já estão autorizadas
pela marca `platform_admin` e por `PLATFORM_ADMIN_EMAILS`. Não permite retirar
o próprio cargo de Administração. Atribuir cargos fecha desbloqueios anteriores.
Contas novas/autorização no ambiente continuam pelo procedimento de servidor
em `CONSOLA-LOTE-C.md`; a interface não permite contornar a lista de acesso.

## Limites deliberados

- Finanças é um controlo interno manual em EUR. Não emite faturas, não executa
  cobranças, não reconcilia extratos e não gera movimentos automaticamente.
  A receita mensal contratada normaliza anuidades por 12, sem efeitos contabilísticos.
- A aprovação/publicação de conteúdos e a publicação de versões são estados
  de acompanhamento interno; não publicam em redes sociais nem instalam código.
- Materiais são ligações HTTP(S) a ficheiros, não armazenamento de ficheiros.
- Exportação interna JSON inclui registos/comentários, tarefas/comentários e
  configurações informativas. Não é uma cópia completa ou um mecanismo de restauro;
  não inclui bases dos clientes, anexos ou credenciais do sistema. Cópias e
  restauro da instância seguem `OPERACOES.md` e devem ser executados pelo operador.
- Email de contacto é informativo. Email da empresa, IA e configuração inicial
  guiada continuam adiados. Criar contas comerciais por convite já funciona.

## Validação

```sh
cd backend/src
npm run check
node --test --test-concurrency=1
npm run test:departments
BROWSER_ENGINE=webkit npm run test:departments
npm run test:console
```

O teste novo de servidor cobre permissões, ligações entre clientes, revisões
concorrentes, valores em cêntimos, exportação/auditoria, isolamento, convites,
restrições externas, expiração/prolongamento/conversão, acompanhamento e
login com vários espaços. O teste browser exercita CRM/propostas,
campanhas/tarefas, recebimentos/ficha de cliente, convite de demonstração e
comentários, mais 23 páginas a 1280/360 px nos três aspetos (138 combinações).
`check-console-areas.cjs` (em `test:console`) cobre os endereços antigos, Hoje, a
ficha, os cargos, o teclado, o CSV completo e a ausência de pedidos externos.
As verificações utilizam bases descartáveis e dados fictícios; não ligam
serviços externos. A CI inclui Chromium e WebKit.
