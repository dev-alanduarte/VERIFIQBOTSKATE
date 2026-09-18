# Roteiro de testes — antes de subir pra VPS

Checklist prático pra testar a API local (via Docker) antes de migrar pro VPS.
Contrato completo de cada endpoint: [documentacao.md](documentacao.md). Passo a
passo de deploy: [DEPLOY.md](DEPLOY.md).

## 0. Preparar o ambiente

```bash
cd didit-kyc-test
cp .env.example .env   # se ainda não existir
# edite o .env: DIDIT_API_KEY, LEGITIMUZ_API_KEY, TEST_IP=8.8.8.8 (só para teste local)

docker-compose up -d --build
docker-compose logs -f app     # Ctrl+C pra sair depois de ver "Teste aberto em http://localhost:3000"
```

Crie um token de teste e exporte como variável de ambiente (todos os comandos
abaixo usam `$TOKEN`):

```bash
docker-compose exec app npm run token:create -- "Teste local"
# copie o valor impresso (começa com dkyc_...) e exporte:
export TOKEN="dkyc_..."
export BASE="http://localhost:3000"
```

Se a página de demo no navegador (`http://localhost:3000`) não estiver
autenticando, falta colocar esse (ou outro) token em `DEMO_API_TOKEN` no `.env`
e reiniciar: `docker-compose up -d app`.

---

## 1. Autenticação — confirmar que o Bearer token está protegendo tudo

```bash
# Sem header — precisa dar 401
curl -s -w "\nHTTP:%{http_code}\n" "$BASE/api/cpf?cpf=60162337060"

# Token errado — precisa dar 401
curl -s -w "\nHTTP:%{http_code}\n" -H "Authorization: Bearer token-invalido" "$BASE/api/cpf?cpf=60162337060"

# Token certo — precisa dar 200
curl -s -w "\nHTTP:%{http_code}\n" -H "Authorization: Bearer $TOKEN" "$BASE/api/cpf?cpf=60162337060" | tail -c 200
```

- [ ] Sem header → `401 {"error":"Header \"Authorization: Bearer <token>\" ausente."}`
- [ ] Token errado → `401 {"error":"Token inválido, ausente ou revogado."}`
- [ ] Token certo → `200` com o JSON da NomadPay

### Revogação

```bash
docker-compose exec app npm run token:list                # veja o id do token de teste
docker-compose exec app npm run token:revoke -- <id>
curl -s -w "\nHTTP:%{http_code}\n" -H "Authorization: Bearer $TOKEN" "$BASE/api/cpf?cpf=60162337060"
```

- [ ] Depois de revogado, o mesmo token que funcionava agora dá `401`

Depois disso, crie um token novo (o revogado não volta) e atualize `$TOKEN`.

---

## 2. Consultas de CPF

CPFs conhecidos pra testar (dados reais, cuidado ao compartilhar essa saída):

| CPF | Esperado |
|---|---|
| `60162337060` | Encontrado nos dois fornecedores, sem PEP/óbito — segue normal |
| `94013977400` | Titular **falecido** — bloqueia com `403 DECEASED` em `/api/cpf` |
| `11111111111` | Não encontrado na NomadPay — `404` com mensagem padrão |

```bash
# NomadPay isolada (com gate de compliance: bloqueia se PEP/óbito)
curl -s -H "Authorization: Bearer $TOKEN" -w "\nHTTP:%{http_code}\n" "$BASE/api/cpf?cpf=60162337060" | tail -c 200
curl -s -H "Authorization: Bearer $TOKEN" -w "\nHTTP:%{http_code}\n" "$BASE/api/cpf?cpf=94013977400"
curl -s -H "Authorization: Bearer $TOKEN" -w "\nHTTP:%{http_code}\n" "$BASE/api/cpf?cpf=11111111111"

# Legitimuz isolada (não tem gate — sempre devolve, mesmo se falecido/PEP)
curl -s -H "Authorization: Bearer $TOKEN" -w "\nHTTP:%{http_code}\n" "$BASE/api/legitimuz?cpf=94013977400" | tail -c 300

# Combinada (NomadPay + Legitimuz, sem gate de compliance)
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/consulta?cpf=60162337060" | head -c 300
```

