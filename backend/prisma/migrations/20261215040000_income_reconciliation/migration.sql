-- CreateEnum
CREATE TYPE "ProcurementMode" AS ENUM ('STOCK', 'NATIONAL', 'IMPORTED');

-- CreateEnum
CREATE TYPE "AllocationPurpose" AS ENUM ('UNIT_BALANCE', 'PART_ADVANCE');

-- AlterTable
ALTER TABLE "QuoteItem" ADD COLUMN     "importCostsCRC" DECIMAL(12,2),
ADD COLUMN     "procurementMode" "ProcurementMode";

-- AlterTable
ALTER TABLE "QuoteVersionService" ADD COLUMN     "importCostsCRC" DECIMAL(12,2),
ADD COLUMN     "procurementMode" "ProcurementMode";

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "quoteVersionId" TEXT,
ADD COLUMN     "reconciliationId" TEXT;

-- CreateTable
CREATE TABLE "IncomeReconciliation" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "bankMovementKey" TEXT,
    "cashFolio" TEXT,
    "amountCRC" DECIMAL(12,2) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "originEvidenceRef" TEXT NOT NULL,
    "originEvidenceText" TEXT NOT NULL,
    "originEvidenceDigest" TEXT NOT NULL,
    "obligationEvidenceRef" TEXT NOT NULL,
    "obligationEvidenceText" TEXT NOT NULL,
    "obligationEvidenceDigest" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedById" TEXT NOT NULL,

    CONSTRAINT "IncomeReconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAllocation" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "reconciliationId" TEXT NOT NULL,
    "quoteVersionId" TEXT NOT NULL,
    "quoteVersionUnitId" TEXT NOT NULL,
    "purpose" "AllocationPurpose" NOT NULL,
    "partServiceId" TEXT,
    "amountCRC" DECIMAL(12,2) NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedById" TEXT NOT NULL,

    CONSTRAINT "PaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncomeReversal" (
    "reconciliationId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedById" TEXT NOT NULL,

    CONSTRAINT "IncomeReversal_pkey" PRIMARY KEY ("reconciliationId")
);

-- CreateIndex
CREATE UNIQUE INDEX "IncomeReconciliation_transactionId_key" ON "IncomeReconciliation"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "IncomeReconciliation_cashFolio_key" ON "IncomeReconciliation"("cashFolio");

