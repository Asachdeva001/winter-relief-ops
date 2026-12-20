import { useMemo, useState } from 'react';
import { MapPin, Minus, Plus } from 'lucide-react';
import { Badge, ItemTypeBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ProgressBar } from '../components/ui/ProgressBar';
import { SearchFilterBar } from '../components/ui/SearchFilterBar';
import { ErrorPanel, LoadingPanel } from '../components/ui/StateBanner';
import { useOperations } from '../context/useOperations';
import { getUniqueDistricts } from '../services/logisticsLogic';
import { formatRelativeTime } from '../utils/time';
import type { ItemType } from '../types/domain';

type StockFilter = 'All' | 'Healthy' | 'Low';

export function InventoryPage({
  onOpenAddDonation,
}: {
  onOpenAddDonation: () => void;
}) {
  const {
    state,
    metrics,
    hubSummaries,
    isCoordinator,
    loading,
    error,
    mutating,
    refreshAll,
    adjustStock,
  } = useOperations();
  const [search, setSearch] = useState('');
  const [itemFilter, setItemFilter] = useState<'All' | ItemType>('All');
  const [districtFilter, setDistrictFilter] = useState('All');
  const [stockFilter, setStockFilter] = useState<StockFilter>('All');

  const districts = useMemo(() => getUniqueDistricts(state), [state]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.inventory.filter((item) => {
      if (itemFilter !== 'All' && item.itemType !== itemFilter) return false;
      if (districtFilter !== 'All' && item.district !== districtFilter)
        return false;
      if (stockFilter === 'Low' && item.availableQuantity >= 40) return false;
      if (stockFilter === 'Healthy' && item.availableQuantity < 40) return false;
      if (!q) return true;
      return (
        item.collectionPointName.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q) ||
        item.district.toLowerCase().includes(q) ||
        item.contactName.toLowerCase().includes(q)
      );
    });
  }, [state.inventory, search, itemFilter, districtFilter, stockFilter]);

  if (loading && state.inventory.length === 0) {
    return <LoadingPanel label="Loading donation inventory..." />;
  }

  if (error) {
    return (
      <ErrorPanel
        title="Unable to load inventory"
        message={error}
        onRetry={() => void refreshAll()}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top hub summary strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-linen-300/90 bg-white p-4">
          <div className="text-xs font-medium text-ink-500 uppercase tracking-wide">
            Active Collection Hubs
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="tabular-nums text-2xl font-semibold text-ink-900">
              {hubSummaries.length}
            </span>
            <span className="text-xs text-ink-500">reporting stock</span>
          </div>
        </div>
        <div className="rounded-xl border border-linen-300/90 bg-white p-4">
          <div className="text-xs font-medium text-ink-500 uppercase tracking-wide">
            Available Blankets
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="tabular-nums text-2xl font-semibold text-forest-800">
              {metrics.availableBlankets}
            </span>
            <span className="text-xs text-ink-500">
              + {metrics.reservedBlankets} reserved
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-linen-300/90 bg-white p-4">
          <div className="text-xs font-medium text-ink-500 uppercase tracking-wide">
            Available Jackets
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="tabular-nums text-2xl font-semibold text-forest-800">
              {metrics.availableJackets}
            </span>
            <span className="text-xs text-ink-500">
              + {metrics.reservedJackets} reserved
            </span>
          </div>
        </div>
      </div>

      {/* Filters */}
      <SearchFilterBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search collection point, address, or coordinator..."
      >
        <div
          role="group"
          aria-label="Filter by item type"
          className="flex items-center rounded-lg border border-linen-300 bg-linen-50 p-0.5"
        >
          {(['All', 'Blanket', 'Jacket'] as const).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={itemFilter === type}
              onClick={() => setItemFilter(type)}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                itemFilter === type
                  ? 'bg-forest-800 text-white'
                  : 'text-ink-700 hover:bg-linen-200/60'
              }`}
            >
              {type}
            </button>
          ))}
        </div>

        <select
          value={districtFilter}
          onChange={(e) => setDistrictFilter(e.target.value)}
          aria-label="Filter by district"
          className="h-9 rounded-lg border border-linen-300 bg-linen-50 px-2.5 text-xs font-medium text-ink-700 focus:border-forest-800 focus:outline-none"
        >
          <option value="All">All Districts</option>
          {districts.map((d) => (
            <option key={d} value={d}>
              {d} District
            </option>
          ))}
        </select>

        <select
          value={stockFilter}
          onChange={(e) => setStockFilter(e.target.value as StockFilter)}
          aria-label="Filter by stock level"
          className="h-9 rounded-lg border border-linen-300 bg-linen-50 px-2.5 text-xs font-medium text-ink-700 focus:border-forest-800 focus:outline-none"
        >
          <option value="All">All Stock Levels</option>
          <option value="Low">Low Stock (&lt; 40)</option>
          <option value="Healthy">Healthy (40+)</option>
        </select>

        {isCoordinator && (
          <Button
            variant="primary"
            size="sm"
            onClick={onOpenAddDonation}
            className="h-9"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Donation
          </Button>
        )}
      </SearchFilterBar>

      {/* Inventory table */}
      <Card>
        {filteredItems.length === 0 ? (
          <EmptyState
            title="No inventory records match your filters"
            description="Try clearing your search term or switching district and item-type filters."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setItemFilter('All');
                  setDistrictFilter('All');
                  setStockFilter('All');
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead>
                <tr className="border-b border-linen-200 bg-linen-50/70 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
                  <th className="px-5 py-3">Collection Point</th>
                  <th className="px-3 py-3">Item Type</th>
                  <th className="px-3 py-3">Location</th>
                  <th className="px-3 py-3 text-right">Available</th>
                  <th className="px-3 py-3 text-right">Reserved</th>
                  <th className="px-3 py-3">Stock Health</th>
                  {isCoordinator && (
                    <th className="px-5 py-3 text-right">Quick Adjust</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-linen-200">
                {filteredItems.map((item) => {
                  const total = item.availableQuantity + item.reservedQuantity;
                  const isLow = item.availableQuantity < 40;
                  return (
                    <tr
                      key={item.id}
                      className="transition-colors hover:bg-linen-50/80"
                    >
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-ink-900">
                          {item.collectionPointName}
                        </div>
                        <div className="mt-0.5 text-xs text-ink-500">
                          {item.contactName} · Updated{' '}
                          {formatRelativeTime(item.lastUpdated)}
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <ItemTypeBadge itemType={item.itemType} />
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex items-center gap-1.5 text-xs text-ink-700">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                          <span>{item.location}</span>
                        </div>
                        <div className="mt-0.5 pl-5 text-[11px] text-ink-400">
                          {item.district} District
                        </div>
                      </td>
                      <td className="tabular-nums px-3 py-3.5 text-right">
                        <span
                          className={`text-sm font-semibold ${
                            isLow ? 'text-amber-alert-700' : 'text-ink-900'
                          }`}
                        >
                          {item.availableQuantity}
                        </span>
                      </td>
                      <td className="tabular-nums px-3 py-3.5 text-right text-sm text-ink-500">
                        {item.reservedQuantity}
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex w-36 flex-col gap-1">
                          <div className="flex items-center justify-between">
                            {isLow ? (
                              <Badge variant="orange" dot>
                                Low stock
                              </Badge>
                            ) : (
                              <Badge variant="sage">Healthy</Badge>
                            )}
                            <span className="tabular-nums font-mono text-[11px] text-ink-400">
                              {total} tot
                            </span>
                          </div>
                          <ProgressBar
                            value={item.availableQuantity}
                            max={Math.max(80, total)}
                            tone={isLow ? 'orange' : 'forest'}
                          />
                        </div>
                      </td>
                      {isCoordinator && (
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1 rounded-lg border border-linen-300 bg-linen-50 p-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (item.hubId) {
                                  void adjustStock(
                                    item.hubId,
                                    item.itemType,
                                    -5,
                                    item.version,
                                  );
                                }
                              }}
                              disabled={
                                mutating ||
                                !item.hubId ||
                                item.availableQuantity < 5
                              }
                              aria-label={`Remove 5 ${item.itemType.toLowerCase()}s from ${item.collectionPointName}`}
                              title="Remove 5 units"
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ink-700 hover:bg-white focus-visible:outline-2 focus-visible:outline-forest-800 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="font-mono text-[11px] text-ink-500 px-1" aria-hidden="true">
                              5
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                if (item.hubId) {
                                  void adjustStock(
                                    item.hubId,
                                    item.itemType,
                                    5,
                                    item.version,
                                  );
                                }
                              }}
                              disabled={mutating || !item.hubId}
                              aria-label={`Add 5 ${item.itemType.toLowerCase()}s to ${item.collectionPointName}`}
                              title="Add 5 units"
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ink-700 hover:bg-white focus-visible:outline-2 focus-visible:outline-forest-800 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
