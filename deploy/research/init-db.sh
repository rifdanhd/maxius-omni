#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v app_password="$RESEARCH_DB_PASSWORD" <<'SQL'
CREATE ROLE maxius_research LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
ALTER DATABASE maxius_research_demo OWNER TO maxius_research;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
SQL
