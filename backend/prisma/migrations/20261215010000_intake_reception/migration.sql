-- CreateEnum
CREATE TYPE "IntakeStage" AS ENUM ('PICKUP', 'WORKSHOP');

-- AlterTable
ALTER TABLE "WorkOrderDevice" ADD COLUMN     "workflowVersion" INTEGER;

-- CreateTable
CREATE TABLE "IntakeRecord" (
    "id" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "stage" "IntakeStage" NOT NULL,
    "revision" INTEGER NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "recordedById" TEXT NOT NULL,
    "customerSnapshot" JSONB NOT NULL,
    "equipmentSnapshot" JSONB NOT NULL,
    "problemReported" TEXT NOT NULL,
    "observations" JSONB NOT NULL,
    "accessories" JSONB NOT NULL,
    "correctionReason" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "copyHtml" TEXT,
    "copyDigest" TEXT,
    "copyTemplateVersion" TEXT,

    CONSTRAINT "IntakeRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IntakeRecord_id_workOrderDeviceId_key" ON "IntakeRecord"("id", "workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "IntakeRecord_workOrderDeviceId_stage_revision_key" ON "IntakeRecord"("workOrderDeviceId", "stage", "revision");

-- CreateIndex
CREATE INDEX "WorkOrderDevice_deviceId_idx" ON "WorkOrderDevice"("deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrderDevice_id_workOrderId_key" ON "WorkOrderDevice"("id", "workOrderId");

-- AddForeignKey
ALTER TABLE "IntakeRecord" ADD CONSTRAINT "IntakeRecord_workOrderDeviceId_fkey" FOREIGN KEY ("workOrderDeviceId") REFERENCES "WorkOrderDevice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IntakeRecord" ADD CONSTRAINT "IntakeRecord_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE UNIQUE INDEX "WorkOrderDevice_one_open_controlled_custody"
    ON "WorkOrderDevice"("deviceId")
    WHERE "workflowVersion" = 1 AND "status" NOT IN ('DELIVERED', 'CLOSED');

CREATE UNIQUE INDEX "IntakeRecord_one_open_revision" ON "IntakeRecord"("workOrderDeviceId")
    WHERE "finalizedAt" IS NULL;

ALTER TABLE "IntakeRecord" ADD CONSTRAINT "IntakeRecord_valid_revision" CHECK (
    "revision" > 0 AND ("revision" = 1 OR nullif(btrim("correctionReason"), '') IS NOT NULL)
    AND jsonb_typeof("customerSnapshot") = 'object' AND jsonb_typeof("equipmentSnapshot") = 'object'
    AND jsonb_typeof("observations") = 'object' AND jsonb_typeof("accessories") = 'array'
);

ALTER TABLE "IntakeRecord" ADD CONSTRAINT "IntakeRecord_valid_copy" CHECK (
    (
        ("stage" = 'PICKUP' OR "finalizedAt" IS NULL)
        AND num_nonnulls("copyHtml", "copyDigest", "copyTemplateVersion") = 0
    ) OR (
        "stage" = 'WORKSHOP' AND "finalizedAt" IS NOT NULL
        AND num_nonnulls("copyHtml", "copyDigest", "copyTemplateVersion") = 3
        AND "copyDigest" ~ '^[0-9a-f]{64}$'
    )
);

CREATE FUNCTION "protect_intake_record"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."finalizedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Finalized intake records are immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF ROW(OLD."id", OLD."workOrderDeviceId", OLD."recordedById", OLD."stage", OLD."revision",
           OLD."observedAt", OLD."customerSnapshot", OLD."equipmentSnapshot", OLD."correctionReason")
       IS DISTINCT FROM
       ROW(NEW."id", NEW."workOrderDeviceId", NEW."recordedById", NEW."stage", NEW."revision",
           NEW."observedAt", NEW."customerSnapshot", NEW."equipmentSnapshot", NEW."correctionReason") THEN
        RAISE EXCEPTION 'Intake identity and initial snapshots are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "IntakeRecord_immutable_history" BEFORE UPDATE OR DELETE ON "IntakeRecord"
    FOR EACH ROW EXECUTE FUNCTION "protect_intake_record"();

