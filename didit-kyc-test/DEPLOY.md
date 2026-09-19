# Deploy no VPS

Passo a passo pra colocar o `didit-kyc-test` no ar num VPS via Docker Compose.
Contrato dos endpoints: [documentacao.md](documentacao.md). Checklist de
funcionamento (rodar antes deste guia): [teste.md](teste.md).

## 1. Pré-requisitos no VPS

```bash
# Docker + Docker Compose plugin (Debian/Ubuntu)
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # relogue depois disso
docker compose version
```

## 2. Clonar o repositório

O repo `dev-alanduarte/VERIFICAR-AUTO-` é **privado**. No VPS, autentique com uma
chave SSH cadastrada no GitHub ou um token de acesso pessoal (PAT):

```bash
git clone git@github.com:dev-alanduarte/VERIFICAR-AUTO-.git
cd VERIFICAR-AUTO-/didit-kyc-test
```

## 3. Configurar o `.env`

O `.env` **não** vai pro repositório (está no `.gitignore`) — crie na mão no VPS:

```bash
nano .env
```

Variáveis necessárias (valores reais só existem no seu `.env` local e no do VPS,
nunca commitados):

| Variável | Descrição |
|---|---|
| `DIDIT_API_KEY` | Chave da API da Didit |
| `LEGITIMUZ_API_KEY` | Chave da API da Legitimuz |
| `PORT` | Porta interna do app (padrão `3000`, não precisa setar) |
| `DATABASE_URL` | Sobrescrita pelo `docker-compose.yml` para apontar pro serviço `db` — não precisa setar aqui |
| `DEMO_API_TOKEN` | Token (criado com `token:create`) usado pela página de demo em `public/` |
| `FACE_DUPLICATE_BLOCK_THRESHOLD` / `FACE_DUPLICATE_REVIEW_THRESHOLD` | Limiares de similaridade facial |
| `TRUST_PROXY` | **`true`** em produção — sem isso o Express não confia no `X-Forwarded-For` do Nginx e o IP real do visitante não é capturado (só funciona junto com o `proxy_set_header X-Forwarded-For` da seção 5) |

Não inclua `TEST_IP` em produção — essa variável força um IP fixo e é só para
testes locais (veja [teste.md](teste.md)). Com `TEST_IP` vazio/ausente e
`TRUST_PROXY=true`, `getObservedIp()` usa `cf-connecting-ip` (se tiver
Cloudflare na frente) ou `req.ip` via proxy — ver `server.js` linha 121.

## 4. Subir os containers

```bash
docker compose up -d --build
docker compose logs -f app   # espere "Teste aberto em http://localhost:3000"
```

Crie o token de produção (não reaproveite tokens de teste local):

```bash
docker compose exec app npm run token:create -- "Produção"
```

Cole esse valor em `DEMO_API_TOKEN` no `.env` e reinicie o app:

```bash
docker compose up -d app
```

## 5. Expor com HTTPS (reverse proxy)

A app escuta em `3000` só localmente por padrão — não exponha essa porta
direto pra internet. Use um reverse proxy com TLS na frente, por exemplo Nginx +
Certbot:

```nginx
server {
    listen 80;
    server_name verificauto.tech www.verificauto.tech;

    # o app aceita upload de até 10MB por arquivo (multer, server.js) — o padrão do
    # Nginx é 1MB e corta antes de chegar no app (413 Request Entity Too Large)
    client_max_body_size 20M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Salve isso em `/etc/nginx/sites-available/verificauto.tech`, ative e teste:

```bash
ln -s /etc/nginx/sites-available/verificauto.tech /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

Confirme que o DNS já propagou antes do certbot (`dig verificauto.tech +short` deve
retornar `2.57.91.91`), depois:

```bash
apt-get install -y certbot python3-certbot-nginx
certbot --nginx -d verificauto.tech -d www.verificauto.tech
```

## 6. Firewall

Libere só o necessário — o Postgres (`5433` no host) não deve ficar acessível
pela internet:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
```

## 7. Backup do banco

O volume `didit_pg_data` guarda `cpf_consultas`, `verification_steps` e
`verification_files` (metadados — os arquivos enviados ficam em `data/`, que
também não vai pro Git). Faça backup dos dois:

```bash
# dump do Postgres
docker compose exec db pg_dump -U didit didit_kyc > backup-$(date +%F).sql

# arquivos enviados (documentos/selfies dos usuários — dado sensível, guarde com cuidado)
tar czf data-backup-$(date +%F).tar.gz data/
```

## Checklist antes de subir

- [ ] Rodou o [roteiro de testes](teste.md) completo localmente e passou
- [ ] `.env` de produção criado no VPS (nunca copiado do `.git`, nunca commitado)
- [ ] `TEST_IP` **não** está no `.env` de produção, e `TRUST_PROXY=true` está
- [ ] Token de produção criado via `token:create` e configurado em `DEMO_API_TOKEN`
- [ ] Reverse proxy com HTTPS na frente da porta `3000`
- [ ] Porta `5433` (Postgres) bloqueada no firewall, não exposta à internet
- [ ] Testou um fluxo completo (ip → document → selfie) contra o domínio público
- [ ] Backup do volume Postgres e da pasta `data/` configurado (cron ou manual)

## Comandos úteis

```bash
docker compose logs -f app          # logs em tempo real
docker compose restart app          # reiniciar só o app
docker compose down && docker compose up -d --build   # rebuild limpo
docker compose exec app npm run token:list             # listar tokens ativos
```
