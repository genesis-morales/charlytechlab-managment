-- CreateEnum
CREATE TYPE "IntakePhotoView" AS ENUM ('TOP', 'BASE', 'DISPLAY', 'KEYBOARD', 'LEFT_SIDE', 'RIGHT_SIDE', 'SERIAL', 'DAMAGE', 'INTERNAL_FINDING', 'OTHER');

-- CreateEnum
CREATE TYPE "EvidencePurpose" AS ENUM ('INTAKE');

-- CreateEnum
CREATE TYPE "EvidenceState" AS ENUM ('PENDING', 'AVAILABLE', 'REMOVED');

-- CreateTable
CREATE TABLE "PrivateEvidence" (
    "id" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "purpose" "EvidencePurpose" NOT NULL,
    "storageKey" TEXT NOT NULL,
    "contentDigest" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "byteLength" INTEGER NOT NULL,
    "state" "EvidenceState" NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "availableAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "PrivateEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntakeEvidence" (
    "intakeId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "view" "IntakePhotoView" NOT NULL,

    CONSTRAINT "IntakeEvidence_pkey" PRIMARY KEY ("intakeId","evidenceId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PrivateEvidence_storageKey_key" ON "PrivateEvidence"("storageKey");

-- CreateIndex
CREATE INDEX "PrivateEvidence_workOrderDeviceId_purpose_state_idx" ON "PrivateEvidence"("workOrderDeviceId", "purpose", "state");

-- CreateIndex
CREATE UNIQUE INDEX "PrivateEvidence_id_workOrderDeviceId_key" ON "PrivateEvidence"("id", "workOrderDeviceId");

-- CreateIndex
CREATE INDEX "IntakeEvidence_evidenceId_workOrderDeviceId_idx" ON "IntakeEvidence"("evidenceId", "workOrderDeviceId");

-- CreateIndex
CREATE INDEX "IntakeEvidence_intakeId_view_idx" ON "IntakeEvidence"("intakeId", "view");

-- AddForeignKey
ALTER TABLE "PrivateEvidence" ADD CONSTRAINT "PrivateEvidence_workOrderDeviceId_fkey" FOREIGN KEY ("workOrderDeviceId") REFERENCES "WorkOrderDevice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PrivateEvidence" ADD CONSTRAINT "PrivateEvidence_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IntakeEvidence" ADD CONSTRAINT "IntakeEvidence_intakeId_workOrderDeviceId_fkey" FOREIGN KEY ("intakeId", "workOrderDeviceId") REFERENCES "IntakeRecord"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IntakeEvidence" ADD CONSTRAINT "IntakeEvidence_evidenceId_workOrderDeviceId_fkey" FOREIGN KEY ("evidenceId", "workOrderDeviceId") REFERENCES "PrivateEvidence"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PrivateEvidence" ADD CONSTRAINT "PrivateEvidence_valid_metadata" CHECK (
    "storageKey" ~ '^[0-9a-f]{64}$' AND "contentDigest" ~ '^[0-9a-f]{64}$'
    AND "byteLength" BETWEEN 1 AND 5242880
    AND "mediaType" IN ('image/jpeg', 'image/png', 'image/webp')
    AND (
        ("state" = 'PENDING' AND "availableAt" IS NULL AND "removedAt" IS NULL)
        OR ("state" = 'AVAILABLE' AND "availableAt" IS NOT NULL AND "removedAt" IS NULL)
        OR ("state" = 'REMOVED' AND "removedAt" IS NOT NULL
            AND ("availableAt" IS NULL OR "removedAt" >= "availableAt"))
    )
);

CREATE FUNCTION "protect_intake_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    closed_at timestamp;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Intake evidence links cannot be reassigned' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        SELECT "finalizedAt" INTO closed_at FROM "IntakeRecord" WHERE "id" = OLD."intakeId" FOR UPDATE;
    ELSE
        SELECT "finalizedAt" INTO closed_at FROM "IntakeRecord" WHERE "id" = NEW."intakeId" FOR UPDATE;
    END IF;
    IF closed_at IS NOT NULL THEN
        RAISE EXCEPTION 'Evidence of a finalized intake is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "IntakeEvidence_immutable_history" BEFORE INSERT OR UPDATE OR DELETE ON "IntakeEvidence"
    FOR EACH ROW EXECUTE FUNCTION "protect_intake_evidence"();

CREATE FUNCTION "protect_private_evidence_identity"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(OLD."id", OLD."workOrderDeviceId", OLD."purpose", OLD."storageKey", OLD."contentDigest",
           OLD."mediaType", OLD."byteLength", OLD."uploadedById", OLD."createdAt") IS DISTINCT FROM
       ROW(NEW."id", NEW."workOrderDeviceId", NEW."purpose", NEW."storageKey", NEW."contentDigest",
           NEW."mediaType", NEW."byteLength", NEW."uploadedById", NEW."createdAt") THEN
        RAISE EXCEPTION 'Private evidence identity and digest are immutable' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
        SELECT 1 FROM "IntakeEvidence" AS link
        JOIN "IntakeRecord" AS intake ON intake."id" = link."intakeId"
        WHERE link."evidenceId" = OLD."id" AND intake."finalizedAt" IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Private evidence of a finalized intake is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "PrivateEvidence_immutable_identity" BEFORE UPDATE ON "PrivateEvidence"
    FOR EACH ROW EXECUTE FUNCTION "protect_private_evidence_identity"();

