#!/bin/bash
set -e

# Wait for database to be ready (handled by healthcheck but extra safety)
echo "Waiting for database..."

# Run migrations. Jika migrasi gagal, container berhenti agar Coolify
# menandai deploy gagal, bukan menjalankan app dengan skema lama.
echo "Running database migrations..."
alembic upgrade head

# Start server (single worker: realtime manager bersifat in-process)
echo "Starting server..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
