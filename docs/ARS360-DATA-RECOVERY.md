# ARS-360 Data Recovery

Local library in `src/utils/ars360-data-recovery.ts`. No LLM, network or filesystem access; caller supplies bytes and explicit side information.

- `recoverFromCatalog(byte, offset, catalog)`: exact byte at known position selects a known record. Multiple matches return HOLD; no guess. Uses full stored records.
- `encodeXorParity(bytes, blockSize)` and `recoverXorErasures(damaged, parity, blockSize)`: correct known erasures, at most one per block. Stored parity and the other bytes are necessary. Check a trusted digest separately; XOR is not general integrity verification.
- `recoverAffineFile(byte, offset, length, step)`: reconstruct a generated file of known length and affine byte rule. Only one observed byte is necessary *given* the rule, step and offset.
- `candidateCount(length, knownBytes)`: exact count of possible unconstrained fixed-length files. A single observed byte of a two-byte file leaves 256 candidates.

6 unit tests: catalog uniqueness/collision, erasures in every byte position of a 128-byte file, multi-block recovery, contradiction handling, known generator and exact combinatorial bound. Run `node --test src/utils/ars360-data-recovery.test.ts` on Node 24, or npm test.

This is not arbitrary file restoration from one isolated byte. It is an explicit separation of known constraints, unknown data and verified reconstruction. A production recovery workflow would need validated metadata, read-only ingestion, authenticated integrity information and stronger error correction.
