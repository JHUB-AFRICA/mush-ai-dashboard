FROM docker.io/oven/bun:1-alpine
WORKDIR /app/api

# Copy API application source and schema
COPY apps/api/package.json ./
COPY apps/api/src/ ./src/
COPY apps/api/prisma/ ./prisma/

EXPOSE 5000
ENV PORT=5000
ENV NODE_ENV=production

# --no-install: fail fast (caught) on the optional Composer import instead of
# Bun auto-installing @prisma/composer at runtime, which hangs startup in the slim image.
CMD ["bun", "run", "--no-install", "src/server.ts"]
