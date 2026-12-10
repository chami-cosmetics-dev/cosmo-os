ALTER TABLE "EmployeeProfile" ADD COLUMN "internUserId" TEXT;
CREATE UNIQUE INDEX "EmployeeProfile_internUserId_key" ON "EmployeeProfile"("internUserId");
