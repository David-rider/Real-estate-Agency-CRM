-- One commission per deal and agent. If duplicates already exist the index is NOT created (nothing is deleted):
-- the notice below shows in the deploy log, and the application keeps its own check either way.
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM "Commission" GROUP BY "transactionId", "agentId" HAVING COUNT(*) > 1) THEN
        RAISE NOTICE 'Commission has duplicate (transactionId, agentId) rows; unique index skipped';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS "Commission_transactionId_agentId_key" ON "Commission"("transactionId", "agentId");
    END IF;
END $$;