- [ ] `60162337060` → `200`, JSON da NomadPay
- [ ] `94013977400` em `/api/cpf` → `403 {"status":"blocked","reason":"DECEASED",...}`
- [ ] `94013977400` em `/api/legitimuz` → `200`, com `basic_data.is_deceased: true`
- [ ] `11111111111` → `404 {"success":false,"message":"CPF nao encontrado no sistema de busca."}`
- [ ] CPF com menos/mais de 11 dígitos → `400 {"error":"CPF inválido."}`

### Limite de requisições (20/min por cliente)

```bash
for i in $(seq 1 25); do
  curl -s -o /dev/null -w "%{http_code} " -H "Authorization: Bearer $TOKEN" "$BASE/api/cpf?cpf=60162337060"
done
echo
```

- [ ] As primeiras ~20 respostas são `200`, depois vira `429`

---

## 3. Fluxo completo numa chamada só (`/api/verificacao`) — recomendado

Só precisa de CPF + uma foto de rosto — o documento (CNH ou RG) é gerado no
próprio servidor. Roda CPF → gera documento → ip → document → selfie, tudo numa
chamada, e devolve o `resumoCompleto` já no final.

```bash
curl -s -H "Authorization: Bearer $TOKEN" -X POST "$BASE/api/verificacao" \
  -F "cpf=60162337060" \
  -F "foto=@/caminho/para/foto-de-rosto.jpg" \
  -w "\nHTTP:%{http_code}\n"
```

⚠️ Isso chama a NomadPay, a Legitimuz (se configurada) e até 3 endpoints pagos da
Didit (`ip/risk/`, `id-verification/`, `passive-liveness/` + `face-search/` +
`face-match/` se a prova de vida passar) numa única chamada — cada teste é uma
sequência de chamadas pagas, não repita à toa.

- [ ] Com uma foto de rosto real → `200`, com `tipo`, `nome`, `ipAddress` e
      `resumoCompleto` completo (`consultaCompleta`, `ip`, `document`, `selfie`, `arquivos`)
- [ ] Com uma foto sem rosto detectável → para na prova de vida: `400` com
      `error: "Prova de vida com status Declined..."`, mas **o documento já
      passou** pela Didit antes disso (confira `resumoCompleto.document.status`)
- [ ] CPF falecido/PEP (`94013977400`) → `403` antes de gerar qualquer documento
      (não gasta chamada de Didit)
- [ ] Sem o campo `foto` → `400 {"error":"A foto é obrigatória."}`
- [ ] Depois de um `200`, os arquivos ficam em `resumoCompleto.arquivos` — baixe
      um pra confirmar (ver seção 4)

### Limpar dados de teste

Cada chamada de teste bem-sucedida marca o CPF como "documento já processado"
(pra não cobrar de novo por engano) e grava tentativas de IP. Pra repetir o
teste com o mesmo CPF sem esperar o teto, limpe manualmente:

```bash
CPF=60162337060
docker exec didit-kyc-test-db-1 psql -U didit -d didit_kyc -c "
DELETE FROM processed_documents WHERE cpf_digits='$CPF';
DELETE FROM ip_attempts WHERE cpf_digits='$CPF';
"
```

---

## 4. Fluxo em etapas (ip → document → selfie)

Use isso só se precisar de controle fino entre os passos (mostrar cada resultado
pro usuário antes de continuar, por exemplo) — pra maioria dos casos,
`/api/verificacao` (seção 3) é mais simples. Esse fluxo precisa de arquivos de
imagem reais (documento frente/verso, selfie) já prontos. Mais fácil de testar
pela própria página web (`http://localhost:3000`) do que via curl. Pelo navegador:

1. Preencha CPF + foto → **Gerar documento**.
2. **Enviar IP e documento**.
3. Confira cada bloco de resultado (`ip-result`, `document-result`,
   `selfie-result`, `final-result`).

Se preferir testar via curl/Insomnia com arquivos prontos:

