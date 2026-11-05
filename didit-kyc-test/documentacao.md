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

A API **não aplica rate limit próprio**. Ainda vale autenticação Bearer em todo
`/api/*`. Fornecedores externos (Didit, OpenAI, NomadPay, Legitimuz) podem ter
teto do lado deles.

## Formato de erro

Erros inesperados (exceções não tratadas) sempre voltam como:

```json
{ "error": "mensagem", "details": { } }
```

---

## Visão geral do ciclo

Todo consumidor da API (não só a página de demo em `public/`) segue o mesmo
ciclo, nessa ordem — cada etapa é um pré-requisito da próxima:

```
1. GET  /api/cpf?cpf=...        (ou /api/legitimuz, ou /api/consulta)
2. POST /api/sessao   {cpf}     → cria a sessão hospedada, devolve {sessionId, url}
3. abrir a `url` num navegador  → tela oficial da Didit (QR code, "Secured by
                                    Didit") — questionário "Deseja iniciar a
                                    criação dessa conta filha?" (SIM/NÃO) +
                                    análise de dispositivo/IP, tudo nessa mesma sessão
4. GET  /api/sessao/:sessionId  → confere se aprovou (status Approved + resposta SIM)
5. POST /api/verificacao {cpf}  → gera a foto 3x4 sintética (OpenAI), o
   documento (CNH/RG) com ela, e roda o resto (Didit) — tudo numa chamada só
```

O passo 1 é obrigatório antes do passo 2 (senão `/api/sessao` bloqueia com
`428`) — é dali que sai o nome usado no `vendor_data`/`metadata` da sessão, pra
não aparecer "N/A"/Desconhecido no dashboard da Didit. O passo 2 é obrigatório
antes do passo 5 (senão `/api/verificacao` e `/api/ip` bloqueiam com `403
QUESTIONARIO_NAO_RESPONDIDO`). O gate é **por CPF**: a resposta fica amarrada ao
CPF do `vendor_data` da sessão aberta no passo 2.

`POST /api/gerar-rosto` **não faz parte desse ciclo** — é um endpoint à parte,
pra quem quer só a foto sintética isolada (ex.: a página de demo usa ele pra
mostrar uma prévia do rosto antes de gerar o documento) ou pra montar o
`front`/`back` manualmente e usar `POST /api/document` + `POST /api/selfie` em
vez de `/api/verificacao`. O `/api/verificacao` chama a geração de foto por
conta própria, sem precisar de nenhuma chamada separada antes.

---

## `POST /api/verificacao` — fluxo completo numa chamada só

