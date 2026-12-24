-- Trial-ending reminder emails: the last reminder already sent to this brokerage (days left: 3 or 1); null = none yet
ALTER TABLE "Organization" ADD COLUMN IF NOT EXISTS "trialReminderStage" INTEGER;
