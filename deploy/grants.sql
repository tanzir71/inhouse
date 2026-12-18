GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO inhouse_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO inhouse_runtime;
REVOKE INSERT, UPDATE, DELETE ON inhouse_migration FROM inhouse_runtime;
REVOKE UPDATE, DELETE ON ledger, log FROM inhouse_runtime;
GRANT UPDATE (undone_by) ON log TO inhouse_runtime;
