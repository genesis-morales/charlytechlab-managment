-- CreateEnum
CREATE TYPE "HandoverKind" AS ENUM ('REPAIRED', 'RETURNED');

-- CreateEnum
CREATE TYPE "ServiceWarrantyPolicy" AS ENUM ('HARDWARE_MAINTENANCE', 'SOFTWARE_AFFINE');

-- AlterEnum
ALTER TYPE "EvidencePurpose" ADD VALUE 'HANDOVER';

-- AlterTable
ALTER TABLE "QuoteItem" ADD COLUMN     "warrantyPolicy" "ServiceWarrantyPolicy";

-- AlterTable
ALTER TABLE "QuoteVersionService" ADD COLUMN     "warrantyPolicy" "ServiceWarrantyPolicy";

-- AlterTable
ALTER TABLE "Warranty" ADD COLUMN     "handoverId" TEXT;

-- CreateTable
CREATE TABLE "UnitHandover" (
    "id" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "kind" "HandoverKind" NOT NULL,
    "quoteVersionUnitId" TEXT,
    "authorizationId" TEXT,
    "qualityRunId" TEXT,
    "evidenceId" TEXT,
    "evidenceChannel" "WrittenAuthorizationChannel" NOT NULL,
    "evidenceReference" TEXT NOT NULL,
    "evidenceText" TEXT NOT NULL,
    "evidenceDigest" TEXT NOT NULL,
    "handedOverAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sealedAt" TIMESTAMP(3),
    "recordedById" TEXT NOT NULL,
    "recipientRef" TEXT NOT NULL,
    "custodySnapshot" JSONB NOT NULL,
    "returnReason" TEXT,
    "coverageReviewRequired" BOOLEAN NOT NULL DEFAULT false,
    "obligationTotalAtCloseCRC" DECIMAL(12,2),
    "verifiedPaidAtCloseCRC" DECIMAL(12,2),
    "documentHtml" TEXT,
    "documentDigest" TEXT,

    CONSTRAINT "UnitHandover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HandoverAllocation" (
    "handoverId" TEXT NOT NULL,
    "allocationId" TEXT NOT NULL,
    "quoteVersionUnitId" TEXT NOT NULL,

    CONSTRAINT "HandoverAllocation_pkey" PRIMARY KEY ("handoverId","allocationId")
);

-- CreateTable
CREATE TABLE "HandoverPerformedService" (
    "handoverId" TEXT NOT NULL,
    "quoteVersionUnitId" TEXT NOT NULL,
    "quoteVersionServiceId" TEXT NOT NULL,
    "performedAt" TIMESTAMP(3) NOT NULL,
    "workSummary" TEXT NOT NULL,

    CONSTRAINT "HandoverPerformedService_pkey" PRIMARY KEY ("handoverId","quoteVersionUnitId","quoteVersionServiceId")
);

-- CreateTable
CREATE TABLE "WarrantyCoverage" (
    "id" TEXT NOT NULL,
    "warrantyId" TEXT NOT NULL,
    "handoverId" TEXT NOT NULL,
    "quoteVersionUnitId" TEXT NOT NULL,
    "quoteVersionServiceId" TEXT NOT NULL,
    "policy" "ServiceWarrantyPolicy" NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "policySnapshot" JSONB NOT NULL,

    CONSTRAINT "WarrantyCoverage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UnitHandover_workOrderDeviceId_key" ON "UnitHandover"("workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "UnitHandover_evidenceId_key" ON "UnitHandover"("evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "UnitHandover_id_workOrderDeviceId_key" ON "UnitHandover"("id", "workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "UnitHandover_id_quoteVersionUnitId_key" ON "UnitHandover"("id", "quoteVersionUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "HandoverAllocation_allocationId_key" ON "HandoverAllocation"("allocationId");

-- CreateIndex
CREATE UNIQUE INDEX "WarrantyCoverage_warrantyId_quoteVersionServiceId_key" ON "WarrantyCoverage"("warrantyId", "quoteVersionServiceId");

-- CreateIndex
CREATE UNIQUE INDEX "Warranty_handoverId_workOrderDeviceId_key" ON "Warranty"("handoverId", "workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "Warranty_id_handoverId_key" ON "Warranty"("id", "handoverId");

-- AddForeignKey
ALTER TABLE "Warranty" ADD CONSTRAINT "Warranty_handoverId_workOrderDeviceId_fkey" FOREIGN KEY ("handoverId", "workOrderDeviceId") REFERENCES "UnitHandover"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UnitHandover" ADD CONSTRAINT "UnitHandover_workOrderDeviceId_fkey" FOREIGN KEY ("workOrderDeviceId") REFERENCES "WorkOrderDevice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UnitHandover" ADD CONSTRAINT "UnitHandover_quoteVersionUnitId_workOrderDeviceId_fkey" FOREIGN KEY ("quoteVersionUnitId", "workOrderDeviceId") REFERENCES "QuoteVersionUnit"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UnitHandover" ADD CONSTRAINT "UnitHandover_authorizationId_workOrderDeviceId_quoteVersio_fkey" FOREIGN KEY ("authorizationId", "workOrderDeviceId", "quoteVersionUnitId") REFERENCES "WorkAuthorization"("id", "workOrderDeviceId", "quoteVersionUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UnitHandover" ADD CONSTRAINT "UnitHandover_qualityRunId_workOrderDeviceId_authorizationI_fkey" FOREIGN KEY ("qualityRunId", "workOrderDeviceId", "authorizationId") REFERENCES "QualityRun"("id", "workOrderDeviceId", "authorizationId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UnitHandover" ADD CONSTRAINT "UnitHandover_evidenceId_workOrderDeviceId_fkey" FOREIGN KEY ("evidenceId", "workOrderDeviceId") REFERENCES "PrivateEvidence"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "UnitHandover" ADD CONSTRAINT "UnitHandover_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HandoverAllocation" ADD CONSTRAINT "HandoverAllocation_handoverId_quoteVersionUnitId_fkey" FOREIGN KEY ("handoverId", "quoteVersionUnitId") REFERENCES "UnitHandover"("id", "quoteVersionUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HandoverAllocation" ADD CONSTRAINT "HandoverAllocation_allocationId_quoteVersionUnitId_fkey" FOREIGN KEY ("allocationId", "quoteVersionUnitId") REFERENCES "PaymentAllocation"("id", "quoteVersionUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HandoverPerformedService" ADD CONSTRAINT "HandoverPerformedService_handoverId_quoteVersionUnitId_fkey" FOREIGN KEY ("handoverId", "quoteVersionUnitId") REFERENCES "UnitHandover"("id", "quoteVersionUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HandoverPerformedService" ADD CONSTRAINT "HandoverPerformedService_quoteVersionServiceId_quoteVersio_fkey" FOREIGN KEY ("quoteVersionServiceId", "quoteVersionUnitId") REFERENCES "QuoteVersionService"("id", "quoteVersionUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WarrantyCoverage" ADD CONSTRAINT "WarrantyCoverage_warrantyId_handoverId_fkey" FOREIGN KEY ("warrantyId", "handoverId") REFERENCES "Warranty"("id", "handoverId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WarrantyCoverage" ADD CONSTRAINT "WarrantyCoverage_handoverId_quoteVersionUnitId_quoteVersio_fkey" FOREIGN KEY ("handoverId", "quoteVersionUnitId", "quoteVersionServiceId") REFERENCES "HandoverPerformedService"("handoverId", "quoteVersionUnitId", "quoteVersionServiceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_valid_warranty_policy"
    CHECK ("warrantyPolicy" IS NULL OR "itemType" IN ('service', 'labor'));
ALTER TABLE "QuoteVersionService" ADD CONSTRAINT "QuoteVersionService_valid_warranty_policy"
    CHECK ("warrantyPolicy" IS NULL OR "itemType" IN ('service', 'labor'));
ALTER TABLE "UnitHandover" ADD CONSTRAINT "UnitHandover_valid_scope" CHECK (
    "handedOverAt" <= "recordedAt" AND ("sealedAt" IS NULL OR "sealedAt" >= "handedOverAt")
    AND ("kind" = 'RETURNED') = ("returnReason" IS NOT NULL)
    AND (("quoteVersionUnitId" IS NULL AND "authorizationId" IS NULL)
         OR ("quoteVersionUnitId" IS NOT NULL AND "authorizationId" IS NOT NULL))
    AND ("qualityRunId" IS NULL OR "authorizationId" IS NOT NULL)
    AND ("kind" <> 'REPAIRED' OR (
        num_nonnulls("quoteVersionUnitId", "authorizationId", "qualityRunId", "obligationTotalAtCloseCRC", "verifiedPaidAtCloseCRC") = 5
        AND "obligationTotalAtCloseCRC" = "verifiedPaidAtCloseCRC" AND NOT "coverageReviewRequired"
    ))
    AND (("obligationTotalAtCloseCRC" IS NULL AND "verifiedPaidAtCloseCRC" IS NULL)
         OR ("obligationTotalAtCloseCRC" IS NOT NULL AND "verifiedPaidAtCloseCRC" BETWEEN 0 AND "obligationTotalAtCloseCRC"))
    AND (("documentHtml" IS NULL AND "documentDigest" IS NULL)
         OR ("documentHtml" IS NOT NULL AND "documentDigest" IS NOT NULL AND "documentDigest" ~ '^[0-9a-f]{64}$'))
    AND "evidenceDigest" ~ '^[0-9a-f]{64}$' AND length(btrim("evidenceText")) >= 3
    AND nullif(btrim("recipientRef"), '') IS NOT NULL AND nullif(btrim("evidenceReference"), '') IS NOT NULL
    AND jsonb_typeof("custodySnapshot") = 'object'
);
ALTER TABLE "Warranty" ADD CONSTRAINT "Warranty_handover_is_repair_source"
    CHECK ("handoverId" IS NULL OR ("productId" IS NULL AND "workOrderDeviceId" IS NOT NULL));
ALTER TABLE "WarrantyCoverage" ADD CONSTRAINT "WarrantyCoverage_valid_dates"
    CHECK ("expiresAt" > "startsAt" AND jsonb_typeof("policySnapshot") = 'object');

CREATE FUNCTION "protect_unit_handover"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    verified_total numeric;
    coverage_count integer;
    performed_count integer;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."sealedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Record the scope before sealing custody' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF OLD."sealedAt" IS NOT NULL OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Recorded custody is retained and sealed custody is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."sealedAt" IS NULL THEN RETURN NEW; END IF;
    SELECT count(*) INTO coverage_count FROM "WarrantyCoverage" WHERE "handoverId" = OLD."id";
    SELECT count(*) INTO performed_count FROM "HandoverPerformedService" WHERE "handoverId" = OLD."id";
    IF NEW."evidenceId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "PrivateEvidence" WHERE "id" = NEW."evidenceId" AND "purpose" = 'HANDOVER'
            AND "workOrderDeviceId" = NEW."workOrderDeviceId" AND "state" = 'AVAILABLE'
    ) THEN RAISE EXCEPTION 'Custody photo must belong to this unit' USING ERRCODE = '23514'; END IF;
    IF (coverage_count = 0) <> (NEW."documentHtml" IS NOT NULL)
       OR (coverage_count > 0 AND (coverage_count <> performed_count OR NEW."qualityRunId" IS NULL OR NEW."coverageReviewRequired"))
       OR (NEW."kind" = 'REPAIRED' AND performed_count = 0)
       OR (performed_count > 0 AND coverage_count = 0 AND NOT NEW."coverageReviewRequired") THEN
        RAISE EXCEPTION 'Each sealed custody must have one document type and explicit coverage state' USING ERRCODE = '23514';
    END IF;
    IF NEW."kind" = 'REPAIRED' THEN
        IF NOT EXISTS (
            SELECT 1 FROM "WorkOrderRepairScope" AS scope JOIN "QualityRun" AS qa
               ON qa."id" = NEW."qualityRunId" AND qa."authorizationId" = scope."authorizationId"
            JOIN "WorkAuthorization" AS auth ON auth."id" = scope."authorizationId"
            WHERE scope."workOrderDeviceId" = NEW."workOrderDeviceId" AND scope."authorizationId" = NEW."authorizationId"
              AND qa."stage" = 'FINAL' AND qa."finalizedAt" <= NEW."handedOverAt"
              AND NOT EXISTS (SELECT 1 FROM "AuthorizationRevocation" WHERE "authorizationId" = auth."id")
              AND EXISTS (SELECT 1 FROM "QualityRunCheck" WHERE "runId" = qa."id" AND "required")
              AND NOT EXISTS (SELECT 1 FROM "QualityRunCheck" WHERE "runId" = qa."id" AND "required" AND "outcome" IN ('PENDING','FAILED'))
        ) THEN RAISE EXCEPTION 'Delivery requires executed authorized quality' USING ERRCODE = '23514'; END IF;
        SELECT coalesce(sum(allocation."amountCRC"), 0) INTO verified_total
            FROM "HandoverAllocation" AS link
            JOIN "PaymentAllocation" AS allocation ON allocation."id" = link."allocationId"
            JOIN "Payment" AS payment ON payment."id" = allocation."paymentId"
            JOIN "FinancialTransaction" AS tx ON tx."id" = payment."transactionId"
            WHERE link."handoverId" = OLD."id" AND NOT payment."isVoided" AND tx."isConfirmed" AND NOT tx."isVoided"
              AND allocation."appliedAt" <= NEW."handedOverAt";
        IF verified_total IS DISTINCT FROM NEW."obligationTotalAtCloseCRC" THEN
            RAISE EXCEPTION 'Delivery requires the verified balance of this unit' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "UnitHandover_preserve_seal" BEFORE INSERT OR UPDATE OR DELETE ON "UnitHandover"
    FOR EACH ROW EXECUTE FUNCTION "protect_unit_handover"();

CREATE FUNCTION "protect_handover_children"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    close_id text;
    closure "UnitHandover"%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Custody evidence is immutable' USING ERRCODE = '23514'; END IF;
    close_id := NEW."handoverId";
    SELECT * INTO closure FROM "UnitHandover" WHERE "id" = close_id FOR UPDATE;
    IF closure."sealedAt" IS NOT NULL THEN RAISE EXCEPTION 'Custody already sealed' USING ERRCODE = '23514'; END IF;
    IF TG_TABLE_NAME = 'WarrantyCoverage' THEN
        IF NEW."startsAt" IS DISTINCT FROM closure."handedOverAt" OR NOT EXISTS (
            SELECT 1 FROM "QuoteVersionService" WHERE "id" = NEW."quoteVersionServiceId" AND "warrantyPolicy" = NEW."policy"
        ) THEN RAISE EXCEPTION 'Coverage must follow the performed service at delivery' USING ERRCODE = '23514'; END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "HandoverAllocation_preserve" BEFORE INSERT OR UPDATE OR DELETE ON "HandoverAllocation"
    FOR EACH ROW EXECUTE FUNCTION "protect_handover_children"();
CREATE TRIGGER "HandoverPerformedService_preserve" BEFORE INSERT OR UPDATE OR DELETE ON "HandoverPerformedService"
    FOR EACH ROW EXECUTE FUNCTION "protect_handover_children"();
CREATE TRIGGER "WarrantyCoverage_preserve" BEFORE INSERT OR UPDATE OR DELETE ON "WarrantyCoverage"
    FOR EACH ROW EXECUTE FUNCTION "protect_handover_children"();

CREATE FUNCTION "protect_handover_photo"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "UnitHandover" WHERE "evidenceId" = OLD."id" AND "sealedAt" IS NOT NULL) THEN
        RAISE EXCEPTION 'Custody evidence is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "PrivateEvidence_preserve_handover" BEFORE UPDATE ON "PrivateEvidence"
    FOR EACH ROW EXECUTE FUNCTION "protect_handover_photo"();

CREATE FUNCTION "protect_controlled_custody_status"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."workflowVersion" = 1 AND NEW."status" IS DISTINCT FROM OLD."status" AND
        NEW."status" IN ('CLOSED', 'DELIVERED') AND NOT EXISTS (
            SELECT 1 FROM "UnitHandover" WHERE "workOrderDeviceId" = NEW."id" AND "sealedAt" IS NOT NULL
              AND (("kind" = 'REPAIRED' AND NEW."status" = 'DELIVERED') OR ("kind" = 'RETURNED' AND NEW."status" = 'CLOSED'))
        ) THEN RAISE EXCEPTION 'Controlled custody requires a sealed closing' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "WorkOrderDevice_require_handover" BEFORE UPDATE ON "WorkOrderDevice"
    FOR EACH ROW EXECUTE FUNCTION "protect_controlled_custody_status"();
