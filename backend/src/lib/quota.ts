// File storage limit per brokerage (pure functions, so they can be checked without a server).

// Total file storage one brokerage may use. UPLOAD_QUOTA_MB sets it (0 = no limit); otherwise 5 GB with R2 and
// 300 MB when files are kept in the database, where space is far scarcer. null = no limit.
export function uploadQuotaBytes(r2: boolean, env: NodeJS.ProcessEnv = process.env): number | null {
    const raw = env.UPLOAD_QUOTA_MB?.trim();
    if (raw) {
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) return n === 0 ? null : Math.floor(n) * 1024 * 1024;
    }
    return (r2 ? 5120 : 300) * 1024 * 1024;
}

// True when a file of this size still fits
export function fitsQuota(usedBytes: number, newBytes: number, quota: number | null): boolean {
    return quota === null || usedBytes + newBytes <= quota;
}
