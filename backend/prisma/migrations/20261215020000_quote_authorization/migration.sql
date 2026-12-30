-- CreateEnum
CREATE TYPE "WorkAuthorizationKind" AS ENUM ('DIAGNOSIS', 'PURCHASE', 'INTERVENTION');

-- CreateEnum
CREATE TYPE "WrittenAuthorizationChannel" AS ENUM ('WHATSAPP', 'EMAIL', 'SIGNED');

-- AlterTable
ALTER TABLE "Diagnosis" ADD COLUMN     "authorizationId" TEXT;

-- AlterTable
ALTER TABLE "PartRequest" ADD COLUMN     "authorizationId" TEXT;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "workflowVersion" INTEGER;

-- AlterTable
ALTER TABLE "QuoteVersion" ADD COLUMN     "acceptThrough" TIMESTAMP(3),
ADD COLUMN     "documentDigest" TEXT,
ADD COLUMN     "documentHtml" TEXT,
ADD COLUMN     "issuedAt" TIMESTAMP(3),
ADD COLUMN     "issuedById" TEXT,
ADD COLUMN     "sealedAt" TIMESTAMP(3),
ADD COLUMN     "templateVersion" TEXT;

-- AlterTable
ALTER TABLE "QuoteItem" ADD COLUMN     "workOrderDeviceId" TEXT,
ADD COLUMN     "workOrderId" TEXT;

