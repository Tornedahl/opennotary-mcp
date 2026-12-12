# Container för Glamas kontroller: servern ska starta, svara på introspection
# (initialize + tools/list) och sedan avsluta rent. Inga hemligheter i imagen —
# NOTARY_URL och PAYER_PRIVATE_KEY sätts som miljövariabler vid körning.
FROM node:22-alpine

WORKDIR /app

# Endast runtime-beroenden: mppx/viem är optional och behövs bara för betalning.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional && npm cache clean --force

COPY index.js README.md LICENSE ./

ENV NOTARY_URL=https://radxa-intranet.tail0b8c25.ts.net
ENV NODE_ENV=production

# stdio-transport: ingen port, inget HTTP. Värden pratar JSON-RPC över stdin/stdout.
ENTRYPOINT ["node", "index.js"]
