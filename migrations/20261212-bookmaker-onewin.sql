-- 1WIN cash desk API (src/onewin): new integration value for the bookmakers table.
-- Run in production BEFORE deploying the backend that uses it. Safe to run twice.
ALTER TYPE bookmakers_integration_enum ADD VALUE IF NOT EXISTS 'ONEWIN';
