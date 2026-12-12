--
-- PostgreSQL database dump
--

\restrict mJ4g2StLtlkTYF2WYQXPG8Utgo88oGVHTtmXPQJ5vFY9SiKiq9Ye2cb9D94GZfj

-- Dumped from database version 17.2
-- Dumped by pg_dump version 17.9

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: Batch; Type: TABLE; Schema: public; Owner: prisma_migration
--

CREATE TABLE public."Batch" (
    id text NOT NULL,
    code text NOT NULL,
    strain text NOT NULL,
    "substrateComposition" text,
    "substrateDryWeightKg" double precision DEFAULT 12.0 NOT NULL,
    "substrateMoisturePct" double precision DEFAULT 62.0 NOT NULL,
    "inoculationDate" timestamp with time zone DEFAULT now() NOT NULL,
    "currentStage" text DEFAULT 'Pinning'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public."Batch" OWNER TO prisma_migration;

--
-- Name: YieldRecord; Type: TABLE; Schema: public; Owner: prisma_migration
--

CREATE TABLE public."YieldRecord" (
    id text NOT NULL,
    "batchId" text NOT NULL,
    "flushNumber" integer NOT NULL,
    "harvestDate" timestamp with time zone DEFAULT now() NOT NULL,
    "freshWeightKg" double precision NOT NULL
);


ALTER TABLE public."YieldRecord" OWNER TO prisma_migration;

--
-- Data for Name: Batch; Type: TABLE DATA; Schema: public; Owner: prisma_migration
--

COPY public."Batch" (id, code, strain, "substrateComposition", "substrateDryWeightKg", "substrateMoisturePct", "inoculationDate", "currentStage", status, "createdAt") FROM stdin;
b1b8725e-60bc-4c07-a20a-8ec07dd4fd9c	B2026-01	Mambo 001	70% wheat straw, 30% sawdust	12	62	2026-11-02 12:58:07.006849+00	Pinning	active	2026-11-02 12:58:07.006849+00
\.


--
-- Data for Name: YieldRecord; Type: TABLE DATA; Schema: public; Owner: prisma_migration
--

COPY public."YieldRecord" (id, "batchId", "flushNumber", "harvestDate", "freshWeightKg") FROM stdin;
\.


--
-- Name: Batch Batch_code_key; Type: CONSTRAINT; Schema: public; Owner: prisma_migration
--

ALTER TABLE ONLY public."Batch"
    ADD CONSTRAINT "Batch_code_key" UNIQUE (code);


--
-- Name: Batch Batch_pkey; Type: CONSTRAINT; Schema: public; Owner: prisma_migration
--

ALTER TABLE ONLY public."Batch"
    ADD CONSTRAINT "Batch_pkey" PRIMARY KEY (id);


--
-- Name: YieldRecord YieldRecord_pkey; Type: CONSTRAINT; Schema: public; Owner: prisma_migration
--

ALTER TABLE ONLY public."YieldRecord"
    ADD CONSTRAINT "YieldRecord_pkey" PRIMARY KEY (id);


--
-- Name: YieldRecord_batch_idx; Type: INDEX; Schema: public; Owner: prisma_migration
--

CREATE INDEX "YieldRecord_batch_idx" ON public."YieldRecord" USING btree ("batchId");


--
-- Name: YieldRecord YieldRecord_batchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: prisma_migration
--

ALTER TABLE ONLY public."YieldRecord"
    ADD CONSTRAINT "YieldRecord_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES public."Batch"(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict mJ4g2StLtlkTYF2WYQXPG8Utgo88oGVHTtmXPQJ5vFY9SiKiq9Ye2cb9D94GZfj

