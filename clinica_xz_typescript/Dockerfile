FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.30.1 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile

FROM deps AS builder
COPY . .
ARG DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/clinica_demo"
ENV DATABASE_URL=${DATABASE_URL}
RUN pnpm exec prisma generate
RUN pnpm build
RUN pnpm worker:build

FROM node:22-alpine AS web
ENV NODE_ENV=production
ENV TZ=America/Sao_Paulo
WORKDIR /app
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
EXPOSE 3000
CMD ["node", "server.js"]

FROM node:22-alpine AS worker
ENV NODE_ENV=production
ENV TZ=America/Sao_Paulo
WORKDIR /app
COPY --from=builder /app/dist/worker ./dist/worker
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/prisma ./prisma
CMD ["node", "dist/worker/worker/index.js"]
