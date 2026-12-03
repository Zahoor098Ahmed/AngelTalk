FROM node:24-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN MONGOMS_DISABLE_POSTINSTALL=1 npm ci

COPY tsconfig.json ./
COPY src/ ./src/
COPY scripts/ ./scripts/

RUN npm run build

FROM node:24-alpine AS runner

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

EXPOSE 4000

ENV NODE_ENV=production

CMD ["node", "dist/src/server.js"]

