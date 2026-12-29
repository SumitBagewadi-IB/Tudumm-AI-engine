-- What users see about a research analyst on /app/analysts. An analyst shows there once they have
-- published something, or earlier when the owner turns `listed` on.
-- Apply this before deploying the code that reads it.
ALTER TABLE analysts ADD COLUMN bio TEXT;
ALTER TABLE analysts ADD COLUMN focus TEXT;
ALTER TABLE analysts ADD COLUMN listed INTEGER NOT NULL DEFAULT 0;
