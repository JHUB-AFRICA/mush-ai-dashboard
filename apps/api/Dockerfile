FROM oven/bun:1-alpine
WORKDIR /app/api

# Copy API application source and schema
COPY apps/api/package.json ./
COPY apps/api/src/ ./src/
COPY apps/api/prisma/ ./prisma/

EXPOSE 5000
ENV PORT=5000
ENV NODE_ENV=production

CMD ["bun", "run", "src/server.ts"]
