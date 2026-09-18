# API — Verificação de CPF e KYC

Documentação dos endpoints deste servidor (`server.js`) para consumo por outro
sistema (servidor-a-servidor). Para o fluxo completo pensado pro navegador
(geração de documento + envio à Didit), veja `README.md`; para subir isso num VPS,
veja `DEPLOY.md`.

## Autenticação

Todo endpoint `/api/*` exige um **Bearer token por cliente** — não uma chave fixa
compartilhada. Cada consumidor da API (cada parceiro, cada sistema integrado)
recebe seu próprio token, que pode ser revogado individualmente sem afetar os
outros. O servidor nunca guarda o valor em texto puro, só o hash SHA-256 dele
(tabela `api_tokens`) — o token só é mostrado uma vez, no momento em que é criado.

```
Authorization: Bearer <token>
```

Requisição sem o header, com token inválido ou com token revogado recebe `401`:

```json
{ "error": "Header \"Authorization: Bearer <token>\" ausente." }
```
```json
{ "error": "Token inválido, ausente ou revogado." }
```

### Gerenciando tokens

Dentro do container (ou com `node scripts/...` direto no host, se `DATABASE_URL`
apontar pro Postgres certo):

```bash
# Criar um token novo pra um cliente (copie o valor impresso — só aparece uma vez)
docker-compose exec app npm run token:create -- "Nome do cliente"

# Listar todos os tokens (sem expor o valor — só id, nome, uso, status)
docker-compose exec app npm run token:list

# Revogar um token pelo id (visto em token:list)
docker-compose exec app npm run token:revoke -- 3
```

Passe o token pro cliente por um canal seguro (nunca por e-mail em texto puro,
nunca commitado em repositório). A própria página de demo (`public/`) usa esse
mesmo mecanismo: o token dela fica em `DEMO_API_TOKEN` no `.env` do servidor e é
injetado no HTML na hora de servir a página — nunca fica hardcoded no JS estático.

## Limite de requisições

Os três endpoints de consulta de CPF (`/api/cpf`, `/api/legitimuz`, `/api/consulta`)
têm um limite de 20 requisições por minuto por cliente autenticado (cada chamada é
paga a um fornecedor externo). Acima do limite: `429`.

```json
{ "error": "Limite de requisições excedido. Tente novamente em breve." }
```

## Formato de erro

Erros inesperados (exceções não tratadas) sempre voltam como:

```json
{ "error": "mensagem", "details": { } }
```

---

## `POST /api/verificacao` — fluxo completo numa chamada só

**Recomendado pra integrar de outro sistema.** Faz tudo que o navegador faz em
várias etapas (consultar o CPF, gerar o documento CNH/RG, checar o IP, verificar o
documento e a selfie na Didit) numa única requisição — sem depender de nenhuma
página, canvas ou JavaScript de navegador. A imagem do documento é gerada no
próprio servidor (Node + `canvas`), a partir dos dados da NomadPay.

`multipart/form-data`:

| Campo | Obrigatório | Descrição |
|---|---|---|
| `cpf` | Sim | 11 dígitos (com ou sem máscara). |
| `foto` | Sim | Foto do rosto — usada tanto na foto do documento gerado quanto como selfie (prova de vida + face match), igual ao fluxo do navegador. |
| `claimedCountry` | Não | ISO-3 (ex.: `BRA`) pra checagem de IP. Deixe de fora se o IP observado não for do Brasil (mismatch faz a Didit devolver `"In Review"`). |

Por dentro, roda nessa ordem — qualquer bloqueio nas primeiras etapas interrompe
sem chegar nas próximas (não gasta chamada de IP se o CPF já estiver bloqueado,
não gasta chamada de documento se o IP for reprovado, etc.):

1. Consulta NomadPay + gate de compliance (mesmo de `GET /api/cpf`) — `403` se PEP/óbito.
2. Gera o documento (CNH ou RG, decidido pelos dados do CPF) a partir da `foto`.
3. `ip/risk/` na Didit.
4. `id-verification/` na Didit com o documento gerado.
5. Prova de vida + Face Search + Face Match na Didit, reaproveitando a mesma `foto`.

**Sucesso (`200`)** — mesmo formato de `POST /api/selfie`, com `tipo`/`nome` do
documento gerado e `ipAddress` a mais:

