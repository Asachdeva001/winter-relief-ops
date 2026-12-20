import { useState, type FormEvent } from 'react';
import { getOutstandingShelterDemand } from '../../services/logisticsLogic';
import type {
  CreatePickupInput,
  InventoryItem,
  Pickup,
  PriorityLevel,
  ShelterRequest,
} from '../../types/domain';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const inputClasses =
  'h-9 w-full rounded-lg border border-linen-300 bg-linen-50 px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-forest-800 focus:bg-white focus:outline-none';
const labelClasses = 'mb-1 block text-xs font-medium text-ink-700';

export function CreatePickupModal({
  open,
  onClose,
  inventory,
  shelters,
  pickups,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  inventory: InventoryItem[];
  shelters: ShelterRequest[];
  pickups: Pickup[];
  onSubmit: (
    input: CreatePickupInput,
  ) => Promise<{ ok: boolean; message: string }>;
}) {
  const availableItems = inventory.filter((i) => i.availableQuantity > 0);
  const openShelters = shelters.filter((s) => s.status !== 'Fulfilled');

  const [manualInventoryId, setManualInventoryId] = useState('');
  const [manualShelterId, setManualShelterId] = useState('');
  const [bundleQuantity, setBundleQuantity] = useState('2');
  const [unitCount, setUnitCount] = useState('20');
  const [scheduledWindow, setScheduledWindow] = useState(
    'Today, 19:30 – 20:30',
  );
  const [priority, setPriority] = useState<PriorityLevel>('High');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const inventoryItemId =
    manualInventoryId &&
    availableItems.some((i) => i.id === manualInventoryId)
      ? manualInventoryId
      : (availableItems[0]?.id ?? '');

  const shelterId =
    manualShelterId && openShelters.some((s) => s.id === manualShelterId)
      ? manualShelterId
      : (openShelters[0]?.id ?? '');

  const selectedItem = availableItems.find((i) => i.id === inventoryItemId);
  const selectedShelter = openShelters.find((s) => s.id === shelterId);
  const outstandingDemand =
    selectedItem && selectedShelter
      ? selectedItem.itemType === 'Blanket' &&
        selectedShelter.outstandingBlankets !== undefined
        ? selectedShelter.outstandingBlankets
        : selectedItem.itemType === 'Jacket' &&
            selectedShelter.outstandingJackets !== undefined
          ? selectedShelter.outstandingJackets
          : getOutstandingShelterDemand(
              selectedShelter,
              pickups,
              selectedItem.itemType,
            )
      : null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const parsedBundles = Number.parseInt(bundleQuantity, 10);
    const parsedUnits = Number.parseInt(unitCount, 10);
    if (
      !Number.isFinite(parsedBundles) ||
      parsedBundles <= 0 ||
      !Number.isFinite(parsedUnits) ||
      parsedUnits <= 0
    ) {
      setError('Bundle quantity and total units must be positive whole numbers.');
      return;
    }
    if (selectedItem && parsedUnits > selectedItem.availableQuantity) {
      setError(
        `Only ${selectedItem.availableQuantity} ${selectedItem.itemType.toLowerCase()}s are available at ${selectedItem.collectionPointName}.`,
      );
      return;
    }
    if (outstandingDemand !== null && parsedUnits > outstandingDemand) {
      setError(
        `Selected shelter only has ${outstandingDemand} unallocated ${selectedItem?.itemType.toLowerCase() ?? 'unit'}s remaining.`,
      );
      return;
    }
    setSubmitting(true);
    try {
      const result = await onSubmit({
        inventoryItemId,
        shelterId,
        itemType: selectedItem?.itemType,
        bundleQuantity: parsedBundles,
        unitCount: parsedUnits,
        scheduledWindow,
        priority,
        notes,
      });

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setError(null);
      setNotes('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule Pickup Dispatch"
      description="Reserve inventory from a collection point and queue a pickup for volunteer claiming."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-amber-alert-200 bg-amber-alert-50 px-3 py-2 text-xs font-medium text-amber-alert-700"
          >
            {error}
          </div>
        )}

        <div>
          <label htmlFor="pickup-source" className={labelClasses}>
            Source Collection Point & Item
          </label>
          <select
            id="pickup-source"
            value={inventoryItemId}
            onChange={(e) => setManualInventoryId(e.target.value)}
            required
            className={inputClasses}
          >
            {availableItems.map((item) => (
              <option key={item.id} value={item.id}>
                {item.collectionPointName} — {item.itemType} (
                {item.availableQuantity} available)
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="pickup-shelter" className={labelClasses}>
            Destination Shelter
          </label>
          <select
            id="pickup-shelter"
            value={shelterId}
            onChange={(e) => {
              setManualShelterId(e.target.value);
              const target = openShelters.find((s) => s.id === e.target.value);
              if (target) setPriority(target.priority);
            }}
            required
            className={inputClasses}
          >
            {openShelters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shelterName} ({s.priority})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="pickup-bundles" className={labelClasses}>
              Bundle Quantity
            </label>
            <input
              id="pickup-bundles"
              type="number"
              min={1}
              value={bundleQuantity}
              onChange={(e) => {
                setBundleQuantity(e.target.value);
                const parsed = Number.parseInt(e.target.value, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  setUnitCount(String(parsed * 10));
                }
              }}
              className={`${inputClasses} tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor="pickup-units" className={labelClasses}>
              Total Units to Reserve
            </label>
            <input
              id="pickup-units"
              type="number"
              min={1}
              max={selectedItem?.availableQuantity ?? 1000}
              value={unitCount}
              onChange={(e) => setUnitCount(e.target.value)}
              className={`${inputClasses} tabular-nums`}
            />
            {selectedItem && (
              <p className="mt-1 text-[11px] text-ink-500">
                Stock: {selectedItem.availableQuantity}
                {outstandingDemand !== null && (
                  <> · Demand left: {outstandingDemand}</>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pickup-window" className={labelClasses}>
              Pickup Window
            </label>
            <input
              id="pickup-window"
              type="text"
              value={scheduledWindow}
              onChange={(e) => setScheduledWindow(e.target.value)}
              className={inputClasses}
            />
          </div>
          <div>
            <label htmlFor="pickup-priority" className={labelClasses}>
              Priority
            </label>
            <select
              id="pickup-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as PriorityLevel)}
              className={inputClasses}
            >
              {(['Critical', 'High', 'Medium', 'Low'] as PriorityLevel[]).map(
                (p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ),
              )}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="pickup-notes" className={labelClasses}>
            Handoff Notes (Optional)
          </label>
          <textarea
            id="pickup-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Loading bay, gate code, or shelter desk contact"
            className="w-full rounded-lg border border-linen-300 bg-linen-50 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:border-forest-800 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-linen-200 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            disabled={
              submitting ||
              availableItems.length === 0 ||
              openShelters.length === 0
            }
          >
            {submitting ? 'Queueing...' : 'Queue Pickup'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
