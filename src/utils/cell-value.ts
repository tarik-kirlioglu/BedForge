const INTEGER_COLUMNS = new Set([
  "chromStart", "chromEnd", "POS", "thickStart", "thickEnd", "blockCount",
]);

/**
 * Turn text typed into a cell into the value to store.
 * Returns null when the text is not valid for that column.
 */
export function parseCellValue(column: string, text: string): string | number | null {
  if (INTEGER_COLUMNS.has(column)) {
    const value = parseInt(text, 10);
    return isNaN(value) ? null : value;
  }
  if (column === "score") {
    if (text === ".") return text; // Missing score
    const value = Number(text);
    return text.trim() === "" || isNaN(value) ? null : value;
  }
  return text;
}
