# Roadmap de produto

> Âmbito de versões (24/10/2026): consultar a [classificação consolidada V1/V2](ESCOPO-V1-V2.md). Distingue requisitos de fiabilidade, correções mobile já concluídas e melhorias que podem acompanhar a 2.0.

> Atualização de 23/10/2026: concluída a [revisão funcional para fechar a 1.0](REVISAO-FUNCIONAL-2026-10-23.md), com reproduções atuais e critérios de conclusão. A suite geral de browser já passa e as 13 falhas mobile foram corrigidas; continuam pendentes os bloqueadores funcionais e operacionais identificados nessa revisão.

Roadmap vivo, revisto no repositório em 8 de outubro de 2026. A revisão local
não confirma o estado da publicação nem das validações em produção. As datas serão atribuídas
quando houver capacidade e acesso confirmado às plataformas externas.

## Critérios de prioridade

1. Conformidade legal e proteção de dados.
2. Fiabilidade da operação diária e prevenção de reservas duplicadas.
3. Redução de trabalho manual repetitivo.
4. Experiência do hóspede e crescimento de receita.

Cada integração nova deve ter fila durável, idempotência, auditoria, repetição
com limites, estado visível e reconciliação. Uma chamada externa bem-sucedida não
é, por si só, prova de sincronização permanente.

## Agora — estabilizar a base

### Plano registado em 8 de outubro de 2026

- [x] Concluir e registar a revisão de segurança, organização e emails no
  [relatório de revisão](REVISAO-2026-10-08.md).
- [ ] Corrigir os problemas prioritários confirmados nessa revisão, antes de
  fechar a publicação em preparação.
- [ ] Fechar a política de pagamentos e cancelamentos já implementada localmente:
  sinal, restante, consentimento, cobrança automática, avisos e reembolsos.
  A implementação existe, mas a publicação e a validação real não estão confirmadas.
- [ ] Acrescentar um painel de reconciliação para pagamentos incertos,
  tentativas bloqueadas há mais de 23 horas e reembolsos em revisão manual.
- [ ] Completar os checks HTTP, browser e desempenho; incorporar os novos
  cenários de política de pagamentos na CI; atualizar documentação.
- [ ] Rever o conjunto de alterações, fazer commit e preparar a publicação.
- [ ] Validar na conta Stripe Test real os pagamentos faseados, falhas,
  cancelamentos, reembolsos e repetição de webhooks.
- [ ] Validar uma cobrança Live pequena e o respetivo reembolso, numa etapa
  operacional própria e com autorização para movimentar dinheiro.
- [ ] Fechar as validações abaixo de Gmail/iPhone, Google Tasks, restauro,
  pré-check-in e reserva pública em dispositivos reais.

Ordem seguinte: segurança e fiabilidade → SIBA/UCFE → WhatsApp transacional →
channel manager → preços avançados, portal do proprietário e inbox unificada.
Datas e responsáveis ainda por atribuir. Um teste local não fecha uma validação
em produção.

### Validações operacionais pendentes

- Validar a correção das cores dos emails no Gmail para iPhone, numa conta
  Google, em modo claro e escuro. As novas capturas do utilizador confirmam
  melhoria do creme e do terracota. O refinamento sem moldura exterior, com
  cabeçalho compacto e tabela sem contornos está preparado localmente;
  confirmar numa mensagem nova no dispositivo antes de fechar.
  Ver [diagnóstico e critérios de validação](EMAIL-GMAIL.md).
- Confirmar a publicação da correção de remoção de Google Tasks, que já existe
  no código com testes, e confirmar que a migração
  `google_task_cleanup_queue` foi aplicada.
- Verificar em produção o ciclo: criar reserva, gerar tarefas, eliminar reserva,
  remover tarefas remotas e esvaziar a fila de limpeza.
- Fazer uma limpeza controlada dos possíveis Google Tasks órfãos criados antes
  da correção. Esses órfãos já não podem ser associados com segurança apenas a
  partir da base de dados atual; a operação precisa de pré-visualização e
  confirmação humana.
- Validar backups e um restauro completo, incluindo uploads e chave dos tokens.
- Concluir testes manuais de email real, pré-check-in e reserva pública em
  telemóvel.
- Pagamentos online Stripe: o código suporta Test e Live (Live só com
  `STRIPE_MODE=live` em produção). Executar a validação na conta de teste real,
  depois uma cobrança Live de valor baixo com reembolso, como descrito em
  [pagamentos Stripe](stripe-payments.md). Os cancelamentos com política já
  ordenam reembolsos na implementação local. Falta o painel de reconciliação
  para tentativas incertas e reembolsos que exigem intervenção manual.

## Em curso — SIBA/UCFE

Primeira integração estratégica recomendada por ter valor de conformidade:
comunicar as entradas e saídas de hóspedes estrangeiros ao SIBA/UCFE pelo Web
Service oficial, em três dias úteis. Descrição completa em [SIBA](SIBA.md).

