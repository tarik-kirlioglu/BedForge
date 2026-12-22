# exporters/

Converts in-memory row data back to BED/VCF/GFF3 text format and triggers browser download.

## Module Structure

| File | Purpose |
|------|---------|
| `bed-exporter.ts` | `exportBed(rows, format, columns)` → tab-separated BED string matching detected format |
| `bed-header.ts` | `getCurrentHeaderLines()`: original header lines without what edits made untrue (`db`/`browser position` after LiftOver, `type`/column names after a layout change) |
| `current-file.ts` | `exportCurrentBed(rows)`: BED export for the file open in the editor |
| `vcf-exporter.ts` | `exportVcf(rows, meta, headerColumns, sampleNames)` → complete VCF with preserved `##` headers |
| `gff3-exporter.ts` | `exportGff3(rows, directives)` → complete GFF3 with preserved `##` directives |
| `download.ts` | `downloadFile(content, fileName)` → triggers browser download via Blob + programmatic `<a>` click |
| `batch-export.ts` | `exportFileContent(parsed, rows, columns)` → routes to correct exporter by format. `getBatchExportFileName(originalName, suffix)` → output filename. `downloadBatchZip(results, zipName)` → creates ZIP via JSZip and triggers download |

## Rules

- BED export: tab-separated output with the same columns as the opened file, including extra ones (`field7`, ...). Added columns such as `gc_content` follow the standard fields under a `#` header; BED3/4 are then padded to BED6 so the value is not read as name or score.
- VCF export: `##` meta lines verbatim → `#CHROM` header → data rows. `INFO_*` columns (from Parse INFO feature) are automatically excluded from export.
- GFF3 export: `##` directives verbatim → 9 standard columns tab-separated. `ATTR_*` columns (from Parse Attributes feature) are automatically excluded from export.
- Missing BED fields: `.` for strings, `0` for numbers.
- Export filenames: `{original}_modified.{ext}` or `{original}_{assembly}.{ext}` after LiftOver.
- Toolbar export dropdown supports: "Export all" and "Export selected" (if selection exists).

## Round-Trip Guarantee

`parse(export(parse(text)))` should produce identical data to `parse(text)`.
