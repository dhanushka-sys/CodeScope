
FROM node:24-bookworm-slim AS builder

WORKDIR /app

# Install the exact pnpm version used by CodeScope
RUN npm install --global pnpm@11.25.0

COPY . .

# Install dependencies using the existing lockfile
RUN pnpm install --frozen-lockfile --ignore-scripts --fetch-retries=5 --fetch-timeout=600000

RUN pnpm build

FROM node:24-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public

USER node

EXPOSE 3000

CMD ["node", "apps/web/server.js"]
