-- Area Headings: allow ProjectHeading to belong to either a Project or an Area.
ALTER TABLE "ProjectHeading" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "ProjectHeading" ADD COLUMN "areaId" TEXT;

CREATE INDEX "ProjectHeading_areaId_idx" ON "ProjectHeading"("areaId");

ALTER TABLE "ProjectHeading" ADD CONSTRAINT "ProjectHeading_areaId_fkey"
FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;
