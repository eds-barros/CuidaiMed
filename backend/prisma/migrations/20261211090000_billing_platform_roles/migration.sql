-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('SUPORTE', 'ADMIN');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('MENSAL', 'ANUAL');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('ABERTA', 'PAGA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "BillingMethod" AS ENUM ('PIX', 'BOLETO', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'MANUAL');

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "billing_cycle" "BillingCycle" NOT NULL DEFAULT 'MENSAL',
ADD COLUMN     "billing_email" TEXT,
ADD COLUMN     "gateway_customer_id" TEXT;

-- AlterTable
ALTER TABLE "plans" ADD COLUMN     "annual_price" DECIMAL(12,2);

-- AlterTable: is_platform_admin vira o nível ADMIN da equipe da plataforma
ALTER TABLE "users" ADD COLUMN     "must_change_password" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "platform_role" "PlatformRole";
UPDATE "users" SET "platform_role" = 'ADMIN' WHERE "is_platform_admin" = true;
ALTER TABLE "users" DROP COLUMN "is_platform_admin";

-- CreateTable
CREATE TABLE "invoices" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "plan_id" TEXT,
    "plan_name" TEXT NOT NULL,
    "cycle" "BillingCycle" NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "due_date" DATE NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ABERTA',
    "provider" TEXT,
    "provider_charge_id" TEXT,
    "payment_method" "BillingMethod",
    "checkout_url" TEXT,
    "pix_code" TEXT,
    "boleto_line" TEXT,
    "charge_expires_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "paid_amount" DECIMAL(12,2),
    "canceled_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "invoice_id" TEXT,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_provider_charge_id_key" ON "invoices"("provider_charge_id");

-- CreateIndex
CREATE INDEX "invoices_status_due_date_idx" ON "invoices"("status", "due_date");

-- Uma fatura válida por período; faturas canceladas não bloqueiam a reemissão.
CREATE UNIQUE INDEX "invoices_account_period_active_key" ON "invoices"("account_id", "period_start") WHERE "status" <> 'CANCELADA';
CREATE INDEX "invoices_account_id_idx" ON "invoices"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_events_provider_event_id_key" ON "billing_events"("provider", "event_id");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Eventos do gateway são registro de auditoria: imutáveis.
CREATE TRIGGER billing_events_immutable BEFORE UPDATE OR DELETE ON "billing_events"
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
