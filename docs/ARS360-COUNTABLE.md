# ARS-360 Countable Infinity / staircase indexing
Inspired by Mateusz Mitek's staircase drawing. Implements a variant of Cantor pairing:
R(x,y)=(x+y)(x+y+1)/2+x for x,y∈N₀. Every finite diagonal s contains s+1 points, covering exactly the indices T_s through T_(s+1)-1. Unpair uses integer square root of 8n+1, so no floating-point rounding is involved.
The supported infinite families are natural numbers, integers (zigzag), pairs of naturals, powers of 1000 B and 1024 B, and multiples of a positive integer. Powers beyond QB/QiB are exact expressions, not newly claimed official unit names.
Examples:
- `ars infinity {"family":"pairs","index":"0","count":13}`
- `ars infinity {"family":"decimal-bytes","index":"10","count":3}`
- `ars infinity {"family":"multiples","step":"12","index":"100","count":5}`
All indices as decimal strings; page length 1–100; index input at most 256 digits, pair coordinates at most 128 digits each. The mathematical families are infinite; the API is resource-bounded. This is not a proof that the real numbers or all infinite sets are countable. No arbitrary empirical information is inferred from an index. Earlier Discovery, Dual Sphere and Data Recovery modules remain unchanged.
Run: `node --test src/utils/ars360-countable.test.ts`

Each page returns the same `universe` descriptor for a given family (and step): set definition, forward index rule, inverse rule, cardinality ℵ₀, no last element, and symbolic representation of the **entire** set. The items are just a view; changing index does not change the universe. The infinite mathematical set exists as a finite description, not as infinitely many bytes in memory.