```json
{
  "tipo": "CNH",
  "nome": "GUILHERME HENRIQUE DE SOUZA JACOM",
  "ipAddress": "8.8.8.8",
  "vendorData": "guilherme-henrique-de-souza-jacom-22611292892",
  "liveness": { "liveness": { "status": "Approved", "...": "..." } },
  "faceSearch": { "status": "Approved", "...": "..." },
  "faceMatch": { "face_match": { "status": "Approved", "score": 99.43 } },
  "resumoCompleto": {
    "cpf": "22611292892",
    "consultaCompleta": { "nomad": { "found": true, "...": "..." }, "legitimuz": { "found": true, "...": "..." } },
    "ip": { "status": "Approved", "...": "..." },
    "document": { "status": "Approved", "...": "..." },
    "selfie": { "status": "Approved", "...": "..." },
    "arquivos": {
      "document_front": "/api/arquivos/22611292892/document_front",
      "document_back": "/api/arquivos/22611292892/document_back",
      "document_portrait": "/api/arquivos/22611292892/document_portrait",
      "selfie": "/api/arquivos/22611292892/selfie"
    }
  }
}
```

Cada etapa pode parar o fluxo com seu próprio status — todas incluem `tipo`/`nome`
quando já foram calculados (a partir da 2ª etapa em diante):

- CPF não encontrado → `404` (mesmo formato de `GET /api/cpf`).
- CPF bloqueado por PEP/óbito → `403 {"status":"blocked","reason":"DECEASED"|"PEP",...}`.
- IP local (sem `TEST_IP`) ou teto de tentativas → `400`/`429` (mesmo de `POST /api/ip`).
- Documento já processado ou duplicidade de usuário → `409` (mesmo de `POST /api/document`).
- Prova de vida reprovada / rosto duplicado / revisão manual → `400`/`409`/`202` (mesmo de `POST /api/selfie`), já com `resumoCompleto`.

Use os endpoints em etapas (`/api/ip`, `/api/document`, `/api/selfie`) só se
precisar de controle fino entre os passos (por exemplo, mostrar cada resultado
pro usuário antes de continuar). Pra a maioria dos casos, `/api/verificacao` é
mais simples.

---

## `GET /api/cpf?cpf=<11 dígitos>`

Consulta pública de dados cadastrais do CPF na **NomadPay** (nome, filiação, RG,
endereços, registros de CNH, telefones, e-mails, score etc.). Usada também pelo
gerador de documento no navegador — por isso a resposta de sucesso mantém o formato
cru da NomadPay, sem transformação.

Antes de devolver os dados, roda um **gate de compliance**: se o CPF for PEP
(Pessoa Exposta Politicamente) ou pertencer a um titular falecido — segundo a
NomadPay (`pep.is_pep`, `perfil_socioeconomico[].FLAG_OBITO`) **ou** a Legitimuz
(`kyc_pep.is_pep`, `basic_data.is_deceased`, quando `LEGITIMUZ_API_KEY` estiver
configurada) — a geração do documento é bloqueada, mesmo que os dados cadastrais
existam. A consulta à Legitimuz aqui é *best-effort*: se falhar ou não estiver
configurada, não bloqueia por causa disso, só deixa de reforçar o sinal.

**Sucesso (`200`)** — corpo idêntico ao devolvido pela NomadPay:

```json
{
  "success": true,
  "status": 200,
  "data": {
    "consulta": { "cpf": "60162337060", "nome_refinado": "ANDRENOR AUGUSTIN" },
    "pessoa": {
      "status": true,
      "dados": { "CPF": "60162337060", "NOME": "ANDRENOR AUGUSTIN", "...": "..." },
      "enderecos": [ { "LOGR_TIPO": "R", "CIDADE": "SANTO ANGELO", "UF": "RS", "...": "..." } ],
      "telefones": { "historico": [], "ultimo": [] },
      "score": [ { "CSBA": "583", "CSBA_FAIXA": "BAIXO" } ]
    },
    "pep": { "is_pep": false }
  }
}
```

**CPF não encontrado na base (`404`)** — a NomadPay costuma responder
`{"success":false,"status":502,"message":"CPF não encontrado na base FDX"}`; este
servidor sempre traduz isso para uma mensagem estável, independente do texto/status
que o fornecedor devolver:

```json
{ "success": false, "message": "CPF nao encontrado no sistema de busca." }
```

**CPF inválido (`400`)**: `{ "error": "CPF inválido." }`

**Bloqueado por compliance — PEP ou óbito (`403`)**:

```json
{ "status": "blocked", "reason": "DECEASED", "message": "CPF pertence a um titular falecido — geração de documento bloqueada." }
```

`reason` é `"DECEASED"` ou `"PEP"`.

---

## `GET /api/legitimuz?cpf=<11 dígitos>`

