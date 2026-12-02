//  example code that i can use later


// async function searchProducts(query) {
//   const term = String(query).trim().toLowerCase();
//   if (!term) return await db.products.limit(50).toArray();

//   return await db.products
//     .filter((item) => {
//       // Convert numbers/strings safely and check for partial match
//       const nameMatch = item.name?.toLowerCase().includes(term);
//       const skuMatch = item.sku?.toLowerCase().includes(term);
//       const priceMatch = String(item.price ?? '').includes(term);
//       const idMatch = String(item.id ?? '').includes(term);

//       return nameMatch || skuMatch || priceMatch || idMatch;
//     })
//     .limit(50) // Stop scanning once 50 matches are found
//     .toArray();
// }


// db.version(1).stores({
//   products: '++id, name, price, *searchTokens'
// });

// When saving a record, split your strings and numbers into lowercase prefixes or n-grams and store them in searchTokens:
// function buildSearchTokens(product) {
//   const rawValues = [product.name, product.sku, String(product.price), String(product.id)];
//   const tokens = new Set();

//   rawValues.forEach((val) => {
//     if (!val) return;
//     const clean = String(val).toLowerCase().trim();
//     // Split by spaces/dashes into words
//     clean.split(/[\s-_]+/).forEach((word) => {
//       // Add full word and suffixes to allow substring matching
//       for (let i = 0; i < word.length; i++) {
//         tokens.add(word.slice(i));
//       }
//     });
//   });

//   return Array.from(tokens);
// }

// Save record with generated tokens
// await db.products.put({
//   id: 101,
//   name: 'Wireless Mouse',
//   price: 2599,
//   searchTokens: buildSearchTokens({ id: 101, name: 'Wireless Mouse', price: 2599 })
// });



// Because searchTokens holds every suffix of your words and numbers, .startsWith() now matches any substring or partial number using a fast B-tree index:
// async function fastSearch(query) {
//   const term = String(query).trim().toLowerCase();
//   if (!term) return [];

//   return await db.products
//     .where('searchTokens')
//     .startsWith(term)
//     .distinct() // Prevent duplicate records if multiple tokens match
//     .limit(50)
//     .toArray();
// }





// Complete Paginated Cross-Table Search


// Why This Pagination Flow Works Best

// • Fast Empty-State Path: When the search bar is empty, Step 1 uses native IndexedDB .offset() and .limit() without loading the whole table.
// • Consistent Page Order: Sorting allMatchedProducts by id (or name) in Step 4 prevents items from jumping between pages when navigating next or previous.
// • Minimal Join Overhead: Step 6 calls db.stock.bulkGet() on at most pageSize (e.g., 20) IDs instead of thousands of search matches.

async function searchProductsAndStockPaginated(query, page = 1, pageSize = 20) {
  const term = String(query).trim().toLowerCase();
  const offset = (page - 1) * pageSize;

  // 1. Handle empty search with fast database-level pagination
  if (!term) {
    const total = await db.products.where('isDeleted').equals(0).count();
    const pagedProducts = await db.products
      .where('isDeleted')
      .equals(0)
      .offset(offset)
      .limit(pageSize)
      .toArray();

    return attachStockDetails(pagedProducts, total, page, pageSize);
  }

  // 2. Search both tables in parallel
  const [matchingProducts, matchingStocks] = await Promise.all([
    db.products
      .where('isDeleted')
      .equals(0)
      .and((p) =>
        p.name?.toLowerCase().includes(term) ||
        p.sku?.toLowerCase().includes(term)
      )
      .toArray(),

    db.stock
      .filter((s) =>
        s.warehouse?.toLowerCase().includes(term) ||
        String(s.quantity ?? '').includes(term)
      )
      .toArray()
  ]);

  // 3. Find products linked to matching stock rows
  const matchedStockIds = matchingStocks.map((s) => s.id);
  const productsFromStock = matchedStockIds.length
    ? await db.products
        .where('stockId')
        .anyOf(matchedStockIds)
        .and((p) => p.isDeleted === 0)
        .toArray()
    : [];

  // 4. Deduplicate and sort before slicing the page
  const productMap = new Map();
  [...matchingProducts, ...productsFromStock].forEach((p) => {
    productMap.set(p.id, p);
  });

  const allMatchedProducts = Array.from(productMap.values()).sort(
    (a, b) => a.id - b.id // Keep consistent page ordering
  );

  // 5. Slice ONLY the requested page
  const total = allMatchedProducts.length;
  const pagedProducts = allMatchedProducts.slice(offset, offset + pageSize);

  // 6. Batch-fetch stock records ONLY for this page (max 20 items)
  return attachStockDetails(pagedProducts, total, page, pageSize);
}

// Helper: Joins stock data only for the active page
async function attachStockDetails(products, total, page, pageSize) {
  const stockIds = [...new Set(products.map((p) => p.stockId).filter(Boolean))];
  const stocks = await db.stock.bulkGet(stockIds);
  const stockMap = new Map(stocks.filter(Boolean).map((s) => [s.id, s]));

  const data = products.map((product) => ({
    ...product,
    stock: stockMap.get(product.stockId) || null
  }));

  return {
    data,
    pagination: {
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize)
    }
  };
}



