/** Stable rows: an id keeps its row until it is deleted; the row of a deleted id is used again, lowest first. */
export class RowTable {
  private ids: (string | null)[] = [];
  private rows = new Map<string, number>();
  /** The free rows as a binary heap: the lowest is at 0, the children of i at 2i + 1 and 2i + 2. */
  private free: number[] = [];

  constructor() {}

  /** ids[row]; null = free row. null result: an id twice, or not a non-empty string. */
  static from(ids: readonly (string | null)[]): RowTable | null {
    if (!Array.isArray(ids)) return null;
    const table = new RowTable();
    const held = table.ids;
    const rows = table.rows;
    const free = table.free;
    let row = 0;
    for (const id of ids as readonly (string | null)[]) {
      if (id === null) free.push(row);
      else if (typeof id !== 'string' || id === '') return null;
      else rows.set(id, row);
      held.push(id);
      row++;
    }
    return rows.size + free.length === row ? table : null;
  }

  /** Ids held. */
  get size(): number { return this.rows.size; }

  /** Rows, free ones included. */
  get rowCount(): number { return this.ids.length; }

  /** -1 = absent. */
  row(id: string): number {
    if (typeof id !== 'string') throw new TypeError('invalid id');
    return this.rows.get(id) ?? -1;
  }

  /** null = free or never used. */
  id(row: number): string | null {
    if (!Number.isSafeInteger(row) || row < 0) throw new TypeError('invalid row');
    return row < this.ids.length ? this.ids[row]! : null;
  }

  /** The row it has or gets. */
  add(id: string): number {
    if (typeof id !== 'string' || id === '') throw new TypeError('invalid id');
    const old = this.rows.get(id);
    if (old !== undefined) return old;
    const row = this.free.length === 0 ? this.ids.length : this.takeLowest();
    if (row === this.ids.length) this.ids.push(id);
    else this.ids[row] = id;
    this.rows.set(id, row);
    return row;
  }

  /** The row it had, -1 = absent. */
  delete(id: string): number {
    if (typeof id !== 'string') throw new TypeError('invalid id');
    const row = this.rows.get(id);
    if (row === undefined) return -1;
    this.rows.delete(id);
    this.ids[row] = null;
    const free = this.free;
    let at = free.length;
    free.push(row);
    while (at > 0) {
      const parent = Math.floor((at - 1) / 2);
      const above = free[parent]!;
      if (above < row) break;
      free[at] = above;
      at = parent;
    }
    free[at] = row;
    return row;
  }

  /** Input of `from`. */
  entries(): (string | null)[] { return this.ids.slice(); }

  private takeLowest(): number {
    const free = this.free;
    const lowest = free[0]!;
    const last = free.pop()!;
    const length = free.length;
    if (length === 0) return lowest;
    let at = 0;
    let child = 1;
    while (child < length) {
      if (child + 1 < length && free[child + 1]! < free[child]!) child++;
      const below = free[child]!;
      if (last < below) break;
      free[at] = below;
      at = child;
      child = 2 * at + 1;
    }
    free[at] = last;
    return lowest;
  }
}