Checagem KYC/AML na **Legitimuz**: dados cadastrais, PEP, sanções, mandados de
prisão, renda presumida, processos judiciais e vínculo com apostas — datasets
padrão: `basic_data`, `kyc_pep`, `kyc_sanctions`, `kyc_arrest_warrants`,
`income_data`, `processes_data`, `bet_info`.

**Sucesso (`200`)** — corpo cru da Legitimuz:

```json
{
  "document": "94013977400",
  "basic_data": {
    "document": "94013977400",
    "document_status": "TITULAR FALECIDO",
    "name": "CICERO ANTONIO DOS SANTOS",
    "birthdate": "1959-12-21",
    "is_deceased": true,
    "cpf_uf": "AL"
  },
  "kyc_pep": { "is_pep": false, "history": [] },
  "kyc_sanctions": { "is_sanctioned": false, "history": [] },
  "kyc_arrest_warrants": { "is_arrest_warrant": false, "history": [] },
  "income_data": { "renda": 1846, "score": 824, "classe_economica": "D", "...": "..." },
  "processes_data": { "total_lawsuits_count": 0, "has_serious_crimes": false, "...": "..." },
  "bet_info": { "is_linked_sports": false, "is_fraudster": false, "...": "..." }
}
```

Note que a Legitimuz pode devolver `basic_data.document_status: "TITULAR FALECIDO"`
com `is_deceased: true` — isso **não** é tratado como "não encontrado" (a consulta
funcionou, só que a pessoa está registrada como falecida); trate esse dado no seu
próprio critério de aprovação/reprovação.

**CPF sem nenhum registro na Legitimuz (`404`)**:

```json
{ "success": false, "message": "CPF nao encontrado no sistema de busca." }
```

---

## `GET /api/consulta?cpf=<11 dígitos>`

