FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund
COPY . .
RUN JWT_SECRET="$(openssl rand -base64 48)" PII_ENC_KEY="$(openssl rand -hex 32)" SYNC_RETRY_DISABLED=true AUTO_SYNC_DISABLED=true AUTO_ORDERS_DISABLED=true ORDER_RUN_SWEEP_DISABLED=true npm run build

FROM base AS runtime
LABEL org.opencontainers.image.source="https://github.com/rifdanhd/maxius-omni"
ENV NODE_ENV=production \
    PORT=3000 \
    SYNC_RETRY_DISABLED=true \
    AUTO_SYNC_DISABLED=true \
    AUTO_ORDERS_DISABLED=true \
    ORDER_RUN_SWEEP_DISABLED=true
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
CMD ["npm", "run", "start", "--", "--hostname", "0.0.0.0", "--port", "3000"]
