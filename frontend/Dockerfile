# Stage 1: Build React SPA
FROM node:22-alpine AS builder
WORKDIR /app

# Install dependencies
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

# Copy frontend source and configurations
COPY frontend/ ./

# Pass build argument for API base URL; empty string defaults to relative reverse proxy (/api/...)
ARG VITE_API_URL=""
ENV VITE_API_URL=${VITE_API_URL}

# Build static bundle with Vite
RUN npx vite build

# Stage 2: Production Nginx web server & reverse proxy
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
