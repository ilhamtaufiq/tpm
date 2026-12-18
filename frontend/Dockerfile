# syntax=docker/dockerfile:1
# Stage 1: Build the Expo web application
FROM node:20-slim AS build

# Build-time config (Expo meng-inline EXPO_PUBLIC_* saat export web)
ARG EXPO_PUBLIC_API_URL=""
ARG EXPO_PUBLIC_COMMIT=""
ENV EXPO_PUBLIC_API_URL=$EXPO_PUBLIC_API_URL
ENV EXPO_PUBLIC_COMMIT=$EXPO_PUBLIC_COMMIT
ENV CI=1
ENV EXPO_NO_TELEMETRY=1
ENV NODE_OPTIONS=--max-old-space-size=4096

# Set working directory
WORKDIR /app

# Install dependencies
# Install dependencies with caching and faster registry (optional)
COPY package*.json ./
# patches/ harus ada sebelum npm ci supaya postinstall patch-package bisa menerapkan patch
COPY patches ./patches
# Gunakan npm ci untuk instalasi lebih cepat dan konsisten (wajib ada package-lock.json)
# Opsional: Gunakan registry mirror, misal dari Cloudflare atau Taobao jika official lambat
RUN --mount=type=cache,target=/root/.npm \
    npm config set registry https://registry.npmjs.org/ && \
    npm ci --prefer-offline --no-audit

# Copy project files
COPY . .

# Build the web version
RUN npx expo export --platform web

# Stage 2: Serve the static files with Nginx
FROM nginx:alpine

# Copy the built files from the build stage
COPY --from=build /app/dist /usr/share/nginx/html

# Copy custom Nginx configuration
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Expose port 80
EXPOSE 80

# Start Nginx
CMD ["nginx", "-g", "daemon off;"]