Consulta combinada: roda NomadPay e Legitimuz em paralelo e devolve os dois
resultados completos. Cada consulta é gravada também na tabela `cpf_consultas`
(ver [Persistência](#persistência)).

```json
{
  "cpf": "94013977400",
  "nomad": { "found": true, "data": { "success": true, "data": { "pessoa": { } } } },
  "legitimuz": { "found": true, "data": { "document": "94013977400", "basic_data": { } } }
}
```

Quando um dos dois fornecedores não encontra o CPF (ou falha), o bloco
correspondente vem com `"found": false` e uma `message`, sem interromper a resposta
do outro fornecedor:

```json
{
  "cpf": "11111111111",
  "nomad": { "found": false, "message": "CPF nao encontrado no sistema de busca." },
  "legitimuz": { "found": true, "data": { } }
}
```

---

## `POST /api/ip` — `Content-Type: application/json`

Analisa risco do IP do visitante (`ip/risk/` da Didit).

```json
{ "nome": "RICKSON PEREIRA GOMES", "cpf": "38169095824", "claimedCountry": "BRA" }
```

- `nome` + `cpf` formam o `vendor_data` (`nome-slugificado-cpf`) — use o **mesmo par**
  em `/api/document` e `/api/selfie` pra ficar na mesma "conta".
- Limite de `IP_CHECK_MAX_ATTEMPTS` (padrão 4) tentativas por CPF. Acima disso, `429`
  sem chamar a Didit:

  ```json
  {
    "status": "blocked",
    "reason": "IP_CHECK_ATTEMPTS_EXCEEDED",
    "message": "Limite de 4 tentativas de verificação de IP atingido para este CPF.",
    "attempts": 4
  }
  ```

**Sucesso (`200`)**:

```json
{
  "vendorData": "guilherme-henrique-de-souza-jacom-22611292892",
  "ipAddress": "8.8.8.8",
  "result": {
    "status": "Approved",
    "ip_address": "8.8.8.8",
    "ip_country": "United States",
    "ip_country_code": "US",
    "isp": "Google LLC",
    "is_vpn_or_tor": false,
    "is_data_center": false,
    "threat": {
      "is_tor": false,
      "is_vpn": false,
      "scores": { "vpn_score": 100, "proxy_score": 1, "trust_score": 33, "threat_score": 100 },
      "is_proxy": false,
      "is_threat": false,
      "blocklists": []
    }
  }
}
```

---

## `POST /api/document` — `multipart/form-data`

Campos: `front` (arquivo, obrigatório), `back` (arquivo, opcional), `cpf`,
`documentNumber` (RG/identidade do documento), `nome`.

- Bloqueia com `409` se esse CPF **ou** `documentNumber` já foi verificado com
  sucesso antes (não cobra de novo pelo mesmo documento).
- Bloqueia com `409` se a Didit sinalizar `POSSIBLE_DUPLICATED_USER`.
- Guarda o retrato extraído do documento em memória (até 15 min) para o Face Match
  do passo de selfie.

**Sucesso (`200`)**:

```json
{
  "vendorData": "guilherme-henrique-de-souza-jacom-22611292892",
  "tipo": "Driver's License",
  "nome": "GUILHERME HENRIQUE DE SOUZA JACOM",
  "result": {
    "id_verification": {
      "status": "Approved",
      "document_type": "Driver's License",
      "warnings": []
    }
  }
}
```

`result.id_verification.status` precisa ser `"Approved"` para seguir para
`/api/selfie`.

**Documento/CPF já verificado (`409`)**:

```json
{
  "status": "blocked",
  "reason": "DOCUMENT_ALREADY_SUBMITTED",
  "message": "Este CPF/documento já foi verificado anteriormente. Bloqueado para não gerar uma nova cobrança.",
  "verifiedAt": "2026-09-16T04:53:00.000Z"
}
```

---

## `POST /api/selfie` — `multipart/form-data`

Campos: `selfie` (arquivo, obrigatório), `cpf`, `nome` — precisam ser os **mesmos**
valores usados em `/api/document` (mesmo `vendorData`, mesmo retrato guardado).

Roda, nessa ordem: Passive Liveness → Face Search → regra de duplicidade facial →
Face Match.

É a **última etapa do fluxo**, então toda resposta daqui (aprovada, em revisão,
bloqueada ou com prova de vida reprovada) já vem com `resumoCompleto`: o CPF
completo (NomadPay + Legitimuz) e o resultado mais recente de `/api/ip` e
`/api/document` pra esse mesmo CPF — sem precisar de uma segunda chamada pra
juntar tudo. É a resposta que junta o que o fluxo inteiro descobriu sobre a
pessoa, do início (consulta de CPF) ao fim (selfie).

**Sucesso (`200`)**:

```json
{
  "vendorData": "guilherme-henrique-de-souza-jacom-22611292892",
  "liveness": {
    "liveness": { "status": "Approved", "method": "PASSIVE", "score": 77.25, "warnings": [] }
  },
  "faceSearch": {
    "status": "Approved",
    "total_matches": 1,
    "matches": [ { "similarity_percentage": 100, "vendor_data": "...", "status": "Approved" } ],
    "warnings": []
  },
  "faceMatch": {
    "face_match": { "status": "Approved", "score": 99.43, "warnings": [] }
  },
  "resumoCompleto": {
    "cpf": "22611292892",
    "consultaCompleta": {
      "nomad": { "found": true, "data": { "success": true, "data": { "pessoa": { } } } },
      "legitimuz": { "found": true, "data": { "basic_data": { }, "kyc_pep": { }, "income_data": { } } }
    },
    "ip": { "status": "Approved", "raw_response": { "ipAddress": "8.8.8.8", "result": { } }, "created_at": "2026-09-16T20:00:00.000Z" },
    "document": { "status": "Approved", "raw_response": { "id_verification": { } }, "created_at": "2026-09-16T20:01:00.000Z" },
    "arquivos": {
      "document_front": "/api/arquivos/22611292892/document_front",
      "document_back": "/api/arquivos/22611292892/document_back",
      "document_portrait": "/api/arquivos/22611292892/document_portrait",
      "selfie": "/api/arquivos/22611292892/selfie"
    }
  }
}
```

`resumoCompleto.ip`/`.document` vêm `null` se aquela etapa não foi registrada pra
esse CPF (não deveria acontecer no fluxo normal, já que `/api/selfie` só roda
depois de `/api/document`, que só roda depois de `/api/ip`). `consultaCompleta.legitimuz`
vem `null` só se `LEGITIMUZ_API_KEY` não estiver configurada ou a Legitimuz não
tiver encontrado o CPF. `resumoCompleto.arquivos` só tem as chaves dos arquivos que
existirem pra esse CPF — `document_back` fica de fora se o documento não tiver
verso (RG de alguns estados, por exemplo).

**Duplicidade facial confirmada (`409`)**: `reason: "FACE_ALREADY_USED_BY_ANOTHER_ACCOUNT"` (também com `resumoCompleto`).
**Revisão manual (`202`)**: `status: "manual_review"`, `reason: "POSSIBLE_DUPLICATED_FACE"` (não roda Face Match; também com `resumoCompleto`).
**Prova de vida reprovada (`400`)**: `{ "error": "Prova de vida com status ..." , "liveness": { }, "resumoCompleto": { } }`.

---

## `GET /api/arquivos/:cpf/:kind`

Baixa um arquivo enviado/gerado durante o fluxo desse CPF. `:kind` é uma das
chaves de `resumoCompleto.arquivos`: `document_front`, `document_back`,
`document_portrait` (retrato extraído do documento pela Didit) ou `selfie`.
Devolve os bytes do arquivo com o `Content-Type` original — é assim que "tudo que
foi enviado" fica reobtido depois, sem precisar reenviar nada.

```
GET /api/arquivos/22611292892/selfie
Authorization: Bearer <token>
```

`404` se não houver arquivo desse `kind` pra esse CPF. `400` se o CPF na URL não
tiver 11 dígitos.

---

## Persistência

O servidor usa Postgres (`DATABASE_URL`) para três coisas, todas inicializadas
automaticamente no boot (`initSchema()` em `src/db.js`):

| Tabela | Substitui | Uso |
|---|---|---|
| `processed_documents` | `data/processed-documents.json` (removido) | Bloqueia reenvio do mesmo CPF/documento pra `/api/document`. |
| `ip_attempts` | contador em memória anterior | Teto de `IP_CHECK_MAX_ATTEMPTS` tentativas de `/api/ip` por CPF. |
| `cpf_consultas` | não existia | Histórico/auditoria de toda consulta feita em `/api/cpf`, `/api/legitimuz` e `/api/consulta` (fornecedor, se encontrou, resposta crua, data). |
| `api_tokens` | `x-internal-key` fixa (removida) | Credenciais dos clientes da API — um Bearer token por cliente, com hash SHA-256, criação/revogação individual. |
| `verification_steps` | não existia | Resultado bruto mais recente de `/api/ip`, `/api/document` e `/api/selfie` por CPF — é o que monta o `resumoCompleto` devolvido por `/api/selfie` e `/api/verificacao`. |
| `verification_files` | nada (arquivos eram descartados) | Os arquivos em si (documento frente/verso, retrato extraído, selfie) — reobtidos via `GET /api/arquivos/:cpf/:kind`. |

### Subir com Docker

```bash
cp .env.example .env   # edite DIDIT_API_KEY, LEGITIMUZ_API_KEY
docker-compose up -d --build
docker-compose exec app npm run token:create -- "Demo local"   # copie o token pro DEMO_API_TOKEN no .env
docker-compose up -d app                                        # reinicia pra carregar o DEMO_API_TOKEN
```

Isso sobe dois containers: `db` (Postgres 16, dados persistidos no volume
`didit_pg_data`) e `app` (este servidor, na porta `3000`). O `Dockerfile` instala
as libs nativas do `node-canvas` (Cairo/Pango/etc., via `apt-get`) — é por isso que
o primeiro build demora mais; builds seguintes reaproveitam essa camada em cache
enquanto o Dockerfile não mudar. O `app` já aponta pro `db` interno da rede do
compose — a `DATABASE_URL` do `.env` só é usada se você rodar `node server.js`
direto no host (fora do Docker, o que exige as mesmas libs nativas instaladas
localmente pra o `canvas` compilar); nesse caso o Postgres do compose fica
exposto em `localhost:5433` (não `5432`, pra não colidir com outro
Postgres que já esteja rodando na máquina).

```bash
docker-compose logs -f app     # acompanhar o boot/logs
docker-compose down            # parar (mantém os dados no volume)
docker-compose down -v         # parar e apagar os dados do Postgres
```

## Variáveis de ambiente novas

| Variável | Obrigatória | Descrição |
|---|---|---|
| `LEGITIMUZ_API_KEY` | Para `/api/legitimuz` e `/api/consulta` | Chave `x-api-key` da Legitimuz. |
| `DATABASE_URL` | Sim | String de conexão do Postgres. |
| `DEMO_API_TOKEN` | Pra página de demo funcionar | Token Bearer (criado com `token:create`) usado pela própria `public/index.html`. |

## Segurança

- Autenticação é **obrigatória** em todo `/api/*` — não existe modo "sem token" (nem
  em dev): crie o primeiro token com `npm run token:create -- "Nome"`. O servidor
  avisa no boot se não houver nenhum token ativo cadastrado.
- `LEGITIMUZ_API_KEY` e `DIDIT_API_KEY` nunca devem ser expostas ao navegador —
  ficam só no `.env` do servidor. Os tokens de cliente (`api_tokens`) também nunca
  devem aparecer em JS estático — a página de demo recebe o dela injetado pelo
  servidor, não hardcoded.
- `/api/cpf`, `/api/legitimuz` e `/api/consulta` devolvem dados pessoais de
  qualquer CPF informado — o rate limit (20 req/min/IP) reduz abuso, mas a
  autenticação (`INTERNAL_API_KEY`) é a proteção principal.