-- CreateTable
CREATE TABLE "QuoteVersionUnit" (
    "id" TEXT NOT NULL,
    "quoteVersionId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "totalCRC" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "QuoteVersionUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteVersionService" (
    "id" TEXT NOT NULL,
    "quoteVersionUnitId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "quantity" DECIMAL(10,2) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "notes" TEXT,
    "inventoryItemRef" TEXT,

    CONSTRAINT "QuoteVersionService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkAuthorization" (
    "id" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "kind" "WorkAuthorizationKind" NOT NULL,
    "quoteVersionUnitId" TEXT,
    "purchaseServiceId" TEXT,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedById" TEXT NOT NULL,
    "channel" "WrittenAuthorizationChannel" NOT NULL,
    "acceptedByRef" TEXT NOT NULL,
    "evidenceReference" TEXT NOT NULL,
    "writtenText" TEXT NOT NULL,
    "evidenceDigest" TEXT NOT NULL,
    "scopeSnapshot" JSONB NOT NULL,

    CONSTRAINT "WorkAuthorization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthorizationRevocation" (
    "authorizationId" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthorizationRevocation_pkey" PRIMARY KEY ("authorizationId")
);

-- CreateIndex
CREATE INDEX "QuoteVersionUnit_workOrderDeviceId_idx" ON "QuoteVersionUnit"("workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersionUnit_quoteVersionId_workOrderDeviceId_key" ON "QuoteVersionUnit"("quoteVersionId", "workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersionUnit_id_workOrderDeviceId_key" ON "QuoteVersionUnit"("id", "workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersionUnit_id_quoteId_key" ON "QuoteVersionUnit"("id", "quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersionService_quoteVersionUnitId_position_key" ON "QuoteVersionService"("quoteVersionUnitId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersionService_id_quoteVersionUnitId_key" ON "QuoteVersionService"("id", "quoteVersionUnitId");

-- CreateIndex
CREATE INDEX "WorkAuthorization_workOrderDeviceId_kind_idx" ON "WorkAuthorization"("workOrderDeviceId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "WorkAuthorization_id_workOrderDeviceId_key" ON "WorkAuthorization"("id", "workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkAuthorization_id_workOrderDeviceId_quoteVersionUnitId_key" ON "WorkAuthorization"("id", "workOrderDeviceId", "quoteVersionUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrder_id_customerId_key" ON "WorkOrder"("id", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_id_workOrderId_customerId_key" ON "Quote"("id", "workOrderId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_id_workOrderId_key" ON "Quote"("id", "workOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersion_id_quoteId_key" ON "QuoteVersion"("id", "quoteId");

-- AddForeignKey
ALTER TABLE "Diagnosis" ADD CONSTRAINT "Diagnosis_authorizationId_workOrderDeviceId_fkey" FOREIGN KEY ("authorizationId", "workOrderDeviceId") REFERENCES "WorkAuthorization"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PartRequest" ADD CONSTRAINT "PartRequest_authorizationId_workOrderDeviceId_fkey" FOREIGN KEY ("authorizationId", "workOrderDeviceId") REFERENCES "WorkAuthorization"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_workOrderDeviceId_workOrderId_fkey" FOREIGN KEY ("workOrderDeviceId", "workOrderId") REFERENCES "WorkOrderDevice"("id", "workOrderId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QuoteVersionUnit" ADD CONSTRAINT "QuoteVersionUnit_quoteVersionId_quoteId_fkey" FOREIGN KEY ("quoteVersionId", "quoteId") REFERENCES "QuoteVersion"("id", "quoteId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QuoteVersionUnit" ADD CONSTRAINT "QuoteVersionUnit_quoteId_workOrderId_customerId_fkey" FOREIGN KEY ("quoteId", "workOrderId", "customerId") REFERENCES "Quote"("id", "workOrderId", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QuoteVersionUnit" ADD CONSTRAINT "QuoteVersionUnit_workOrderId_customerId_fkey" FOREIGN KEY ("workOrderId", "customerId") REFERENCES "WorkOrder"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QuoteVersionUnit" ADD CONSTRAINT "QuoteVersionUnit_workOrderDeviceId_workOrderId_fkey" FOREIGN KEY ("workOrderDeviceId", "workOrderId") REFERENCES "WorkOrderDevice"("id", "workOrderId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QuoteVersionService" ADD CONSTRAINT "QuoteVersionService_quoteVersionUnitId_fkey" FOREIGN KEY ("quoteVersionUnitId") REFERENCES "QuoteVersionUnit"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkAuthorization" ADD CONSTRAINT "WorkAuthorization_workOrderDeviceId_fkey" FOREIGN KEY ("workOrderDeviceId") REFERENCES "WorkOrderDevice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkAuthorization" ADD CONSTRAINT "WorkAuthorization_quoteVersionUnitId_workOrderDeviceId_fkey" FOREIGN KEY ("quoteVersionUnitId", "workOrderDeviceId") REFERENCES "QuoteVersionUnit"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkAuthorization" ADD CONSTRAINT "WorkAuthorization_purchaseServiceId_quoteVersionUnitId_fkey" FOREIGN KEY ("purchaseServiceId", "quoteVersionUnitId") REFERENCES "QuoteVersionService"("id", "quoteVersionUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "WorkAuthorization" ADD CONSTRAINT "WorkAuthorization_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AuthorizationRevocation" ADD CONSTRAINT "AuthorizationRevocation_authorizationId_fkey" FOREIGN KEY ("authorizationId") REFERENCES "WorkAuthorization"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AuthorizationRevocation" ADD CONSTRAINT "AuthorizationRevocation_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_quote_and_order_fkey"
    FOREIGN KEY ("quoteId", "workOrderId") REFERENCES "Quote"("id", "workOrderId") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_unit_components" CHECK (
    ("workOrderDeviceId" IS NULL) = ("workOrderId" IS NULL)
);
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_controlled_scope" CHECK (
    "workflowVersion" IS NULL OR ("workflowVersion" = 1 AND "workOrderId" IS NOT NULL AND "customerId" IS NOT NULL)
);

CREATE UNIQUE INDEX "QuoteVersion_issued_sequence" ON "QuoteVersion"("quoteId", "version") WHERE "issuedAt" IS NOT NULL;
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_issue_fields" CHECK (
    ("issuedAt" IS NULL AND num_nonnulls("sealedAt", "issuedById", "acceptThrough", "documentHtml", "documentDigest", "templateVersion") = 0)
    OR ("issuedAt" IS NOT NULL AND "version" > 0
        AND num_nonnulls("issuedById", "acceptThrough", "documentHtml", "documentDigest", "templateVersion") = 5
        AND "acceptThrough" >= "issuedAt" AND "documentDigest" ~ '^[0-9a-f]{64}$'
        AND ("sealedAt" IS NULL OR "sealedAt" >= "issuedAt"))
);
ALTER TABLE "QuoteVersionUnit" ADD CONSTRAINT "QuoteVersionUnit_nonnegative_total" CHECK ("totalCRC" >= 0);
ALTER TABLE "QuoteVersionService" ADD CONSTRAINT "QuoteVersionService_valid_amount" CHECK (
    "position" >= 0 AND "quantity" > 0 AND "unitPrice" >= 0 AND "subtotal" = round("quantity" * "unitPrice", 2)
    AND "itemType" IN ('service', 'labor', 'part', 'other') AND nullif(btrim("description"), '') IS NOT NULL
);
ALTER TABLE "WorkAuthorization" ADD CONSTRAINT "WorkAuthorization_valid_evidence" CHECK (
    "acceptedAt" <= "recordedAt" AND "evidenceDigest" ~ '^[0-9a-f]{64}$'
    AND nullif(btrim("acceptedByRef"), '') IS NOT NULL AND nullif(btrim("evidenceReference"), '') IS NOT NULL
    AND length(btrim("writtenText")) >= 3 AND jsonb_typeof("scopeSnapshot") = 'object'
    AND CASE "kind"
        WHEN 'DIAGNOSIS' THEN "quoteVersionUnitId" IS NULL AND "purchaseServiceId" IS NULL
        WHEN 'INTERVENTION' THEN "quoteVersionUnitId" IS NOT NULL AND "purchaseServiceId" IS NULL
        WHEN 'PURCHASE' THEN "quoteVersionUnitId" IS NOT NULL AND "purchaseServiceId" IS NOT NULL
    END
);
CREATE UNIQUE INDEX "PartRequest_one_per_authorization" ON "PartRequest"("authorizationId") WHERE "authorizationId" IS NOT NULL;

CREATE FUNCTION "protect_issued_quote"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."sealedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Quote versions must be sealed after adding their units' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF OLD."sealedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Issued quote versions are immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW."sealedAt" IS NOT NULL AND (
        NOT EXISTS (SELECT 1 FROM "QuoteVersionUnit" WHERE "quoteVersionId" = NEW."id")
        OR EXISTS (
            SELECT 1 FROM "QuoteVersionUnit" AS unit WHERE unit."quoteVersionId" = NEW."id" AND
                (SELECT sum(line."subtotal") FROM "QuoteVersionService" AS line WHERE line."quoteVersionUnitId" = unit."id")
                IS DISTINCT FROM unit."totalCRC"
        ) OR (SELECT sum(unit."totalCRC") FROM "QuoteVersionUnit" AS unit WHERE unit."quoteVersionId" = NEW."id")
            IS DISTINCT FROM (NEW."snapshot" ->> 'total')::numeric
    ) THEN
        RAISE EXCEPTION 'Issued quote amounts must match their units and lines' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "QuoteVersion_preserve_issued" BEFORE INSERT OR UPDATE OR DELETE ON "QuoteVersion"
    FOR EACH ROW EXECUTE FUNCTION "protect_issued_quote"();

CREATE FUNCTION "protect_issued_quote_line"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    version_id text;
    version_sealed timestamp;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Quote version scope rows cannot be reassigned or rewritten' USING ERRCODE = '23514';
    END IF;
    IF TG_TABLE_NAME = 'QuoteVersionUnit' THEN
        version_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."quoteVersionId" ELSE NEW."quoteVersionId" END;
    ELSE
        SELECT "quoteVersionId" INTO version_id FROM "QuoteVersionUnit"
            WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."quoteVersionUnitId" ELSE NEW."quoteVersionUnitId" END;
    END IF;
    SELECT "sealedAt" INTO version_sealed FROM "QuoteVersion" WHERE "id" = version_id FOR UPDATE;
    IF version_sealed IS NOT NULL THEN
        RAISE EXCEPTION 'Issued quote scope is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "QuoteVersionUnit_preserve_issued" BEFORE INSERT OR UPDATE OR DELETE ON "QuoteVersionUnit"
    FOR EACH ROW EXECUTE FUNCTION "protect_issued_quote_line"();
CREATE TRIGGER "QuoteVersionService_preserve_issued" BEFORE INSERT OR UPDATE OR DELETE ON "QuoteVersionService"
    FOR EACH ROW EXECUTE FUNCTION "protect_issued_quote_line"();

CREATE FUNCTION "validate_written_authorization"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."kind" <> 'DIAGNOSIS' AND NOT EXISTS (
        SELECT 1 FROM "QuoteVersionUnit" AS unit JOIN "QuoteVersion" AS version ON version."id" = unit."quoteVersionId"
        WHERE unit."id" = NEW."quoteVersionUnitId" AND unit."workOrderDeviceId" = NEW."workOrderDeviceId"
            AND version."sealedAt" IS NOT NULL AND NEW."acceptedAt" BETWEEN version."issuedAt" AND version."acceptThrough"
    ) THEN
        RAISE EXCEPTION 'Acceptance must match an issued unit and its offer period' USING ERRCODE = '23514';
    END IF;
    IF NEW."kind" = 'PURCHASE' AND NOT EXISTS (
        SELECT 1 FROM "QuoteVersionService" WHERE "id" = NEW."purchaseServiceId"
            AND "quoteVersionUnitId" = NEW."quoteVersionUnitId" AND "itemType" = 'part'
    ) THEN
        RAISE EXCEPTION 'Purchase authorization must match a part on the issued unit' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "WorkAuthorization_valid_scope" BEFORE INSERT ON "WorkAuthorization"
    FOR EACH ROW EXECUTE FUNCTION "validate_written_authorization"();

CREATE FUNCTION "protect_written_authorization"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Written authorizations and revocations are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "WorkAuthorization_preserve_evidence" BEFORE UPDATE OR DELETE ON "WorkAuthorization"
    FOR EACH ROW EXECUTE FUNCTION "protect_written_authorization"();
CREATE TRIGGER "AuthorizationRevocation_preserve_event" BEFORE UPDATE OR DELETE ON "AuthorizationRevocation"
    FOR EACH ROW EXECUTE FUNCTION "protect_written_authorization"();

