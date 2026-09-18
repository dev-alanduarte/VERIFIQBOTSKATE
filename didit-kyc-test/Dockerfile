FROM node:20-slim

WORKDIR /app

# Libs nativas do node-canvas (usado pra gerar o documento CNH/RG no servidor,
# a mesma lógica que antes só existia como <canvas> no navegador). São libs de
# build (Cairo/Pango/etc.) — pkg-config + os *-dev correspondentes.
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential pkg-config python3 \
      libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server.js"]
