# SIBA — boletins de alojamento

Comunicação de hóspedes estrangeiros à UCFE pelo Web Service oficial. **Estado:
só o motor (servidor e API). Não há ecrãs e nunca foi experimentado com o serviço
oficial; os testes usam um serviço a fingir.**

Fontes: [modos de envio](https://siba.ssi.gov.pt/ajuda/modos-de-envio/),
[perguntas frequentes](https://siba.ssi.gov.pt/ajuda/perguntas-frequentes/) e
[tabela de países](https://siba.ssi.gov.pt/s/documentacao/DocPaisesNH.aspx),
lidas em 26/12/2026.

## Registar e ativar

1. No portal do SIBA, «Inscrição»: uma por estabelecimento, com o modo de envio
   **Web Services**. Quem já está registado noutro modo pede a mudança a
   `siba@ssi.gov.pt`. O SIBA avisa que não se deve misturar o envio pelo portal e
   por Web Service sem falar primeiro com a UCFE.
2. A UCFE envia o número do estabelecimento (o primeiro é «00») e a chave.
3. O proprietário grava a configuração (`PUT /api/siba/config`). Os dados da
   unidade têm de ser iguais aos do registo: **morada, telefone e contacto enviados
   no ficheiro substituem os que a UCFE tem**.
4. Ensaiar com `environment: "test"` e poucos boletins.
5. Passar a `"production"`. O que só foi enviado para testes volta a «por enviar».
6. Só depois ligar o envio automático (`auto_send`), desligado de origem.

Uma organização com vários registos tem uma configuração por alojamento; vale a do
alojamento, depois a do alojamento principal e por fim a da organização. Só contam
entradas e saídas a partir de `start_date` (no máximo 60 dias atrás).

O ambiente de testes da aplicação (staging) e as demonstrações nunca enviam. O
endereço oficial de produção só é usado com `NODE_ENV=production`. O ensaio faz-se,
por isso, no servidor de produção com `environment: "test"`, ou numa máquina local.

## Estados

| Estado | Significado |
| --- | --- |
| `missing_data` | Faltam ou estão errados dados do hóspede (`issues` diz quais). |
| `pending` | Pronto, por enviar (ou à espera do dia). |
| `sending` | A ser enviado neste momento. |
| `uncertain` | «A confirmar»: não houve resposta clara e pode ter sido recebido. Só volta a sair com confirmação. |
| `sent` | Aceite pelo SIBA (`channel: webservice`) ou marcado pela equipa (`manual`). |
| `rejected` | Recusado; volta a `pending` quando os dados do hóspede mudam, ou reenvia-se à mão. |
| `failed` | O serviço não estava disponível. No automático tenta de novo entre 5 minutos e 24 horas depois, até 8 vezes. |

Depois de comunicado, `review` assinala `data_changed`, `cancelled`,
`person_removed` ou `not_foreign`. O serviço não tem anulação: trata-se com a UCFE.
Reservas canceladas perdem os boletins que não saíram.

## API

`/api/siba`, proprietário e gestores; `config` só o proprietário; o funcionário
recebe 403. Resposta `{ success, data, pagination? }`; os erros trazem `error` e,
quando ajuda, `code` e `details` (`details.reason` ou `details.field`).

| Pedido | Efeito |
| --- | --- |
| `GET /summary` | Contagens por estado, avisos, próximo prazo, estabelecimentos. |
| `GET /bulletins` | Lista. Filtros `state` (vários com vírgula), `kind`, `accommodation_id`, `reservation_id`, `from`, `to`, `attention=1`; `sort` (`deadline`, `event_date`, `sent_at`, `updated_at`), `direction`, `page`, `limit` (até 100). |
| `GET /bulletins/:id`, `POST /bulletins/:id/validate` | Um boletim recalculado, com `preview` e `history`. |
| `POST /bulletins/:id/send` | Envia. `{ "confirm_resend": true }` para um «a confirmar» ou já comunicado. |
| `POST /send-pending` | Envia até 25 prontos: `{ sent, rejected, failed, uncertain, skipped, remaining, stopped }`. |
| `POST /bulletins/:id/mark-communicated` | Comunicado fora da aplicação. |
| `POST /bulletins/:id/reopen` | Desfaz a marcação manual. |
| `POST /bulletins/:id/acknowledge` | Dá por visto o aviso `review`. |
| `GET /history` | Tentativas e marcações (`page`, `limit`, `bulletin_id`). |
| `GET /config`, `PUT /config`, `DELETE /config/:id` | Configurações. O `PUT` só muda os campos enviados. |

A chave (`access_key`) só entra: é guardada cifrada e a API devolve apenas
`has_access_key`. `null` apaga-a, e mudar o NIPC ou o estabelecimento também.

## Regras aplicadas

- Um boletim por pessoa estrangeira, de qualquer idade e também da União Europeia;
  só a nacionalidade portuguesa fica de fora. Lugares da reserva sem nome aparecem
  como `missing_data`.
- Prazo: terceiro dia útil depois da data, sem contar o próprio dia. Não são úteis
  sábados, domingos e feriados nacionais (com Sexta-Feira Santa, Páscoa e Corpo de
  Deus). Carnaval e feriados municipais contam como úteis, o que encurta o prazo.
- Nomes em maiúsculas, com os acentos aceites; os outros são convertidos (Ü→U,
  Ñ→N, ß→SS) e cortados aos 40 caracteres. Alfabetos não latinos têm de ser
  escritos como no documento. Um só nome vai no apelido.
- Passaporte é `P`, cartão de cidadão/BI é `B`, o resto é `O`. Sem dia ou mês de
  nascimento vale 1 de janeiro ou o dia 1.
- Países pela tabela do SIBA. A Alemanha é `D`. Territórios fora da tabela (ex.:
  Gibraltar, Gronelândia) ficam por corrigir: escolher o país do documento.
- Automático: entrada só depois do check-in marcado, saída só depois do check-out.

## Pressupostos por confirmar no ensaio

- A documentação não descreve uma operação de saída. Assume-se um boletim novo, com
  os mesmos dados e `Data_Saida`, enviado a partir do dia da saída e depois da
  entrada. A entrada vai sem `Data_Saida`.
- `Numero_Ficheiro` é seguido por NIPC, estabelecimento e ambiente, começa em 1 (ou
  em `next_file_number`) e recomeça depois de 99999. Uma tentativa falhada gasta o número.
- Um boletim por ficheiro, para uma recusa não prender as outras pessoas.
- A localidade de residência é obrigatória na tabela de campos e opcional nas
  perguntas frequentes: em falta, segue vazia, com aviso.
- Uma saída antecipada só conta se a data de saída da reserva for alterada.
- Não há lista oficial dos códigos de recusa: mostra-se a explicação recebida.

## Dados pessoais e recuperação

- A fila não guarda nomes, documentos nem nascimentos: só datas, estado e resumos
  criptográficos. O XML é construído no momento e não fica guardado. As respostas
  são guardadas sem os dados do hóspede.
- Apagar a reserva ou a organização apaga os boletins e comprovativos. A
  anonimização está descrita em [operações](OPERACOES.md).
- A cópia de segurança (versão 11) leva a fila e a configuração **sem a chave**. No
  restauro, o que a instalação já comunicou prevalece sobre a cópia, e o envio
  automático fica desligado.
- Tarefa `siba` (15 minutos, `SIBA_INTERVAL_MS`): atualiza a fila, recupera envios
  interrompidos e, se ligado, envia. Aparece no estado do sistema.
