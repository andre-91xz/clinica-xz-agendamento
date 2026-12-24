CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE "AppointmentStatus" AS ENUM (
  'AGENDADO',
  'AGUARDANDO_CONFIRMACAO',
  'CONFIRMADO',
  'CONCLUIDO',
  'CANCELADO'
);

CREATE TYPE "ChatDirection" AS ENUM ('CLINIC', 'CLIENT');

CREATE TYPE "ChatMessageKind" AS ENUM (
  'CONFIRMATION_REQUEST',
  'CLIENT_REPLY',
  'CONFIRMATION_RESULT'
);

CREATE TABLE "demo_sessions" (
  "id" UUID NOT NULL,
  "refresh_token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "seeded_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "demo_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "demo_sessions_refresh_token_hash_key" ON "demo_sessions"("refresh_token_hash");
CREATE INDEX "demo_sessions_expires_at_idx" ON "demo_sessions"("expires_at");

CREATE TABLE "rate_limit_counters" (
  "key_hash" TEXT NOT NULL,
  "window_start" TIMESTAMPTZ(6) NOT NULL,
  "count" INTEGER NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY ("key_hash", "window_start")
);

CREATE INDEX "rate_limit_counters_expires_at_idx" ON "rate_limit_counters"("expires_at");

CREATE TABLE "services" (
  "id" UUID NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "duration_minutes" INTEGER NOT NULL,
  "price_cents" INTEGER NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "services_slug_key" ON "services"("slug");

CREATE TABLE "clients" (
  "id" UUID NOT NULL,
  "demo_session_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "phone_masked" TEXT NOT NULL,
  "is_visitor" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "clients_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "clients_demo_session_id_id_key" UNIQUE ("demo_session_id", "id"),
  CONSTRAINT "clients_demo_session_id_fkey"
    FOREIGN KEY ("demo_session_id") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "clients_one_visitor_per_session_idx"
  ON "clients"("demo_session_id")
  WHERE "is_visitor" = true;

CREATE TABLE "appointments" (
  "id" UUID NOT NULL,
  "demo_session_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "service_id" UUID NOT NULL,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "status" "AppointmentStatus" NOT NULL DEFAULT 'AGENDADO',
  "version" INTEGER NOT NULL DEFAULT 1,
  "async_error_version" INTEGER,
  "async_error_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "appointments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "appointments_demo_session_id_id_key" UNIQUE ("demo_session_id", "id"),
  CONSTRAINT "appointments_time_order_chk" CHECK ("ends_at" > "starts_at"),
  CONSTRAINT "appointments_demo_session_id_fkey"
    FOREIGN KEY ("demo_session_id") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "appointments_session_client_fkey"
    FOREIGN KEY ("demo_session_id", "client_id") REFERENCES "clients"("demo_session_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "appointments_service_id_fkey"
    FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "appointments_demo_session_id_starts_at_idx" ON "appointments"("demo_session_id", "starts_at");
CREATE INDEX "appointments_demo_session_id_client_id_idx" ON "appointments"("demo_session_id", "client_id");

ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_no_overlap_per_session"
  EXCLUDE USING gist (
    "demo_session_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  )
  WHERE ("status" <> 'CANCELADO');

CREATE TABLE "chat_messages" (
  "id" UUID NOT NULL,
  "demo_session_id" UUID NOT NULL,
  "appointment_id" UUID NOT NULL,
  "appointment_version" INTEGER NOT NULL,
  "direction" "ChatDirection" NOT NULL,
  "kind" "ChatMessageKind" NOT NULL,
  "body" TEXT NOT NULL,
  "idempotency_key" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chat_messages_demo_session_id_fkey"
    FOREIGN KEY ("demo_session_id") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "chat_messages_session_appointment_fkey"
    FOREIGN KEY ("demo_session_id", "appointment_id") REFERENCES "appointments"("demo_session_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "chat_messages_demo_session_id_appointment_id_created_at_idx"
  ON "chat_messages"("demo_session_id", "appointment_id", "created_at");

CREATE UNIQUE INDEX "chat_messages_idempotency_key_uniq"
  ON "chat_messages"("demo_session_id", "appointment_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE UNIQUE INDEX "chat_messages_one_client_reply_per_version_uniq"
  ON "chat_messages"("demo_session_id", "appointment_id", "appointment_version")
  WHERE "direction" = 'CLIENT';

CREATE TABLE "outbox_events" (
  "id" UUID NOT NULL,
  "demo_session_id" UUID NOT NULL,
  "type" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_at" TIMESTAMPTZ(6),
  "locked_until" TIMESTAMPTZ(6),
  CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "outbox_events_demo_session_id_fkey"
    FOREIGN KEY ("demo_session_id") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "outbox_events_pending_idx"
  ON "outbox_events"("created_at")
  WHERE "published_at" IS NULL;

CREATE TABLE "processed_events" (
  "consumer" TEXT NOT NULL,
  "event_id" UUID NOT NULL,
  "demo_session_id" UUID NOT NULL,
  "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "processed_events_pkey" PRIMARY KEY ("consumer", "event_id"),
  CONSTRAINT "processed_events_demo_session_id_fkey"
    FOREIGN KEY ("demo_session_id") REFERENCES "demo_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
