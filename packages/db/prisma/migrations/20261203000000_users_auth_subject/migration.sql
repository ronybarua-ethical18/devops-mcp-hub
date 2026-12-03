-- Adds the Auth0 subject to users, so a verified token's `sub` finds its user (Phase 4).
-- Additive only: one nullable column and a unique index; existing rows are untouched.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "auth_subject" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_auth_subject_key" ON "users"("auth_subject");