-- CreateIndex
CREATE INDEX "IncomeReconciliation_quoteId_idx" ON "IncomeReconciliation"("quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "IncomeReconciliation_accountId_bankMovementKey_key" ON "IncomeReconciliation"("accountId", "bankMovementKey");

-- CreateIndex
CREATE UNIQUE INDEX "IncomeReconciliation_id_transactionId_quoteId_key" ON "IncomeReconciliation"("id", "transactionId", "quoteId");

-- CreateIndex
CREATE INDEX "PaymentAllocation_paymentId_idx" ON "PaymentAllocation"("paymentId");

-- CreateIndex
CREATE INDEX "PaymentAllocation_quoteVersionUnitId_partServiceId_idx" ON "PaymentAllocation"("quoteVersionUnitId", "partServiceId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAllocation_id_quoteVersionUnitId_key" ON "PaymentAllocation"("id", "quoteVersionUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_id_customerId_key" ON "Quote"("id", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersionUnit_id_quoteVersionId_quoteId_key" ON "QuoteVersionUnit"("id", "quoteVersionId", "quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_reconciliationId_transactionId_quoteId_key" ON "Payment"("reconciliationId", "transactionId", "quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_id_quoteId_reconciliationId_quoteVersionId_key" ON "Payment"("id", "quoteId", "reconciliationId", "quoteVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialTransaction_id_accountId_key" ON "FinancialTransaction"("id", "accountId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_quoteVersionId_quoteId_fkey" FOREIGN KEY ("quoteVersionId", "quoteId") REFERENCES "QuoteVersion"("id", "quoteId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_reconciliationId_transactionId_quoteId_fkey" FOREIGN KEY ("reconciliationId", "transactionId", "quoteId") REFERENCES "IncomeReconciliation"("id", "transactionId", "quoteId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IncomeReconciliation" ADD CONSTRAINT "IncomeReconciliation_transactionId_accountId_fkey" FOREIGN KEY ("transactionId", "accountId") REFERENCES "FinancialTransaction"("id", "accountId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IncomeReconciliation" ADD CONSTRAINT "IncomeReconciliation_quoteId_customerId_fkey" FOREIGN KEY ("quoteId", "customerId") REFERENCES "Quote"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IncomeReconciliation" ADD CONSTRAINT "IncomeReconciliation_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_paymentId_quoteId_reconciliationId_quote_fkey" FOREIGN KEY ("paymentId", "quoteId", "reconciliationId", "quoteVersionId") REFERENCES "Payment"("id", "quoteId", "reconciliationId", "quoteVersionId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_quoteVersionUnitId_quoteVersionId_quoteI_fkey" FOREIGN KEY ("quoteVersionUnitId", "quoteVersionId", "quoteId") REFERENCES "QuoteVersionUnit"("id", "quoteVersionId", "quoteId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_partServiceId_quoteVersionUnitId_fkey" FOREIGN KEY ("partServiceId", "quoteVersionUnitId") REFERENCES "QuoteVersionService"("id", "quoteVersionUnitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_appliedById_fkey" FOREIGN KEY ("appliedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IncomeReversal" ADD CONSTRAINT "IncomeReversal_reconciliationId_fkey" FOREIGN KEY ("reconciliationId") REFERENCES "IncomeReconciliation"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "IncomeReversal" ADD CONSTRAINT "IncomeReversal_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_import_cost" CHECK (
    ("importCostsCRC" IS NULL AND "procurementMode" IS DISTINCT FROM 'IMPORTED') OR
    ("procurementMode" = 'IMPORTED' AND "importCostsCRC" IS NOT NULL AND "importCostsCRC" BETWEEN 0 AND "subtotal")
);
ALTER TABLE "QuoteVersionService" ADD CONSTRAINT "QuoteVersionService_import_cost" CHECK (
    ("importCostsCRC" IS NULL AND "procurementMode" IS DISTINCT FROM 'IMPORTED') OR
    ("procurementMode" = 'IMPORTED' AND "importCostsCRC" IS NOT NULL AND "importCostsCRC" BETWEEN 0 AND "subtotal")
);
ALTER TABLE "IncomeReconciliation" ADD CONSTRAINT "IncomeReconciliation_verified_source" CHECK (
    "amountCRC" > 0 AND "occurredAt" <= "verifiedAt"
    AND ("method" = 'CASH' AND "cashFolio" ~ '^[A-Z0-9][A-Z0-9._/-]{2,127}$' AND "bankMovementKey" IS NULL
         OR "method" IN ('SINPE', 'BANK_TRANSFER') AND "bankMovementKey" ~ '^[A-Z0-9][A-Z0-9._/-]{2,127}$' AND "cashFolio" IS NULL)
    AND num_nonnulls("bankMovementKey", "cashFolio") = 1
    AND "originEvidenceDigest" ~ '^[0-9a-f]{64}$' AND "obligationEvidenceDigest" ~ '^[0-9a-f]{64}$'
    AND length(btrim("originEvidenceText")) >= 5 AND length(btrim("obligationEvidenceText")) >= 5
    AND nullif(btrim("originEvidenceRef"), '') IS NOT NULL AND nullif(btrim("obligationEvidenceRef"), '') IS NOT NULL
    AND btrim("originEvidenceRef") <> btrim("obligationEvidenceRef")
);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_complete_reconciliation" CHECK (
    "reconciliationId" IS NULL OR num_nonnulls("quoteVersionId", "quoteId", "transactionId") = 3
);
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_valid_purpose" CHECK (
    "amountCRC" > 0 AND ("purpose" = 'PART_ADVANCE') = ("partServiceId" IS NOT NULL)
);

CREATE FUNCTION "check_reconciliation_income"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "FinancialTransaction"
        WHERE "id" = NEW."transactionId" AND "accountId" = NEW."accountId" AND "type" = 'INCOME'
          AND "amount" = NEW."amountCRC" AND "isConfirmed" AND NOT "isVoided" AND "transferId" IS NULL) THEN
        RAISE EXCEPTION 'Reconciliation requires the attributable confirmed income' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "IncomeReconciliation_valid_ledger" BEFORE INSERT ON "IncomeReconciliation"
    FOR EACH ROW EXECUTE FUNCTION "check_reconciliation_income"();

CREATE FUNCTION "guard_accredited_payment"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND OLD."reconciliationId" IS NOT NULL THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'Accredited payments are retained' USING ERRCODE = '23514';
        END IF;
        IF ROW(OLD."quoteId", OLD."quoteVersionId", OLD."transactionId", OLD."reconciliationId", OLD."amount", OLD."method", OLD."paidAt")
           IS DISTINCT FROM ROW(NEW."quoteId", NEW."quoteVersionId", NEW."transactionId", NEW."reconciliationId", NEW."amount", NEW."method", NEW."paidAt")
           OR ((OLD."isVoided" AND NOT NEW."isVoided") OR (NEW."isVoided" AND NOT EXISTS (
               SELECT 1 FROM "IncomeReversal" WHERE "reconciliationId" = OLD."reconciliationId"
           ))) THEN
            RAISE EXCEPTION 'Changing accredited payments requires a recorded correction' USING ERRCODE = '23514';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW."reconciliationId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "IncomeReconciliation" WHERE "id" = NEW."reconciliationId" AND "quoteId" = NEW."quoteId"
          AND "transactionId" = NEW."transactionId" AND "amountCRC" = NEW."amount" AND "method" = NEW."method"
    ) THEN RAISE EXCEPTION 'Payment does not match the reconciled income' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "Payment_protect_accreditation" BEFORE INSERT OR UPDATE OR DELETE ON "Payment"
    FOR EACH ROW EXECUTE FUNCTION "guard_accredited_payment"();

CREATE FUNCTION "check_allocation_totals"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    payment_total numeric;
    unit_total numeric;
    part_total numeric;
BEGIN
    SELECT p."amount" INTO payment_total
    FROM "Payment" AS p JOIN "IncomeReconciliation" AS r ON r."id" = p."reconciliationId"
    JOIN "FinancialTransaction" AS tx ON tx."id" = r."transactionId"
    WHERE p."id" = NEW."paymentId" AND NOT p."isVoided" AND NOT tx."isVoided" AND tx."isConfirmed"
      AND NOT EXISTS (SELECT 1 FROM "IncomeReversal" WHERE "reconciliationId" = r."id")
    FOR UPDATE OF p;
    SELECT "totalCRC" INTO unit_total FROM "QuoteVersionUnit" WHERE "id" = NEW."quoteVersionUnitId" FOR UPDATE;
    IF payment_total IS NULL OR unit_total IS NULL OR NEW."amountCRC" + COALESCE((
        SELECT sum("amountCRC") FROM "PaymentAllocation" WHERE "paymentId" = NEW."paymentId"
    ), 0) > payment_total OR NEW."amountCRC" + COALESCE((
        SELECT sum(a."amountCRC") FROM "PaymentAllocation" AS a JOIN "Payment" AS p ON p."id" = a."paymentId"
        WHERE a."quoteVersionUnitId" = NEW."quoteVersionUnitId" AND NOT p."isVoided"
    ), 0) > unit_total THEN
        RAISE EXCEPTION 'Allocation exceeds the verified payment or unit balance' USING ERRCODE = '23514';
    END IF;
    IF NEW."partServiceId" IS NOT NULL THEN
        SELECT "subtotal" INTO part_total FROM "QuoteVersionService" WHERE "id" = NEW."partServiceId"
          AND "quoteVersionUnitId" = NEW."quoteVersionUnitId" AND "itemType" = 'part' AND "procurementMode" IN ('NATIONAL', 'IMPORTED');
        IF part_total IS NULL OR NEW."amountCRC" + COALESCE((
            SELECT sum(a."amountCRC") FROM "PaymentAllocation" AS a JOIN "Payment" AS p ON p."id" = a."paymentId"
            WHERE a."partServiceId" = NEW."partServiceId" AND NOT p."isVoided"
        ), 0) > part_total THEN RAISE EXCEPTION 'Advance exceeds the ordered part obligation' USING ERRCODE = '23514'; END IF;
    ELSIF NEW."amountCRC" + COALESCE((
        SELECT sum(a."amountCRC") FROM "PaymentAllocation" AS a JOIN "Payment" AS p ON p."id" = a."paymentId"
        WHERE a."quoteVersionUnitId" = NEW."quoteVersionUnitId" AND a."purpose" = 'UNIT_BALANCE' AND NOT p."isVoided"
    ), 0) > unit_total - COALESCE((
        SELECT sum("subtotal") FROM "QuoteVersionService" WHERE "quoteVersionUnitId" = NEW."quoteVersionUnitId"
          AND "itemType" = 'part' AND "procurementMode" IN ('NATIONAL', 'IMPORTED')
    ), 0) THEN
        RAISE EXCEPTION 'Unit balance allocations cannot consume ordered part advances' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "PaymentAllocation_bound_amounts" BEFORE INSERT ON "PaymentAllocation"
    FOR EACH ROW EXECUTE FUNCTION "check_allocation_totals"();

CREATE TRIGGER "IncomeReconciliation_preserve" BEFORE UPDATE OR DELETE ON "IncomeReconciliation"
    FOR EACH ROW EXECUTE FUNCTION "protect_written_authorization"();
CREATE TRIGGER "PaymentAllocation_preserve" BEFORE UPDATE OR DELETE ON "PaymentAllocation"
    FOR EACH ROW EXECUTE FUNCTION "protect_written_authorization"();
CREATE TRIGGER "IncomeReversal_preserve" BEFORE UPDATE OR DELETE ON "IncomeReversal"
    FOR EACH ROW EXECUTE FUNCTION "protect_written_authorization"();
