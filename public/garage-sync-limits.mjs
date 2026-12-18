// Keep portable backup capacity aligned with synchronization initialization.
// The revision envelope also holds immutable operation history. Its separate
// bounded budget protects the Worker from unlimited in-memory growth.
export const SYNC_BASELINE_MAX_BYTES=16*1024*1024;
export const SYNC_REVISION_MAX_BYTES=32*1024*1024;
export const SYNC_BASELINE_METADATA_RESERVE=2048;
export const byteSize=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
export const sizeLabel=bytes=>(bytes/1048576).toFixed(2)+" MiB";
