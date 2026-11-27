FROM oven/bun:1-alpine
WORKDIR /app

# Copy package manifests for dependency resolution
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/

# Install project dependencies
RUN bun install

# Copy backend source code
COPY backend/ ./backend/

WORKDIR /app/backend

EXPOSE 5000
ENV PORT=5000
ENV NODE_ENV=production

CMD ["bun", "run", "src/server.ts"]
