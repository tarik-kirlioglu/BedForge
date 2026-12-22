import type { BedHeader } from "../types/bed";

/** Matches a line naming the columns, e.g. "#chrom  start  end" */
const COLUMN_NAMES_LINE = /^#\s*(chrom|chr)\b/i;

function removeTrackAttribute(line: string, attribute: string): string {
  return line.replace(new RegExp(`\\s+${attribute}=("[^"]*"|'[^']*'|\\S+)`, "i"), "");
}

/**
 * Return a BED file's original header lines without the parts that edits made untrue.
 * @param columnCount - Number of columns being exported
 * @param assemblyChanged - Whether coordinates are no longer in the file's original assembly
 */
export function getCurrentHeaderLines(
  header: BedHeader,
  columnCount: number,
  assemblyChanged: boolean,
): string[] {
  const columnsChanged = columnCount !== header.columnCount;

  return header.lines
    .filter((line) => {
      if (columnsChanged && COLUMN_NAMES_LINE.test(line)) return false;
      if (assemblyChanged && line.startsWith("browser position")) return false;
      return true;
    })
    .map((line) => {
      if (!line.startsWith("track")) return line;
      let updated = line;
      if (columnsChanged) updated = removeTrackAttribute(updated, "type");
      if (assemblyChanged) updated = removeTrackAttribute(updated, "db");
      return updated;
    });
}
