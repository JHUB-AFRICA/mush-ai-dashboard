-- CreateTable Batch
CREATE TABLE IF NOT EXISTS "Batch" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "strain" TEXT NOT NULL,
    "substrateComposition" TEXT,
    "substrateDryWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 12.0,
    "substrateMoisturePct" DOUBLE PRECISION NOT NULL DEFAULT 62.0,
    "inoculationDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currentStage" TEXT NOT NULL DEFAULT 'Pinning',
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable YieldRecord
CREATE TABLE IF NOT EXISTS "YieldRecord" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "flushNumber" INTEGER NOT NULL,
    "harvestDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "freshWeightKg" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "YieldRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Batch_code_key" ON "Batch"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "YieldRecord_batchId_idx" ON "YieldRecord"("batchId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'YieldRecord_batchId_fkey'
  ) THEN
    ALTER TABLE "YieldRecord" ADD CONSTRAINT "YieldRecord_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
