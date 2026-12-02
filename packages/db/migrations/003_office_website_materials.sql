-- 003_office_website_materials.sql
-- Extends classroom_materials to support PowerPoint (PPT/PPTX), Word (DOC/DOCX),
-- Excel (XLS/XLSX/CSV), and Live Websites (URLs) presented directly in-app.

ALTER TABLE classroom_materials
  ADD COLUMN IF NOT EXISTS material_kind TEXT NOT NULL DEFAULT 'PDF'
    CHECK (material_kind IN ('PDF', 'IMAGE', 'PPT', 'WORD', 'EXCEL', 'WEBSITE')),
  ADD COLUMN IF NOT EXISTS external_url TEXT,
  ADD COLUMN IF NOT EXISTS preview_json JSONB;
