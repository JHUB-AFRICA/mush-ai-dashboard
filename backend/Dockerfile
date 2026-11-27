FROM oven/bun:1-alpine
WORKDIR /app/backend

# Copy backend application source and schema
COPY backend/package.json ./
COPY backend/src/ ./src/
COPY backend/prisma/ ./prisma/

EXPOSE 5000
ENV PORT=5000
ENV NODE_ENV=production

CMD ["bun", "run", "src/server.ts"]
