# Lark Account & Sync — Deployment Guide

## Components
- **Account & Sync API Server:** `server/lark-account-server/` (Rust + Axum + PostgreSQL)
- **Database Migrations:** `server/lark-account-server/migrations/001_initial.sql`
- **Local Development Reference Server:** `server/lark-account-dev-server.cjs` (zero-dependency Node.js server implementing the exact `/v1/*` contract for local testing)

## Production Deployment (PostgreSQL + Axum)
1. Provision a PostgreSQL 15+ database and create a dedicated role:
   ```sql
   CREATE USER lark WITH PASSWORD 'CHANGE_ME';
   CREATE DATABASE lark_account OWNER lark;
   ```
2. Copy `server/lark-account-server/.env.example` to `.env` and fill in `DATABASE_URL`, `PUBLIC_ACCOUNT_ORIGIN=https://account.lark.rocks`, and `PUBLIC_API_ORIGIN=https://api.lark.rocks`.
3. Build and run via Cargo or Docker:
   ```bash
   cd server/lark-account-server
   docker build -t lark-account-server .
   docker run -d --env-file .env -p 8080:8080 lark-account-server
   ```
   Migrations in `migrations/001_initial.sql` run automatically on startup via `sqlx::migrate!`.
4. Terminate TLS (HTTPS) in front of `:8080` using Caddy, Nginx, or Cloudflare for `api.lark.rocks` and `account.lark.rocks`.
5. Schedule daily `pg_dump` backups of `lark_account` with encrypted off-host retention.

## Local Development & Testing
Run the zero-dependency dev server on `127.0.0.1:43210`:
```bash
node server/lark-account-dev-server.cjs
```
Point Desktop Lark to it by setting `LARK_ACCOUNT_API=http://127.0.0.1:43210`.
