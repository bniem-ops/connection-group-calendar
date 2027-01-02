// Supabase returns at most 1000 rows per request and says nothing when it cuts a
// list short, so any table that keeps growing has to be read a page at a time.

const PAGE = 1000;

// make() builds a fresh query for each page. Give it an order that no two rows
// share (end with the id), or rows can be skipped or repeated between pages.
export async function fetchAll(make, page = PAGE) {
  const out = [];
  for (;;) {
    const { data, error } = await make().range(out.length, out.length + page - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < page) return out;
  }
}
