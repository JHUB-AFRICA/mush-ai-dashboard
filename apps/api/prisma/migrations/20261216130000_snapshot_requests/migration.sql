-- On-demand camera snapshot requests (dashboard -> bridge -> ESP32)
CREATE TABLE "SnapshotRequest" (
    "id" TEXT NOT NULL,
    "camId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "SnapshotRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SnapshotRequest_cam_idx" ON "SnapshotRequest"("camId", "createdAt");
