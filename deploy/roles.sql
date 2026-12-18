-- Runs once in a new Compose database. Managed PostgreSQL operators can
-- create the same two restricted roles with their own credentials.
\getenv app_password INHOUSE_APP_PASSWORD
\getenv migration_password INHOUSE_MIGRATION_PASSWORD
CREATE ROLE inhouse_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
CREATE ROLE inhouse_migrate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'migration_password';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO inhouse_migrate;
GRANT USAGE ON SCHEMA public TO inhouse_runtime;
