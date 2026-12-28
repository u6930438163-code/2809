# Stage 1: Build frontend assets
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
RUN npm run build

# Stage 2: Production runtime for Bastilla_OS / Statek 2809
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0

COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund && npm cache clean --force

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
