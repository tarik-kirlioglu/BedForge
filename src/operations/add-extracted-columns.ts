import { useFileStore } from "../stores/useFileStore";

/**
 * Add one prefixed column per extracted key (e.g. INFO_DP, ATTR_Name) as a single undo step.
 * @param valuesByKey - For each key, the cell value by row `_index`
 */
export function addExtractedColumns(
  prefix: string,
  valuesByKey: Map<string, Map<number, string>>,
): void {
  const store = useFileStore.getState();
  const entries = [...valuesByKey].map(([key, values]) => ({ column: `${prefix}${key}`, values }));

  store.applyChange({
    columns: [...new Set([...store.columns, ...entries.map((e) => e.column)])],
    rows: store.rows.map((row) => {
      const updated = { ...row };
      for (const { column, values } of entries) {
        const value = values.get(row._index);
        if (value !== undefined) updated[column] = value;
      }
      return updated;
    }),
  });
}