O envio pela aplicação está desligado de origem (`SIBA_SENDING_ENABLED`): por agora
comunica-se à mão no portal, com a lista da aplicação.

Feito:

- configuração por organização ou por alojamento, com chave cifrada e separação
  entre testes e produção;
- validação dos dados, XML no formato oficial conferido com o XSD nos testes;
- fila durável de entradas e saídas, sem repetição às cegas, com recibo, erro
  legível, envio manual ou automático e marcação do que foi comunicado no portal;
- avisos de prazo e de recusa, cópia de segurança e anonimização;
- página SIBA em Hóspedes (por comunicar, dados em falta, comunicados), dados a
  copiar para o portal, correção de cada pessoa e Definições; os ecrãs do envio
  aparecem quando ele for ligado;
- residência e localidade no assistente de reservas, país emissor na ficha.

Falta:

- **ensaio no ambiente de testes oficial com credenciais reais: nunca foi
  experimentado com o serviço da UCFE**;
- pedir no pré-check-in o apelido em separado e a localidade de residência;
- decidir o prazo de conservação dos comprovativos.

## Seguinte — WhatsApp transacional

Começar pela WhatsApp Business Platform, diretamente ou através de um fornecedor
oficial, com mensagens estritamente operacionais:

- confirmação e alteração do estado da reserva;
- lembrete de pré-check-in e pagamento;
- instruções de chegada e código de acesso apenas quando as condições internas
  estiverem cumpridas;
- boas-vindas e lembrete de checkout.

O desenho deve incluir consentimento, modelos aprovados, preferências por
hóspede, webhook de entrega/leitura/falha, custos e fallback para email. Não enviar
documentos de identificação pelo WhatsApp.

Uma segunda fase pode acrescentar caixa de entrada partilhada, atribuição a
membros da equipa, histórico na reserva e respostas rápidas. Automação com IA só
depois de existir escalamento humano, limites claros e revisão de privacidade.

## Depois — canais de venda e preços

Objetivo: ultrapassar o iCalendar e sincronizar reservas, disponibilidade,
preços e restrições. O iCalendar já existe (importar e exportar datas, com aviso
de possível reserva dupla — ver `ARQUITETURA.md`), mas só leva datas e as
plataformas leem-no de algumas em algumas horas.

Modelo recomendado:

- Santa Paciência como fonte de verdade de preços, disponibilidade e restrições;
- reservas e alterações recebidas dos canais;
- inventário, preços e regras enviados para cada canal;
- mapeamento explícito de alojamentos e planos tarifários;
- suporte para markup por canal, ocupação, estadia mínima, stop-sell, CTA/CTD,
  impostos e moeda;
- webhooks, sincronização incremental e reconciliação periódica completa;
- painel com divergências e possibilidade de repetição segura.

O primeiro passo prático deve ser uma prova de conceito com um channel manager
ou agregador aprovado que já tenha acesso a Booking.com e Airbnb. A integração
direta com Booking.com depende normalmente do programa de Connectivity Partner;
o acesso direto à API Airbnb é ainda mais restrito e sujeito a parceria,
aprovação e requisitos funcionais. Só compensa investir em certificação direta
quando o número de propriedades e o volume justificarem o custo operacional.

## Mais tarde

- links de avaliação (Google, TripAdvisor) no email pós-estadia, por
  alojamento — hoje só existem as redes sociais do alojamento;
- opção para esconder tarefas/eventos concluídos nas vistas operacionais;
- motor de preços com regras sazonais, ocupação e recomendações auditáveis;
- portal do proprietário e relatórios programados;
- contabilidade/faturação certificada através de parceiro adequado;
- inbox unificada de email, WhatsApp e canais;
- API pública versionada para integrações autorizadas;
- aplicação móvel nativa apenas se a PWA não cobrir necessidades comprovadas.

## Fora do âmbito imediato

- chatbot autónomo a responder sem supervisão;
- sincronização bidirecional sem logs ou reconciliação;
- armazenamento de cópias de documentos em canais de mensagens;
- integração direta com todos os canais antes de validar um agregador;
- funcionalidades novas que não tenham dono operacional e métricas de sucesso.

## Referências oficiais

- [SIBA — modos de envio e Web Services](https://siba.ssi.gov.pt/ajuda/modos-de-envio/)
- [SIBA — prazos e perguntas frequentes](https://siba.ssi.gov.pt/ajuda/perguntas-frequentes/)
- [Meta — WhatsApp Business Platform Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/overview)
- [Meta — coleção oficial da WhatsApp Cloud API](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api)
- [Booking.com — Connectivity APIs](https://developers.booking.com/connectivity/docs)
- [Booking.com — Rates & Availability API](https://developers.booking.com/connectivity/docs/ari)
- [Airbnb — API Terms](https://www.airbnb.com/help/article/3418)

Estas fontes devem ser revistas antes de fechar âmbito ou datas, porque os
programas de parceiros, requisitos técnicos, preços e regras podem mudar.
