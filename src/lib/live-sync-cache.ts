export interface LiveSyncListCacheEntry {
  cases: any[];
  maxUpdatedAt: string;
  at: number;
}

export interface LiveSyncDeltaCacheEntry {
  cases: any[];
  at: number;
}

export interface LiveSyncSiblingsCacheEntry {
  ids: string[];
  at: number;
}

export interface LiveSyncSingleCaseCacheEntry {
  watermark: string;
  row: any;
  at: number;
}

export interface LiveSyncClientHistoryCacheEntry {
  caseIds: string[];
  hasMore: boolean;
  at: number;
}

export interface LiveSyncCacheState {
  validAgentEmailCache: Map<string, number>;
  latestWatermarkCache: { maxUpdatedAt: string; at: number } | null;
  escalatedIdsCache: { ids: string[]; at: number } | null;
  listFullMetaCache: Map<string, LiveSyncListCacheEntry>;
  deltaListCache: Map<string, LiveSyncDeltaCacheEntry>;
  siblingsLookupCache: Map<string, LiveSyncSiblingsCacheEntry>;
  singleCaseCache: Map<string, LiveSyncSingleCaseCacheEntry>;
  clientHistoryCache: Map<string, LiveSyncClientHistoryCacheEntry>;
}

const g = globalThis as typeof globalThis & {
  __sekLiveSyncState?: LiveSyncCacheState;
};

export function getLiveSyncCacheState(): LiveSyncCacheState {
  if (!g.__sekLiveSyncState) {
    g.__sekLiveSyncState = {
      validAgentEmailCache: new Map<string, number>(),
      latestWatermarkCache: null,
      escalatedIdsCache: null,
      listFullMetaCache: new Map<string, LiveSyncListCacheEntry>(),
      deltaListCache: new Map<string, LiveSyncDeltaCacheEntry>(),
      siblingsLookupCache: new Map<string, LiveSyncSiblingsCacheEntry>(),
      singleCaseCache: new Map<string, LiveSyncSingleCaseCacheEntry>(),
      clientHistoryCache: new Map<string, LiveSyncClientHistoryCacheEntry>(),
    };
  }
  return g.__sekLiveSyncState;
}

export function invalidateLiveSyncCaches(
  caseIds?: Array<string | number>,
  clearAllSingleCases = false
): void {
  const state = getLiveSyncCacheState();
  state.latestWatermarkCache = null;
  state.escalatedIdsCache = null;
  state.listFullMetaCache.clear();
  state.deltaListCache.clear();
  state.siblingsLookupCache.clear();
  state.clientHistoryCache.clear();

  if (clearAllSingleCases) {
    state.singleCaseCache.clear();
    return;
  }

  if (Array.isArray(caseIds) && caseIds.length > 0) {
    for (const rawId of caseIds) {
      if (rawId !== undefined && rawId !== null && rawId !== "") {
        state.singleCaseCache.delete(String(rawId));
      }
    }
  }
}
