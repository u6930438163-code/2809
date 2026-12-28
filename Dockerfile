# Stage 1: Build frontend assets
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* bun.lock* ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

# Stage 2: Production runtime for Bastilla_OS / Statek 2809
FROM node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0

COPY package.json package-lock.json* bun.lock* ./
RUN npm install --no-audit --no-fund && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY server.ts ./server.ts
COPY server ./server
COPY src ./src
COPY worker ./worker
COPY migrations ./migrations
COPY scripts ./scripts
COPY metadata.json ./metadata.json
COPY tsconfig.json ./tsconfig.json
COPY vite.config.ts ./vite.config.ts

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8080
CMD ["npx", "tsx", "server.ts"]
