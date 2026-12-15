-- AlterTable
ALTER TABLE "Project" ADD COLUMN "headingId" TEXT;

-- CreateIndex
CREATE INDEX "Project_headingId_idx" ON "Project"("headingId");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_headingId_fkey" FOREIGN KEY ("headingId") REFERENCES "ProjectHeading"("id") ON DELETE SET NULL ON UPDATE CASCADE;
