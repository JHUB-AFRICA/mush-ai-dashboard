# Stage 1: Build the Angular + NG-ZORRO SPA
FROM docker.io/library/node:22-alpine AS builder
WORKDIR /app

COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci

COPY apps/web/angular.json apps/web/tsconfig.json apps/web/tsconfig.app.json apps/web/proxy.conf.json ./
COPY apps/web/src ./src
COPY apps/web/public ./public

RUN npm run build

# Stage 2: Production Nginx web server & reverse proxy
FROM docker.io/library/nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
