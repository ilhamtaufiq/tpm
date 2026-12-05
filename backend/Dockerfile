# syntax=docker/dockerfile:1
# Use official Python runtime as base image
FROM python:3.11-slim

# Set environment variables
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Only runtime deps. DB driver is PyMySQL (pure Python), so no gcc/mysqlclient build.
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    curl \
    tzdata && \
    rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Install dependencies (BuildKit cache keeps pip downloads across builds)
COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --no-cache-dir -r requirements.txt

# Copy project files
COPY . .

# Ensure upload directory exists and start script is executable
RUN mkdir -p uploads && chmod +x start.sh

# Expose backend port
EXPOSE 8100

# Run the startup script
CMD ["./start.sh"]
