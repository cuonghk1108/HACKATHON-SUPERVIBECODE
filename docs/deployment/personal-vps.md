# Deploy CashFlow Guard AI on a personal VPS

This runbook deploys the Next.js frontend, FastAPI backend, PostgreSQL, and Caddy
TLS reverse proxy with Docker Compose. It assumes a Linux VPS with a public IPv4
address, a domain name, and a Docker Compose v2 plugin.

> **Security warning — prototype readiness:** Do not use this deployment for
> real customer or financial data until the API authorization gaps and payment
> webhook validation described under [Before exposing this app](#before-exposing-this-app)
> are fixed. The Compose network and HTTPS protect transport and service
> boundaries; they do not make currently public API routes private.

## 1. Provision the VPS and domain

1. Create an Ubuntu 24.04 LTS VPS. For building the images on the server, start
   with at least 2 vCPUs, 4 GB RAM, and 30 GB SSD. A smaller host may run the
   application but can run out of memory while building Next.js and OCR assets.
2. Create DNS `A` records for the root domain (and `www`, if desired) pointing
   to the VPS IPv4 address. Add an `AAAA` record only if the VPS has working
   public IPv6 connectivity.
3. Wait for DNS to resolve before starting Caddy; Let's Encrypt must be able to
   reach the server on ports 80 and 443.

## 2. Harden the host and install Docker

1. Create a non-root deployment user and use SSH keys. Disable password SSH
   access after confirming key login works.
2. Install Docker Engine and the Compose plugin using Docker's official
   instructions: [Install Docker Engine](https://docs.docker.com/engine/install/).
3. Configure the provider firewall and host firewall to allow SSH only from
   trusted addresses where practical, plus inbound TCP ports 80 and 443. UDP
   443 is optional for HTTP/3.
4. Do **not** open ports 3000, 8000, 5432, or 5433 to the internet. This Compose
   deployment publishes only the Caddy ports.

## 3. Get the code and configure secrets

On the VPS, clone the repository and enter its root directory:

```bash
git clone https://github.com/cuonghk1108/HACKATHON-SUPERVIBECODE.git
cd HACKATHON-SUPERVIBECODE
git checkout main
cp deploy/vps/env.example .env.vps
chmod 600 .env.vps
```

Edit `.env.vps`:

- Set `DOMAIN` and `ACME_EMAIL` to real values.
- Generate a high-entropy database password and put the hex output into
  `POSTGRES_PASSWORD`:

  ```bash
  openssl rand -hex 32
  ```

- Keep `CASHFLOW_INIT=empty` for a new production database. `demo` inserts fake
  data and is only suitable for a throwaway test deployment.
- Leave `NEXT_PUBLIC_API_BASE` blank when using the supplied Caddy routing.
- Add AI and Zalo values only if those integrations are required. These are
  server-side secrets; never prefix them with `NEXT_PUBLIC_` or commit them.

The `.env.vps` file is ignored by Git. Back it up securely outside the
repository; it contains the database password and integration secrets.

## 4. Build and start the services

From the repository root on the VPS:

```bash
docker compose --env-file .env.vps -f compose.vps.yaml config --quiet
docker compose --env-file .env.vps -f compose.vps.yaml up -d --build
docker compose --env-file .env.vps -f compose.vps.yaml ps
```

The first build may take several minutes. The API's `/api/healthz` endpoint
checks its PostgreSQL connection and creates the initial schema. Caddy requests
and persists a TLS certificate automatically. Visit `https://DOMAIN/` and
`https://DOMAIN/api/healthz` after the services become healthy.

To inspect startup errors:

```bash
docker compose --env-file .env.vps -f compose.vps.yaml logs --tail=100
```

The API is available to the proxy on the internal Docker network only. The
FastAPI interactive docs are not routed publicly by Caddy; use an SSH tunnel or
temporarily secured access for maintenance rather than exposing them broadly.

## 5. Optional: import the existing SQLite ledger

Do this only if the old SQLite file is the intended source of production data.
The migration refuses to overwrite a populated target database and creates a
verified SQLite backup in the persistent `cashflow_vps_backups` volume.

1. Back up `data/cashflow.sqlite3` on the source machine and transfer it to the
   VPS using a secure method such as `scp`.
2. From the project root on the VPS, copy the file into the API container and
   run the importer:

   ```bash
   docker compose --env-file .env.vps -f compose.vps.yaml cp \
     /secure/path/cashflow.sqlite3 api:/tmp/cashflow.sqlite3
   docker compose --env-file .env.vps -f compose.vps.yaml exec -T api \
     python scripts/migrate_sqlite_to_postgres.py --source /tmp/cashflow.sqlite3
   ```

3. Copy the generated backup from the container to a secure host backup
   directory. Use the exact path printed by the importer:

   ```bash
   mkdir -p ./vps-backups
   docker compose --env-file .env.vps -f compose.vps.yaml cp \
     api:/app/data/backups/NAME_PRINTED_BY_IMPORTER ./vps-backups/
   ```

4. Confirm the importer reports the expected account, bill, and promise counts.
   Never use `docker compose down -v` to troubleshoot a migration; it deletes
   the PostgreSQL data volume.

## 6. Back up PostgreSQL and test restoration

Create encrypted, off-VPS backups on a schedule. A basic unencrypted dump
illustration (protect the resulting file and move it off the server promptly):

```bash
mkdir -p ./vps-backups
docker compose --env-file .env.vps -f compose.vps.yaml exec -T postgres \
  pg_dump -U cashflow -d cashflow | gzip > \
  "./vps-backups/cashflow-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
```

Automate retention and offsite transfer using a secure backup destination.
Periodically restore a backup into a separate test database and verify the
application data. A Docker volume is persistence, **not** a backup.

## 7. Updating and operating

To deploy a new version:

```bash
git pull --ff-only
docker compose --env-file .env.vps -f compose.vps.yaml up -d --build
docker image prune -f
```

Review logs after updates and monitor free disk space. Keep the operating
system, Docker Engine, and images patched. Before schema-affecting releases,
take and verify a database backup. Do not remove named volumes during routine
updates. For rollback, deploy a known-good commit and follow its database
migration compatibility notes.

## Before exposing this app

This repository currently has important prototype limitations:

- Bill, debt, and forecast endpoints do not require the logged-in user. Adding
  authentication alone is insufficient: the ledger and account tables do not
  partition records by user or shop.
- Registration is open, and separate accounts do not yet have separate books.
- The demo payment webhook accepts unsigned events. Never connect it to a real
  payment provider or treat it as proof of payment until provider signatures,
  replay protection, and reconciliation are implemented and tested.
- Zalo inbox review uses a bearer review token; give it a unique high-entropy
  value and rotate it if exposed. Verify webhook secrets and event behavior
  before configuring a public callback.
- AI extraction can send message or invoice content to the configured provider.
  Review privacy, consent, data-retention, and jurisdiction requirements before
  enabling it for real data.

For a public deployment with real financial records, first protect every
private route, establish user/shop authorization and ownership checks, secure
registration, validate provider webhooks, and perform a security review. Until
then, restrict access to a trusted test group and use synthetic data.