```bash
# IP (precisa de TEST_IP configurado no .env pra funcionar em localhost)
curl -s -H "Authorization: Bearer $TOKEN" -X POST "$BASE/api/ip" \
  -H "Content-Type: application/json" \
  -d '{"nome":"TESTE","cpf":"60162337060"}'

# Documento (front é obrigatório; documentNumber/nome ajudam a formar o vendorData)
curl -s -H "Authorization: Bearer $TOKEN" -X POST "$BASE/api/document" \
  -F "front=@/caminho/para/frente.jpg" \
  -F "back=@/caminho/para/verso.jpg" \
  -F "cpf=60162337060" \
  -F "documentNumber=123456" \
  -F "nome=TESTE"

# Selfie (precisa ter rodado /api/document antes, com o MESMO cpf+nome)
curl -s -H "Authorization: Bearer $TOKEN" -X POST "$BASE/api/selfie" \
  -F "selfie=@/caminho/para/selfie.jpg" \
  -F "cpf=60162337060" \
  -F "nome=TESTE"
```

- [ ] `/api/ip` com IP local (sem `TEST_IP`) → `400` pedindo pra configurar `TEST_IP`
- [ ] `/api/ip` 5ª tentativa pro mesmo CPF (padrão: teto de 4) → `429 IP_CHECK_ATTEMPTS_EXCEEDED`
- [ ] `/api/document` sem `front` → `400 {"error":"A frente é obrigatória."}`
- [ ] `/api/document` repetido com o mesmo `cpf`/`documentNumber` já aprovado → `409 DOCUMENT_ALREADY_SUBMITTED`
- [ ] `/api/selfie` sem ter rodado `/api/document` antes (cpf/nome novos) → `400` pedindo pra enviar o documento primeiro
- [ ] `/api/selfie` com sucesso → resposta inclui `resumoCompleto` com `consultaCompleta`, `ip`, `document` e `arquivos`

### Conferir o resumo completo e os arquivos

```bash
# Depois de um /api/selfie com sucesso pro CPF X, os arquivos ficam recuperáveis:
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/arquivos/<cpf>/document_front" -o frente_salva.jpg
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/arquivos/<cpf>/selfie" -o selfie_salva.jpg
```

- [ ] Os arquivos baixados abrem normalmente (são a mesma imagem enviada)
- [ ] `kind` inexistente (ex.: `document_back` quando não foi enviado verso) → `404`

---

## 5. Conferir os dados no Postgres

```bash
docker exec didit-kyc-test-db-1 psql -U didit -d didit_kyc -c "\dt"

docker exec didit-kyc-test-db-1 psql -U didit -d didit_kyc -c \
  "SELECT cpf_digits, source, found, created_at FROM cpf_consultas ORDER BY created_at DESC LIMIT 10;"

docker exec didit-kyc-test-db-1 psql -U didit -d didit_kyc -c \
  "SELECT cpf_digits, step, status, created_at FROM verification_steps ORDER BY created_at DESC LIMIT 10;"

docker exec didit-kyc-test-db-1 psql -U didit -d didit_kyc -c \
  "SELECT cpf_digits, kind, created_at FROM verification_files ORDER BY created_at DESC LIMIT 10;"
```

- [ ] Toda consulta de CPF que você fez aparece em `cpf_consultas`
- [ ] Toda etapa (`ip`/`document`/`selfie`) que você rodou aparece em `verification_steps`
- [ ] Os arquivos enviados aparecem em `verification_files`

---

## 6. Antes de subir pro VPS

Isso aqui é sobre **funcionamento**; o checklist de **produção** (proxy, HTTPS,
variáveis) está em [DEPLOY.md](DEPLOY.md#checklist-antes-de-subir) — os dois se
complementam, rode os dois antes de ir pro ar.

- [ ] Todos os itens das seções 1–5 acima passaram
- [ ] `docker-compose down && docker-compose up -d --build` sobe limpo (sem depender de estado deixado por testes manuais)
- [ ] Removeu `TEST_IP` do `.env` de produção (é só pra teste local)
- [ ] Token de produção criado e testado — **não** reaproveite os tokens de teste locais
- [ ] Testou pelo menos um fluxo completo (ip → document → selfie) de ponta a ponta com o `resumoCompleto` saindo certo
