-- Live VIGI stream URL pushed by the edge video tunnel
CREATE TABLE "StreamState" (
    "id" TEXT NOT NULL,
    "streamUrl" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StreamState_pkey" PRIMARY KEY ("id")
);
