-- CreateEnum
CREATE TYPE "QualityStage" AS ENUM ('INITIAL', 'FINAL');

-- CreateEnum
CREATE TYPE "QualityOutcome" AS ENUM ('PENDING', 'PASSED', 'FAILED', 'NOT_APPLICABLE');

-- AlterEnum
ALTER TYPE "EvidencePurpose" ADD VALUE 'QUALITY';

CREATE TABLE "WorkOrderRepairScope" (
    "workOrderDeviceId" TEXT NOT NULL,
    "authorizationId" TEXT NOT NULL,
    CONSTRAINT "WorkOrderRepairScope_pkey" PRIMARY KEY ("workOrderDeviceId"),
    CONSTRAINT "WorkOrderRepairScope_workOrderDeviceId_fkey"
        FOREIGN KEY ("workOrderDeviceId") REFERENCES "WorkOrderDevice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "WorkOrderRepairScope_authorizationId_workOrderDeviceId_fkey"
        FOREIGN KEY ("authorizationId", "workOrderDeviceId") REFERENCES "WorkAuthorization"("id", "workOrderDeviceId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- AlterTable
ALTER TABLE "QuoteItem" ADD COLUMN     "qualityServiceCode" TEXT;

-- AlterTable
ALTER TABLE "QuoteVersionService" ADD COLUMN     "qualityServiceCode" TEXT;

-- CreateTable
CREATE TABLE "QualityTemplateVersion" (
    "id" TEXT NOT NULL,
    "serviceCode" TEXT NOT NULL,
    "deviceType" TEXT NOT NULL,
    "stage" "QualityStage" NOT NULL,
    "version" INTEGER NOT NULL,
    "approvalReference" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT NOT NULL,

    CONSTRAINT "QualityTemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityTemplateItem" (
    "id" TEXT NOT NULL,
    "templateVersionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL,
    "criteria" JSONB NOT NULL,

    CONSTRAINT "QualityTemplateItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityRun" (
    "id" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "authorizationId" TEXT NOT NULL,
    "stage" "QualityStage" NOT NULL,
    "revision" INTEGER NOT NULL,
    "scopeDigest" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finalizedAt" TIMESTAMP(3),
    "finalizedById" TEXT,

    CONSTRAINT "QualityRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityRunCheck" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "workOrderDeviceId" TEXT NOT NULL,
    "checkKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "criteriaSnapshot" JSONB NOT NULL,
    "required" BOOLEAN NOT NULL,
    "outcome" "QualityOutcome" NOT NULL DEFAULT 'PENDING',
    "measurement" JSONB,
    "notes" TEXT,
    "notApplicableReason" TEXT,
    "evidenceId" TEXT,

    CONSTRAINT "QualityRunCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityCheckSource" (
    "checkId" TEXT NOT NULL,
    "templateItemId" TEXT NOT NULL,

    CONSTRAINT "QualityCheckSource_pkey" PRIMARY KEY ("checkId","templateItemId")
);

-- CreateIndex
CREATE UNIQUE INDEX "QualityTemplateVersion_serviceCode_deviceType_stage_version_key" ON "QualityTemplateVersion"("serviceCode", "deviceType", "stage", "version");

-- CreateIndex
CREATE UNIQUE INDEX "QualityTemplateItem_templateVersionId_code_key" ON "QualityTemplateItem"("templateVersionId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "QualityRun_workOrderDeviceId_stage_revision_key" ON "QualityRun"("workOrderDeviceId", "stage", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "QualityRun_id_workOrderDeviceId_key" ON "QualityRun"("id", "workOrderDeviceId");

-- CreateIndex
CREATE UNIQUE INDEX "QualityRun_id_workOrderDeviceId_authorizationId_key" ON "QualityRun"("id", "workOrderDeviceId", "authorizationId");

-- CreateIndex
CREATE UNIQUE INDEX "QualityRunCheck_evidenceId_key" ON "QualityRunCheck"("evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "QualityRunCheck_runId_checkKey_key" ON "QualityRunCheck"("runId", "checkKey");

-- CreateIndex
CREATE INDEX "QualityCheckSource_templateItemId_idx" ON "QualityCheckSource"("templateItemId");

-- AddForeignKey
ALTER TABLE "QualityTemplateVersion" ADD CONSTRAINT "QualityTemplateVersion_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityTemplateItem" ADD CONSTRAINT "QualityTemplateItem_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "QualityTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityRun" ADD CONSTRAINT "QualityRun_workOrderDeviceId_fkey" FOREIGN KEY ("workOrderDeviceId") REFERENCES "WorkOrderDevice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityRun" ADD CONSTRAINT "QualityRun_authorizationId_workOrderDeviceId_fkey" FOREIGN KEY ("authorizationId", "workOrderDeviceId") REFERENCES "WorkAuthorization"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityRun" ADD CONSTRAINT "QualityRun_finalizedById_fkey" FOREIGN KEY ("finalizedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityRunCheck" ADD CONSTRAINT "QualityRunCheck_runId_workOrderDeviceId_fkey" FOREIGN KEY ("runId", "workOrderDeviceId") REFERENCES "QualityRun"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityRunCheck" ADD CONSTRAINT "QualityRunCheck_evidenceId_workOrderDeviceId_fkey" FOREIGN KEY ("evidenceId", "workOrderDeviceId") REFERENCES "PrivateEvidence"("id", "workOrderDeviceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityCheckSource" ADD CONSTRAINT "QualityCheckSource_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "QualityRunCheck"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "QualityCheckSource" ADD CONSTRAINT "QualityCheckSource_templateItemId_fkey" FOREIGN KEY ("templateItemId") REFERENCES "QualityTemplateItem"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE UNIQUE INDEX "QualityRun_one_open_per_authorization" ON "QualityRun"("authorizationId", "stage")
    WHERE "finalizedAt" IS NULL;
ALTER TABLE "QualityRun" ADD CONSTRAINT "QualityRun_valid_seal" CHECK (
    "revision" > 0 AND "scopeDigest" ~ '^[0-9a-f]{64}$'
    AND ("finalizedAt" IS NULL) = ("finalizedById" IS NULL)
);
ALTER TABLE "QualityTemplateVersion" ADD CONSTRAINT "QualityTemplateVersion_valid_reference" CHECK (
    "version" > 0 AND nullif(btrim("approvalReference"), '') IS NOT NULL
);
ALTER TABLE "QualityRunCheck" ADD CONSTRAINT "QualityRunCheck_valid_result" CHECK (
    jsonb_typeof("criteriaSnapshot") = 'object'
    AND ("measurement" IS NULL OR jsonb_typeof("measurement") = 'object')
    AND (("outcome" = 'NOT_APPLICABLE' AND nullif(btrim("notApplicableReason"), '') IS NOT NULL
          AND "criteriaSnapshot" @> '{"allowNotApplicable":true}'::jsonb)
         OR ("outcome" <> 'NOT_APPLICABLE' AND "notApplicableReason" IS NULL))
);

CREATE FUNCTION "guard_quality_template"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."publishedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Add tests before publishing' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF OLD."publishedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Published quality template is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW."publishedAt" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "QualityTemplateItem" WHERE "templateVersionId" = OLD."id" AND "required"
    ) THEN
        RAISE EXCEPTION 'Quality template requires mandatory checks' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityTemplateVersion_preserve_published" BEFORE INSERT OR UPDATE OR DELETE ON "QualityTemplateVersion"
    FOR EACH ROW EXECUTE FUNCTION "guard_quality_template"();

CREATE FUNCTION "guard_quality_template_item"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    parent_id text;
    published_at timestamp;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Create a new template version' USING ERRCODE = '23514';
    END IF;
    parent_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."templateVersionId" ELSE NEW."templateVersionId" END;
    SELECT "publishedAt" INTO published_at FROM "QualityTemplateVersion" WHERE "id" = parent_id FOR UPDATE;
    IF published_at IS NOT NULL THEN
        RAISE EXCEPTION 'Published quality tests are immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityTemplateItem_preserve_published" BEFORE INSERT OR UPDATE OR DELETE ON "QualityTemplateItem"
    FOR EACH ROW EXECUTE FUNCTION "guard_quality_template_item"();

CREATE FUNCTION "guard_quality_run"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."finalizedAt" IS NOT NULL OR NOT EXISTS (
            SELECT 1 FROM "WorkAuthorization" WHERE "id" = NEW."authorizationId"
            AND "workOrderDeviceId" = NEW."workOrderDeviceId" AND "kind" = 'INTERVENTION'
        ) THEN RAISE EXCEPTION 'Quality requires an open authorized run' USING ERRCODE = '23514'; END IF;
        RETURN NEW;
    END IF;
    IF OLD."finalizedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Sealed quality run is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF ROW(OLD."id", OLD."workOrderDeviceId", OLD."authorizationId", OLD."stage", OLD."revision", OLD."scopeDigest", OLD."createdAt")
       IS DISTINCT FROM ROW(NEW."id", NEW."workOrderDeviceId", NEW."authorizationId", NEW."stage", NEW."revision", NEW."scopeDigest", NEW."createdAt") THEN
        RAISE EXCEPTION 'Quality run scope is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."finalizedAt" IS NOT NULL AND (NOT EXISTS (
        SELECT 1 FROM "QualityRunCheck" WHERE "runId" = OLD."id" AND "required"
    ) OR EXISTS (
        SELECT 1 FROM "QualityRunCheck" AS check_row
        WHERE "runId" = OLD."id" AND NOT EXISTS (
            SELECT 1 FROM "QualityCheckSource" WHERE "checkId" = check_row."id"
        )
    )) THEN RAISE EXCEPTION 'Seal requires checks with template sources' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityRun_preserve_sealed" BEFORE INSERT OR UPDATE OR DELETE ON "QualityRun"
    FOR EACH ROW EXECUTE FUNCTION "guard_quality_run"();

CREATE FUNCTION "guard_quality_checks"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    parent_id text;
    closed_at timestamp;
BEGIN
    IF TG_TABLE_NAME = 'QualityRunCheck' THEN
        parent_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."runId" ELSE NEW."runId" END;
        IF TG_OP = 'UPDATE' AND ROW(OLD."id", OLD."runId", OLD."workOrderDeviceId", OLD."checkKey",
            OLD."criteriaSnapshot", OLD."label", OLD."required") IS DISTINCT FROM ROW(NEW."id", NEW."runId",
            NEW."workOrderDeviceId", NEW."checkKey", NEW."criteriaSnapshot", NEW."label", NEW."required") THEN
            RAISE EXCEPTION 'Quality criteria cannot change during a run' USING ERRCODE = '23514';
        END IF;
        IF TG_OP <> 'DELETE' AND NEW."evidenceId" IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM "PrivateEvidence" WHERE "id" = NEW."evidenceId" AND "purpose" = 'QUALITY'
              AND "workOrderDeviceId" = NEW."workOrderDeviceId" AND "state" = 'AVAILABLE'
        ) THEN RAISE EXCEPTION 'Evidence must be available for this unit and purpose' USING ERRCODE = '23514'; END IF;
    ELSE
        IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Quality sources cannot be reassigned' USING ERRCODE = '23514'; END IF;
        SELECT "runId" INTO parent_id FROM "QualityRunCheck"
          WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."checkId" ELSE NEW."checkId" END;
    END IF;
    SELECT "finalizedAt" INTO closed_at FROM "QualityRun" WHERE "id" = parent_id FOR UPDATE;
    IF closed_at IS NOT NULL THEN RAISE EXCEPTION 'Sealed quality checks are immutable' USING ERRCODE = '23514'; END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityRunCheck_preserve_sealed" BEFORE INSERT OR UPDATE OR DELETE ON "QualityRunCheck"
    FOR EACH ROW EXECUTE FUNCTION "guard_quality_checks"();
CREATE TRIGGER "QualityCheckSource_preserve_sealed" BEFORE INSERT OR UPDATE OR DELETE ON "QualityCheckSource"
    FOR EACH ROW EXECUTE FUNCTION "guard_quality_checks"();

CREATE FUNCTION "guard_sealed_quality_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "QualityRunCheck" AS c JOIN "QualityRun" AS r ON r."id" = c."runId"
               WHERE c."evidenceId" = OLD."id" AND r."finalizedAt" IS NOT NULL) THEN
        RAISE EXCEPTION 'Evidence of a sealed quality run is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "PrivateEvidence_preserve_sealed_quality" BEFORE UPDATE ON "PrivateEvidence"
    FOR EACH ROW EXECUTE FUNCTION "guard_sealed_quality_evidence"();
CREATE TRIGGER "WorkOrderRepairScope_immutable" BEFORE UPDATE OR DELETE ON "WorkOrderRepairScope"
    FOR EACH ROW EXECUTE FUNCTION "protect_written_authorization"();
