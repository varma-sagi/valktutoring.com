-- 005_material_rendered_pdf.sql
-- Stores private high-fidelity LibreOffice-rendered PDF copies of uploaded PPT/Word/Excel files.

ALTER TABLE classroom_materials
  ADD COLUMN IF NOT EXISTS rendered_pdf_storage_key TEXT;