**Recomendado pra integrar de outro sistema.** Faz tudo que o navegador faz nas
etapas 1/2/4 do ciclo acima (consultar o CPF, gerar o documento CNH/RG, verificar
o documento e a selfie na Didit) numa única requisição — sem depender de nenhuma
página, canvas ou JavaScript de navegador. A imagem do documento é gerada no
próprio servidor (Node + `canvas`), a partir dos dados da NomadPay. **Precisa que
os passos 1 a 4 do ciclo (CPF consultado + questionário respondido com SIM) já tenham
acontecido antes** — ver [Visão geral do ciclo](#visão-geral-do-ciclo).

`multipart/form-data`:

| Campo | Obrigatório | Descrição |
|---|---|---|
| `cpf` | Sim | 11 dígitos (com ou sem máscara). Precisa ser o mesmo já consultado no passo 1. |

Não existe mais campo `email` — se vier, é ignorado. O que libera a chamada é o
questionário respondido com SIM no passo 4 pra esse mesmo CPF, há no máximo
`QUESTIONARIO_MAX_AGE_MINUTES` (padrão 30 min).

Não existe mais campo de foto — a 3x4 sintética (OpenAI) é **sempre** gerada pelo
servidor a partir de `NASC`/`SEXO` da consulta, usada no documento e na selfie.
Enviar um arquivo em `foto` não tem efeito nenhum, é ignorado.

Por dentro, roda nessa ordem — qualquer bloqueio nas etapas anteriores interrompe
sem chegar nas próximas (não gera documento se o questionário não estiver respondido,
não gasta chamada de documento se o CPF já estiver bloqueado, etc.):

1. Gate de questionário — `403 QUESTIONARIO_NAO_RESPONDIDO` se não achar um `GET /api/sessao/:id` "Approved" com resposta SIM recente pra esse CPF.
2. Consulta NomadPay + gate de compliance (mesmo de `GET /api/cpf`, ver abaixo) — `403` se PEP, óbito ou situação cadastral irregular.
3. Gera a foto 3x4 sintética (sempre, via OpenAI) e o documento (CNH ou RG) a partir dela.
4. `id-verification/` na Didit com o documento gerado.
5. Prova de vida + Face Search + Face Match na Didit, reaproveitando a mesma foto sintética.

**Sucesso (`200`)** — mesmo formato de `POST /api/selfie`, com `tipo`/`nome` do
documento gerado:

```json
{
  "tipo": "CNH",
  "nome": "GUILHERME HENRIQUE DE SOUZA JACOM",
  "vendorData": "guilherme-henrique-de-souza-jacom-22611292892",
  "liveness": { "liveness": { "status": "Approved", "...": "..." } },
  "faceSearch": { "status": "Approved", "...": "..." },
  "faceMatch": { "face_match": { "status": "Approved", "score": 99.43 } },
  "resumoCompleto": {
    "cpf": "22611292892",
    "consultaCompleta": { "nomad": { "found": true, "...": "..." }, "legitimuz": { "found": true, "...": "..." } },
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

Além do que aparece acima, `resumoCompleto` traz campos prontos pra abertura
de conta, montados a partir das duas consultas e do documento gerado:

- `DocumentoTipo`, `DocumentoNumero`, `DocumentoOrgao`, `DocumentoUF`,
  `DocumentoEmissao` (`DD/MM/YYYY`), `DocumentoNaturalidade` — o documento de
  identidade **impresso** no que foi gerado. `DocumentoTipo` é sempre `"RG"`:
  numa CNH esses campos são a linha "doc. identidade / órgão emissor / UF".
  Use `DocumentoTipo`, e não o `tipo` da resposta (que diz qual documento foi
  gerado, `CNH` ou `RG`), pra decidir como gravar esses quatro campos.
- `NaturalidadeCidade`/`NaturalidadeUF` (derivadas do endereço),
  `DocumentoProcedencia` (sorteado entre `CPF` e `KYC`), `Complemento`,
  `emailSecundario` (e-mail real da pessoa quando alguma consulta tem; senão
  gerado a partir do nome).
- `fichaCadastral` — a ficha inteira, **sempre com todos os campos
  preenchidos**; o que nenhuma consulta trouxe é gerado aqui, e
  `fornecedorDeclarou` diz campo a campo o que veio de fornecedor (`true`) e o
  que foi gerado/derivado (`false`):

```json
"fichaCadastral": {
  "cpf": "40061066885",
  "nomeCompleto": "WALLACE CESAR MARQUES ROSA",
  "nascimento": "1992-09-11",
  "nomeMae": "CLEONICE MARQUES DA SILVA",
  "sexo": "MALE",
  "estadoCivil": "SOLTEIRO",
  "nacionalidade": "BR",
  "naturalidadeCidade": "SAO PAULO",
  "naturalidadeUF": "SP",
  "email": "wallacecesarmarques@bol.com",
  "celular": "11943897727",
  "documentoTipo": "RG",
  "documentoNumero": "364452808",
  "documentoOrgao": "SSP",
  "documentoUF": "SP",
  "documentoEmissao": "28/05/2021",
  "documentoProcedencia": "CPF",
  "cep": "08071050",
  "logradouro": "RUA PAPIRO DO EGITO",
  "numero": "109",
  "complemento": "S/C",
  "bairro": "JD NAIR",
  "cidade": "SAO PAULO",
  "uf": "SP",
  "rendaMensal": 1801.49,
  "fornecedorDeclarou": { "nomeCompleto": true, "estadoCivil": false, "...": "..." }
}
```

Regras de cada campo da ficha:

| Campo | De onde vem | Quando não tem |
|---|---|---|
| `nomeCompleto`, `nascimento` (`AAAA-MM-DD`), `nomeMae` | NomadPay `dados`, senão Legitimuz `basic_data` | nome da mãe gerado com o sobrenome da pessoa |
| `sexo` (`MALE`/`FEMALE`) | `dados.SEXO`, senão `basic_data.gender` | sorteado |
| `estadoCivil` (`SOLTEIRO`/`CASADO`/`DIVORCIADO`/`VIUVO`/`UNIAO_ESTAVEL`) | `dados.ESTCIV`; cônjuge na base ⇒ `CASADO` | sorteado (peso pra solteiro) |
| `nacionalidade` (2 letras) | `dados.NACIONALID`, CNH, `basic_data.nationality` | `BR` |
| `email` | igual a `emailSecundario` | gerado do nome |
| `celular` (11 dígitos, DDD+9) | `telefones` da NomadPay, senão `income_data.phone` | gerado com DDD da UF |
| `documento*` | igual aos `Documento*` de cima; `documentoProcedencia` = `CPF` se o número é o da base, `KYC` se foi sorteado | — |
| `cep`, `logradouro` (tipo expandido: `R` ⇒ `RUA`), `numero`, `complemento`, `bairro`, `cidade`, `uf` | `enderecos[0]` da NomadPay, senão `income_data` da Legitimuz | capital da UF |
| `rendaMensal` (número) | `dados.RENDA`, senão renda presumida, senão `income_data.renda` | sorteada entre 1500 e 4500 |

Cada etapa pode parar o fluxo com seu próprio status — todas incluem `tipo`/`nome`
quando já foram calculados (a partir da 3ª etapa em diante):

- Questionário ainda não respondido com SIM → `403 {"status":"blocked","reason":"QUESTIONARIO_NAO_RESPONDIDO",...}` (ver [Visão geral do ciclo](#visão-geral-do-ciclo)).
- CPF não encontrado → `404` (mesmo formato de `GET /api/cpf`).
- CPF bloqueado por PEP/óbito (conforme `BLOCK_*` no `.env` — por padrão só óbito) → `403 {"status":"blocked","reason":"DECEASED"|"PEP","error":...,"message":...}`. Situação cadastral irregular (`BLOCK_CPF_IRREGULAR=true`) → mesmo corpo com `reason: "CPF_IRREGULAR"`, mas **`400`** (ver [Bloqueado por compliance](#bloqueado-por-compliance)). **Todo `400`/`403` de compliance (`DECEASED`/`PEP`/`CPF_IRREGULAR`) é definitivo para aquele CPF: repetir a chamada (abrindo sessão nova ou não) devolve o mesmo status.** Quem integra deve barrar o cadastro na hora e mostrar `error`, nunca tratar como erro técnico e reenfileirar — senão o usuário entra num loop de sessão sem saída. (`QUESTIONARIO_NAO_RESPONDIDO` é o único que se resolve: abrir `/api/sessao` e responder SIM.)
- Rosto já usado num documento de outro CPF → `409` (mesmo de `POST /api/document`).
- Prova de vida reprovada / revisão manual → `400`/`202` (mesmo de `POST /api/selfie`), com `resumoCompleto`.
- Rosto duplicado na selfie (mesmo do mesmo CPF num lote anterior — ver [Lotes de sessão](#lotes-de-sessão-da-didit-vendor_data)) → `409` (mesmo de `POST /api/selfie`), sem `resumoCompleto`.

Use os endpoints em etapas (`/api/document`, `/api/selfie`) só se precisar de
controle fino entre os passos (por exemplo, mostrar cada resultado pro usuário
antes de continuar). Pra a maioria dos casos, `/api/verificacao` é mais simples.

---

## `POST /import` — importa o resultado pra base da Nomad

Recebe o JSON de uma verificação (o arquivo `.json` inteiro, como sai do
`POST /api/verificacao`) e envia pra `POST https://nomadpay.pro/importar`, sem
embrulhar. **Não exige Bearer token**: a autenticação é a key da Nomad, que
fica só no `.env` do servidor (`IMPORT_API_KEY`) e nunca aparece na resposta.

`Content-Type: application/json` — corpo: o JSON completo. Ele precisa ter
`resumoCompleto`, `consultaCompleta` ou `nomad`, com `pessoa` ou `consulta` e
um CPF de 11 dígitos; pode vir completo (`tipo`, `liveness`, `faceSearch`,
`faceMatch`, `fichaCadastral`, `legitimuz`, `document`, `selfie`, `arquivos`).

A resposta é **a da Nomad, sem alteração** (status e corpo):

| Status | Corpo |
|---|---|
| `200` | `{"success":true,"message":"CPF 00000000000 importado com sucesso.","nome":"NOME DA PESSOA","total":1}` |
| `400` | `{"success":false,"message":"CPF não encontrado ou inválido no JSON"}` |
| `401` | `{"success":false,"message":"informe a key"}` ou `{"success":false,"message":"key inválida"}` |
| `409` | `{"success":false,"message":"CPF 00000000000 já existe na base.","nome":"NOME DA PESSOA"}` — CPF repetido **não atualiza**, o registro antigo permanece |

Só dois status são nossos, não da Nomad: `500` quando `IMPORT_API_KEY` não
está configurada e `502` quando a Nomad não respondeu (rede/timeout).

Depois de importado, a consulta fica em `GET https://nomadpay.pro/api/v1?cpf=00000000000`
(sem key): o cadastro sai em `data.pessoa`, o resto do arquivo em `data.kyc`.
Fotos e links assinados não são gravados.

**Importação automática.** O `POST /api/verificacao`, quando termina **aprovado
(`200`)**, já envia o resultado inteiro pra Nomad por conta própria e devolve o
desfecho em `importNomad` (`{"status": 200, "success": true, ...}` — o mesmo
corpo da tabela acima, mais o `status`). Uma falha na importação **não derruba**
a verificação: ela continua `200`, só `importNomad` mostra o erro. Use o
`POST /import` manual pra reenviar um JSON salvo ou importar um resultado que
não passou por esse endpoint.

---

## `GET /api/cpf?cpf=<11 dígitos>`

Consulta pública de dados cadastrais do CPF na **NomadPay** (nome, filiação, RG,
endereços, registros de CNH, telefones, e-mails, score etc.). Usada também pelo
gerador de documento no navegador — por isso a resposta de sucesso mantém o formato
cru da NomadPay, sem transformação.

Antes de devolver os dados, roda um **gate de compliance** pra três sinais: PEP
(Pessoa Exposta Politicamente), óbito e situação cadastral irregular na Receita
Federal. Usa **exclusivamente a Legitimuz** como fonte desses três sinais
(`kyc_pep.is_pep`, `basic_data.is_deceased`, `basic_data.document_status`) — a
NomadPay **não** é usada pra isso, mesmo que ela também tenha campos parecidos
(`pep.is_pep`, `perfil_socioeconomico[].FLAG_OBITO`/`STATUS_RECEITA_FEDERAL`): ela
já teve casos de dizer que o titular estava vivo/regular pra um CPF que a
Legitimuz já registra como falecido/irregular, então só a Legitimuz decide. Se
`LEGITIMUZ_API_KEY` não estiver configurada, a consulta falhar, ou o CPF não for
encontrado lá, nenhum dos três bloqueia (não dá pra confirmar nada).

**Cada um dos três pode ligar/desligar o bloqueio por `.env`** (ver [Variáveis de
ambiente](#variáveis-de-ambiente-novas)) — por padrão só **óbito** bloqueia:

| Sinal | Variável | Padrão |
|---|---|---|
| Óbito | `BLOCK_DECEASED` | bloqueia (`true`, a menos que seja `"false"`) |
| PEP | `BLOCK_PEP` | **não** bloqueia (só se for `"true"`) |
| Situação cadastral irregular | `BLOCK_CPF_IRREGULAR` | **não** bloqueia (só se for `"true"`) |

Os três sinais (`pep`, `deceased`, `cpfIrregular`, `situacaoCadastral`) são
calculados sempre, independente de bloquear ou não — só não aparecem na resposta
de sucesso hoje (só saem na mensagem de erro quando o sinal em questão está
configurado pra bloquear).

**Sucesso (`200`)** — corpo idêntico ao devolvido pela NomadPay:

```json
{
  "success": true,
  "status": 200,
  "data": {
    "consulta": { "cpf": "60162337060", "nome_refinado": "ANDRENOR AUGUSTIN" },
    "pessoa": {
      "status": true,
      "dados": { "CPF": "60162337060", "NOME": "ANDRENOR AUGUSTIN", "NASC": "15/03/1982", "SEXO": "M", "...": "..." },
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

A NomadPay devolve esse mesmo formato (`success:false`, status `502`) tanto quando
o CPF genuinamente não existe na base dela quanto quando ELA falha tecnicamente
(timeout, erro interno — ex.: `"message":"timeout na consulta FDX"`). O servidor
distingue os dois casos pelo texto da mensagem: só uma falha técnica real aciona o
fallback abaixo; um "não encontrado" de verdade cai direto no `404` acima, sem
consultar mais nada.

**Fallback pra Legitimuz em falha técnica da NomadPay**: quando a falha é técnica
(não um "não encontrado" genuíno) e `LEGITIMUZ_API_KEY` está configurada, o
servidor consulta a Legitimuz antes de desistir. Se ela encontrar o CPF, os dados
cadastrais que ela tem (nome, nome da mãe, data de nascimento) são usados na
geração do documento no lugar dos da NomadPay — o que ela não tem (RG, órgão
emissor, endereço, CNH) continua sendo sorteado aleatoriamente, exatamente como já
acontece hoje quando a NomadPay não tem esses campos preenchidos. A checagem de
compliance já usa essa mesma consulta à Legitimuz (não faz uma segunda). Se a
Legitimuz também não encontrar (ou falhar), o fluxo segue pro `404` padrão acima.

**CPF inválido (`400`)**: `{ "error": "CPF inválido." }`

**Bloqueado por compliance — PEP ou óbito (`403`), situação cadastral irregular (`400`)**:

```json
{ "status": "blocked", "reason": "DECEASED", "error": "CPF pertence a um titular falecido — geração de documento bloqueada.", "message": "CPF pertence a um titular falecido — geração de documento bloqueada." }
```

`reason` é `"DECEASED"`, `"PEP"` ou `"CPF_IRREGULAR"` (esse último com a situação
cadastral real da Legitimuz na mensagem, ex.: `"...regular na Receita Federal
(SUSPENSA)..."`). `error` e `message` trazem o mesmo texto — `error` existe pra
clientes que só leem esse campo (o padrão dos demais erros da API) nunca ficarem
sem o motivo. Os três `reason` são bloqueios de compliance e devem ser tratados
da mesma forma: decisão final, sem nova tentativa. `CPF_IRREGULAR` sai como
`400` (e não `403`) porque integradores costumam tratar `403` desconhecido como
"fornecedor sem crédito, tentar de novo" — e um CPF suspenso na Receita não muda
tentando de novo. Um `403` que NÃO tenha
`status: "blocked"` (ex.: `{"error":"Didit respondeu HTTP 403","details":...}`)
é falha do fornecedor (crédito/plano da Didit), aí sim cabe tentar de novo.

---

## `POST /api/gerar-rosto` — foto 3x4 sintética (opcional, fora do ciclo)

**Não é um passo do ciclo pra quem usa `/api/verificacao`** — ele já gera essa
foto por conta própria. Esse endpoint existe à parte pra quem quer só a imagem
isolada (ex.: pré-visualizar antes de continuar, como a página de demo faz) ou
pra montar `front`/`back` manualmente e seguir por `POST /api/document` +
`POST /api/selfie`.

Gera uma fotografia de identificação 3x4 (354 × 472 px, 300 DPI) com a API de
imagens da OpenAI (`gpt-image-2`, `quality: low`). A chave (`OPENAI_API_KEY` ou
`API_KEY_OPENAI`) fica só no servidor. Cada chamada custa crédito. A imagem é
marcada como **sintética** na página de demo.

`Content-Type: application/json`:

```json
{ "nascimento": "19/02/1982", "sexo": "F" }
```

`nascimento` aceita `DD/MM/AAAA` ou `AAAA-MM-DD`. `sexo` aceita `F`/`M`/`I`
(também `feminino`/`masculino`/`indefinido`). Campo ausente: idade sorteada
entre 20 e 65, sexo entre homem e mulher. `I` sorteia homem ou mulher, mantendo
a idade. Data inválida (31/02, idade negativa ou > 110) ou sexo inválido → `400`
**antes** de chamar a OpenAI.

**Sucesso (`200`)**:

```json
{
  "sucesso": true,
  "url": "/rostos/<uuid>.jpg",
  "caracteristicas": { "genero": "mulher", "idade": 44, "cabelo": "castanho liso", "pele": "morena clara", "rosto": "oval", "roupa": "camisa social", "detalhe": "sem acessórios" }
}
```

**Validação (`400`)**: `{ "sucesso": false, "erro": "..." }`

**OpenAI / rede (`500`)**: `{ "sucesso": false, "erro": "..." }`

CLI local (mesmos dados): `npm run gerar-rosto -- 19/02/1982 F 3`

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

## `POST /api/sessao` — cria a sessão do questionário (etapa 2 do ciclo)

Cria uma sessão hospedada na Didit (`POST /v3/session/`) no workflow "QUESTIONARIO
IP", com os módulos **Questionnaire** + **Device & IP Analysis** juntos — uma
sessão só cobre os dois. É **session-only**: o fingerprint de dispositivo e a
resposta do questionário só são coletados pelo SDK/página
da própria Didit rodando num navegador de verdade — por isso a resposta devolve
uma `url` pra **abrir num navegador** (redirecionamento, WebView, iframe — o que
for mais conveniente pra sua integração), não pra chamar direto por trás.

Exige uma consulta de CPF recente (`GET /api/cpf`, `/api/legitimuz` ou
`/api/consulta`, no máximo `CPF_CONSULTA_MAX_AGE_MINUTES` — padrão 30 min) antes
— é de lá que sai o nome usado no `vendor_data`/`metadata` da sessão.

**Cada chamada aqui é o "início de um processo novo" pra esse CPF** — e sempre
avança o lote de sessão dele (`vendor_data` ganha um sufixo `-N` crescente a partir
da 2ª chamada). Ver [Lotes de sessão](#lotes-de-sessão-da-didit-vendor_data) logo
abaixo pra entender o efeito disso no documento/selfie que vêm em seguida.

`Content-Type: application/json`:

```json
{ "cpf": "38169095824" }
```

**CPF não consultado antes (`428`)**:

```json
{
  "error": "CPF_NAO_CONSULTADO",
  "message": "Consulte o CPF antes: GET /api/cpf, /api/legitimuz ou /api/consulta — e depois chame /api/sessao com o mesmo cpf."
}
```

**Bloqueado por compliance (`403` óbito/PEP, `400` situação cadastral irregular)**:
mesmo corpo e mesma regra de `GET /api/cpf` (ver [Bloqueado por compliance](#bloqueado-por-compliance)).
A sessão **não é criada** — o CPF que seria barrado em `POST /api/verificacao`
é barrado aqui, antes de o titular abrir a tela da Didit. Decisão final: não
adianta chamar de novo.

```json
{ "status": "blocked", "reason": "CPF_IRREGULAR", "error": "CPF não está com situação cadastral regular na Receita Federal (SUSPENSA) — geração de documento bloqueada.", "message": "..." }
```

**Sucesso (`200`)**:

```json
{
  "sessionId": "49ff582b-e838-42f0-ae53-28f14848e22b",
  "url": "https://verify.didit.me/session/ueOAK2lG5tkz"
}
```

Abra a `url` no navegador de quem está sendo verificado. A tela é a oficial da
Didit ("Secured by Didit") — pergunta "Deseja iniciar a criação dessa conta
filha?" (SIM/NÃO). Quando terminar, consulte o resultado:

## `GET /api/sessao/:sessionId` — confere o resultado (etapa 4 do ciclo)

Busca a decisão da sessão criada em `POST /api/sessao` (`GET
/v3/session/{sessionId}/decision/` na Didit) e devolve os dois resultados que ela
cobre. A resposta do questionário fica gravada em `questionnaire_verifications`,
pelo CPF do `vendor_data` da sessão — é essa gravação (status `Approved` +
resposta SIM) que `/api/verificacao` e `/api/ip` exigem pra seguir (ver [Visão
geral do ciclo](#visão-geral-do-ciclo)). Chame em polling até `questionarioStatus`
sair de `null`/pendente.

**Sucesso (`200`)**:

```json
{
  "status": "Approved",
  "questionarioStatus": "Approved",
  "resposta": "SIM",
  "aprovado": true,
  "motivo": null,
  "ipAnalysis": {
    "status": "Approved",
    "ip_country": "Brazil",
    "device_brand": "Apple",
    "device_model": "iPhone",
    "browser_family": "Safari",
    "os_family": "iOS",
    "is_vpn_or_tor": false
  }
}
```

**O sinal pra seguir é `aprovado: true`** (Didit `Approved` + resposta SIM) —
aí chame `POST /api/verificacao` com o `cpf`. Quando `aprovado` é `false`,
`motivo` diz por quê:

| `motivo` | Significa | O que fazer |
|---|---|---|
| `PENDENTE` | A pessoa ainda não terminou na tela da Didit. | Continuar o polling. |
| `SEM_RESPOSTA` | A Didit concluiu, mas nenhuma opção foi marcada (acontece se a pergunta estiver como opcional no Console da Didit). | Parar o polling; abrir outro `POST /api/sessao`. |
| `RESPONDEU_NAO` | A pessoa marcou NÃO. | Parar; o ciclo não segue. |
| `NAO_APROVADO_DIDIT` | A Didit recusou a sessão (ex.: `Declined`). | Parar; abrir outro `POST /api/sessao` se fizer sentido. |

A mesma resposta da mesma sessão só é gravada uma vez, então o polling pode ser
frequente sem encher a tabela. `ipAnalysis` vem `null` se
esse módulo ainda não rodou; ele é só informativo aqui — não tem gate próprio,
quem decide o prosseguimento do ciclo é sempre o questionário.

---

## Lotes de sessão da Didit (`vendor_data`)

`vendor_data` é o identificador que agrupa as sessões de um CPF no dashboard da
Didit — por padrão `<nome-slugificado>-<cpf>` (ex.:
`guilherme-henrique-de-souza-jacom-22611292892`). Pra esse card não virar uma
lista infinita de sessões acumuladas do mesmo CPF, ele é dividido em **lotes**:

- O **lote 1** usa o `vendor_data` "normal", sem sufixo.
- Cada `POST /api/sessao` novo pra esse CPF — ou seja, cada vez que o processo é
  **reiniciado do zero** (CPF consultado de novo, questionário aberto de
  novo) — avança pro próximo lote, e o `vendor_data` ganha um sufixo `-N`
  (`-2`, `-3`, `-4`...). Isso acontece **sempre**, incondicionalmente, não importa
  se o lote anterior chegou a ser usado até o fim ou não.
- `POST /api/document` e `POST /api/selfie` (ou `POST /api/verificacao`, que
  chama os dois por baixo) **não avançam** o lote sozinhos — eles leem o lote
  atual do CPF (o que o último `POST /api/sessao` deixou) e usam esse mesmo
  `vendor_data` pro documento e pra selfie daquela tentativa.
- **O CPF nunca fica bloqueado por causa disso** — não existe um teto de lotes;
  cada reinício simplesmente ganha um número novo, indefinidamente.

### Documento e selfie: exatamente uma vez por lote

Pra garantir que cada lote acumule **exatamente as sessões de uma tentativa**
(questionário + documento + até 2 da selfie — liveness e face match), documento e
selfie só podem ser usados **uma vez cada** por lote:

- Chamar `POST /api/document` ou `POST /api/selfie` **sem nenhum `POST /api/sessao`
  ter sido feito antes** pra esse CPF (nenhum lote aberto ainda) devolve `428`:

  ```json
  {
    "error": "PROCESSO_NAO_INICIADO",
    "message": "Chame POST /api/sessao antes de enviar o documento — é isso que abre o lote pra esse CPF."
  }
  ```

- Chamar `POST /api/document` de novo **no mesmo lote** (documento já enviado
  ali) devolve `409`:

  ```json
  {
    "error": "DOCUMENTO_JA_ENVIADO_NESTE_LOTE",
    "message": "Já foi enviado um documento neste lote. Chame POST /api/sessao de novo pra abrir um lote novo antes de reenviar."
  }
  ```

- O mesmo vale pra `POST /api/selfie`, com `"error": "SELFIE_JA_ENVIADA_NESTE_LOTE"`.

Se a chamada à Didit falhar sem processar nada (sem crédito, `5xx`, timeout), o
uso do lote é devolvido — dá pra tentar de novo no mesmo lote depois que a
Didit voltar. (Na selfie, só se a falha for na primeira chamada, a prova de vida.)

Ou seja: pra reenviar documento ou selfie, é preciso chamar `POST /api/sessao`
de novo primeiro (abre um lote novo) — não dá pra ficar reenviando dentro do
mesmo lote indefinidamente. Isso vale pra `POST /api/verificacao` também (ele
chama `performDocumentVerification`/`performSelfieVerification` por baixo), mas
na prática não deve travar ali: o gate de questionário já exige um `POST /api/sessao`
recente antes, que já abre o lote.

O que isso muda nas checagens de duplicidade:

- **Documento** (`POST /api/document`): compara pelo **CPF**, não pelo `vendor_data`
  exato — o mesmo CPF pode regerar/reenviar o documento em qualquer lote sem ser
  tratado como duplicidade.
- **Selfie** (`POST /api/selfie`): compara pelo `vendor_data` **exato** — só a
  sessão *atual* fica isenta. Isso significa que **só a primeira verificação
  daquele rosto passa limpo**; a partir do lote seguinte (mesmo sendo o mesmo CPF),
  a selfie é bloqueada como duplicidade (ver a resposta `409` de `/api/selfie`
  acima). Na prática: um CPF pode ser reiniciado quantas vezes quiser, mas o
  rosto dele só "passa" de verdade pela selfie uma única vez.

---

## `POST /api/ip` — `Content-Type: application/json` *(legado, fora do ciclo recomendado)*

Analisa risco do IP do visitante (`ip/risk/` da Didit) isoladamente, sem SDK/tela
— **não é mais chamado automaticamente** por `/api/verificacao` nem pela página de
demo (a Device & IP Analysis do ciclo atual já vem coberta pela sessão hospedada
de `/api/sessao`). Mantido só pra quem já integrava com ele ou quer essa
checagem avulsa.

```json
{ "nome": "RICKSON PEREIRA GOMES", "cpf": "38169095824" }
```

- Precisa ter passado por `GET /api/sessao/:id` com questionário "Approved" +
  resposta SIM recente pra esse mesmo CPF (mesmo gate de `/api/verificacao`), senão
  `403 QUESTIONARIO_NAO_RESPONDIDO`.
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
`documentNumber` (aceito por compatibilidade, mas não é mais usado pra nada), `nome`.

- **Não bloqueia mais pra sempre** um CPF/documento só por já ter sido verificado
  com sucesso antes — mas só aceita **um envio por lote** (ver [Lotes de
  sessão](#lotes-de-sessão-da-didit-vendor_data) abaixo): exige que
  `POST /api/sessao` já tenha sido chamado (`428` se não) e bloqueia um segundo
  envio no mesmo lote (`409`) — chame `POST /api/sessao` de novo pra reenviar.
- Bloqueia com `409` se a Didit sinalizar `POSSIBLE_DUPLICATED_USER` (esse rosto já
  apareceu em outra sessão de documento) — mas só quando essa outra sessão for de
  um **CPF diferente**. O mesmo CPF reenviando o documento em outro lote não é
  tratado como duplicidade aqui.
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

**Rosto já usado em outro CPF (`409`)** — resposta simples, sem `status`/`reason`,
sem pedir reenvio nem bloquear tentativas futuras:

```json
{ "error": "Foi encontrado um documento com o mesmo rosto em outra sessão." }
```

---

## `POST /api/selfie` — `multipart/form-data`

Campos: `selfie` (arquivo, obrigatório), `cpf`, `nome` — precisam ser os **mesmos**
valores usados em `/api/document` (mesmo `vendorData`, mesmo retrato guardado).

Roda, nessa ordem: Passive Liveness → Face Search → regra de duplicidade facial →
Face Match. Assim como `/api/document`, só aceita **um envio por lote** (ver
[Lotes de sessão](#lotes-de-sessão-da-didit-vendor_data)) — `428
PROCESSO_NAO_INICIADO` se nenhum lote foi aberto, `409
SELFIE_JA_ENVIADA_NESTE_LOTE` se já tiver uma selfie enviada nesse lote.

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
    "ip": null,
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

`resumoCompleto.ip` vem `null` no fluxo normal de hoje — o `POST /api/ip`
"clássico" não faz mais parte do ciclo (seção `POST /api/ip`, legado, mais abaixo); só vem preenchido se alguém chamar
esse endpoint legado manualmente pra esse CPF. `resumoCompleto.document` vem
`null` só se aquela etapa não foi registrada pra esse CPF (não deveria acontecer
no fluxo normal, já que `/api/selfie` só roda depois de `/api/document`).
`consultaCompleta.legitimuz` vem `null` só se `LEGITIMUZ_API_KEY` não estiver
configurada ou a Legitimuz não tiver encontrado o CPF. `resumoCompleto.arquivos`
só tem as chaves dos arquivos que existirem pra esse CPF — `document_back` fica
de fora se o documento não tiver verso (RG de alguns estados, por exemplo).

**Duplicidade facial confirmada (`409`)** — resposta simples, sem `resumoCompleto`,
sem pedir reenvio nem bloquear tentativas futuras:

```json
{ "error": "Este rosto já está associado a outra conta (foto duplicada)." }
```

Dispara quando o Face Search encontra esse mesmo rosto numa sessão aprovada com um
`vendor_data` **diferente do atual** — inclusive o do mesmo CPF num lote anterior
(ver [Lotes de sessão](#lotes-de-sessão-da-didit-vendor_data) abaixo): só a
**primeira** verificação daquele rosto passa por aqui sem bloqueio; qualquer
repetição depois (mesmo CPF ou não) é tratada como duplicidade.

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
| `ip_attempts` | contador em memória anterior | Teto de `IP_CHECK_MAX_ATTEMPTS` tentativas de `/api/ip` por CPF. |
| `didit_sessions` | não existia | Numera o lote/`vendor_data` atual de cada CPF e trava documento/selfie em um uso por lote (ver [Lotes de sessão](#lotes-de-sessão-da-didit-vendor_data)) — avança a cada `POST /api/sessao`. |
| `cpf_consultas` | não existia | Histórico/auditoria de toda consulta feita em `/api/cpf`, `/api/legitimuz` e `/api/consulta` (fornecedor, se encontrou, resposta crua, data). |
| `api_tokens` | `x-internal-key` fixa (removida) | Credenciais dos clientes da API — um Bearer token por cliente, com hash SHA-256, criação/revogação individual. |
| `verification_steps` | não existia | Resultado bruto mais recente de `/api/ip`, `/api/document` e `/api/selfie` por CPF — é o que monta o `resumoCompleto` devolvido por `/api/selfie` e `/api/verificacao`. |
| `verification_files` | nada (arquivos eram descartados) | Os arquivos em si (documento frente/verso, retrato extraído, selfie) — reobtidos via `GET /api/arquivos/:cpf/:kind`. |
| `questionnaire_verifications` | não existia | Respostas do questionário da sessão hospedada, gravadas por `GET /api/sessao/:sessionId` com o CPF do `vendor_data`. `/api/verificacao` e `/api/ip` consultam essa tabela **pelo CPF** pra decidir se liberam o resto do ciclo. |
| `email_verifications` | não existia | Legado: histórico da antiga confirmação de email (antes do questionário). Ninguém grava nem consulta mais. |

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
| `DIDIT_IP_WORKFLOW_ID` | Para `POST /api/sessao` | `workflow_id` (Console da Didit) de um workflow com os módulos **Questionnaire** + **Device & IP Analysis** habilitados juntos (hoje `c06112c6-6fc8-4004-88da-94ed116841f7`, "QUESTIONARIO IP"). Sem isso, `POST /api/sessao` responde `500`. |
| `QUESTIONARIO_MAX_AGE_MINUTES` | Não (padrão `30`) | Prazo que um questionário "Approved" com SIM em `GET /api/sessao/:id` continua valendo pra `/api/verificacao` e `/api/ip`. Aceita o nome antigo `EMAIL_VERIFICATION_MAX_AGE_MINUTES`. |
| `DIDIT_SESSION_LANGUAGE` | Não (padrão `pt-BR`) | Idioma da tela hospedada: prefixo colocado na `url` devolvida por `POST /api/sessao`. |
| `QUESTIONARIO_RESPOSTA_SIM` | Não (padrão `value_1`) | `value` da opção SIM no questionário da Didit (a decisão não traz o rótulo pt-BR). |
| `CPF_CONSULTA_MAX_AGE_MINUTES` | Não (padrão `30`) | Prazo que uma consulta de CPF (`/api/cpf`, `/api/legitimuz` ou `/api/consulta`) continua valendo pra `POST /api/sessao` aceitar sem pedir a consulta de novo. |
| `IMPORT_API_KEY` | `POST /import` e a importação automática no fim de `POST /api/verificacao` | Key da Nomad (`X-Api-Key` em `https://nomadpay.pro/importar`). Sem ela, o `/import` responde `500` e `importNomad` vem com `status: 500`. |
| `OPENAI_API_KEY` (ou `API_KEY_OPENAI`) | Para `POST /api/gerar-rosto` e a foto automática em `POST /api/verificacao` | Chave da OpenAI (`gpt-image-2`). Sem ela, os dois falham (`500` com mensagem clara) — o servidor avisa no boot se estiver faltando. |
| `BLOCK_DECEASED` | Não (padrão bloqueia) | Se for exatamente `"false"`, óbito (Legitimuz) deixa de bloquear a geração do documento. |
| `BLOCK_PEP` | Não (padrão não bloqueia) | Se for exatamente `"true"`, PEP (Legitimuz) passa a bloquear a geração do documento. |
| `BLOCK_CPF_IRREGULAR` | Não (padrão não bloqueia) | Se for exatamente `"true"`, situação cadastral diferente de "regular" (Legitimuz) passa a bloquear a geração do documento. |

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
