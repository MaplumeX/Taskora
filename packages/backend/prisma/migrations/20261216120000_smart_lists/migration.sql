-- CreateTable
CREATE TABLE "SmartList" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "icon" TEXT NOT NULL DEFAULT 'sparkles',
    "color" TEXT NOT NULL DEFAULT 'blue',
    "rules" TEXT NOT NULL DEFAULT '{"type":"group","combinator":"AND","children":[]}',
    "showCount" BOOLEAN NOT NULL DEFAULT true,
    "position" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "fieldClocks" JSONB,
    "fieldDigests" JSONB,

    CONSTRAINT "SmartList_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SmartList_userId_idx" ON "SmartList"("userId");

-- AddForeignKey
ALTER TABLE "SmartList" ADD CONSTRAINT "SmartList_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
