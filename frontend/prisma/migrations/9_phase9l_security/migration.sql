-- Security pass (2026-12-16).
--
-- 1. Counters shared by every instance (production has no Redis). ADDITIVE.
--    The key is a SHA-256: no address, IP or account id is readable here.
CREATE TABLE "RateLimitCounter" (
    "key" TEXT NOT NULL,
    "hits" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitCounter_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "RateLimitCounter_resetAt_idx" ON "RateLimitCounter"("resetAt");

-- 2. Accounts opened with an address nobody proved, that Google has since
--    linked: the old password was already refused at sign-in, but the sessions
--    it opened still worked. Drop that password, close those sessions (Google
--    signs the owner back in), and record the address as proved by Google.
UPDATE "User" u
SET "passwordHash" = NULL,
    "emailVerifiedAt" = CURRENT_TIMESTAMP,
    "tokenVersion" = u."tokenVersion" + 1
WHERE u."emailVerifiedAt" IS NULL
  AND EXISTS (SELECT 1 FROM "OAuthAccount" o WHERE o."userId" = u."id");
