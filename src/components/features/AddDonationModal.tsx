import { useState, type FormEvent } from 'react';
import { getUniqueCollectionPoints } from '../../services/logisticsLogic';
import type {
  AddDonationInput,
  InventoryItem,
  ItemType,
} from '../../types/domain';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const DISTRICTS = ['Central', 'North', 'East', 'West', 'South'];

const inputClasses =
  'h-9 w-full rounded-lg border border-linen-300 bg-linen-50 px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-forest-800 focus:bg-white focus:outline-none';

const labelClasses = 'mb-1 block text-xs font-medium text-ink-700';

export function AddDonationModal({
  open,
  onClose,
  existingInventory,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  existingInventory: InventoryItem[];
  onSubmit: (
    input: AddDonationInput,
  ) => Promise<{ ok: boolean; message: string }>;
}) {
  const knownHubs = getUniqueCollectionPoints(existingInventory);
  const [collectionPointName, setCollectionPointName] = useState(
    knownHubs[0] ?? '',
  );
  const [location, setLocation] = useState(
    existingInventory[0]?.location ?? '',
  );
  const [district, setDistrict] = useState(
    existingInventory[0]?.district ?? 'Central',
  );
  const [itemType, setItemType] = useState<ItemType>('Blanket');
  const [quantity, setQuantity] = useState('25');
  const [contactName, setContactName] = useState(
    existingInventory[0]?.contactName ?? '',
  );
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleHubChange = (value: string) => {
    setCollectionPointName(value);
    const matched = existingInventory.find(
      (i) => i.collectionPointName.toLowerCase() === value.toLowerCase(),
    );
    if (matched) {
      setLocation(matched.location);
      setDistrict(matched.district);
      setContactName(matched.contactName);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const parsedQty = Number.parseInt(quantity, 10);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setError('Enter a valid quantity greater than zero.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await onSubmit({
        collectionPointName,
        location,
        district,
        itemType,
        quantity: parsedQty,
        contactName,
        notes,
      });

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setError(null);
      setNotes('');
      setQuantity('25');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Log Donation Batch"
      description="Add incoming blankets or jackets to an existing or new collection point."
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
          <label htmlFor="hub-name" className={labelClasses}>
            Collection Point Name
          </label>
          <input
            id="hub-name"
            list="known-collection-points"
            type="text"
            required
            value={collectionPointName}
            onChange={(e) => handleHubChange(e.target.value)}
            placeholder="e.g., St. Mark Community Hall"
            className={inputClasses}
          />
          <datalist id="known-collection-points">
            {knownHubs.map((hub) => (
              <option key={hub} value={hub} />
            ))}
          </datalist>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="hub-location" className={labelClasses}>
              Street Location
            </label>
            <input
              id="hub-location"
              type="text"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="412 Cedar Ave, Downtown"
              className={inputClasses}
            />
          </div>
          <div>
            <label htmlFor="hub-district" className={labelClasses}>
              District
            </label>
            <select
              id="hub-district"
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
              className={inputClasses}
            >
              {DISTRICTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <span className={labelClasses}>Item Type</span>
            <div role="group" aria-label="Item type" className="grid grid-cols-2 gap-2">
              {(['Blanket', 'Jacket'] as ItemType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={itemType === type}
                  onClick={() => setItemType(type)}
                  className={`h-9 cursor-pointer rounded-lg border text-sm font-medium transition-colors ${
                    itemType === type
                      ? 'border-forest-800 bg-forest-800 text-white'
                      : 'border-linen-300 bg-linen-50 text-ink-700 hover:bg-linen-200/60'
                  }`}
                >
                  {type}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="donation-qty" className={labelClasses}>
              Quantity (Units)
            </label>
            <input
              id="donation-qty"
              type="number"
              min={1}
              max={5000}
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className={`${inputClasses} tabular-nums`}
            />
          </div>
        </div>

        <div>
          <label htmlFor="donation-contact" className={labelClasses}>
            Intake Coordinator
          </label>
          <input
            id="donation-contact"
            type="text"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            placeholder="Name of person receiving batch"
            className={inputClasses}
          />
        </div>

        <div>
          <label htmlFor="donation-notes" className={labelClasses}>
            Condition & Sorting Notes (Optional)
          </label>
          <textarea
            id="donation-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g., Weatherproof 10-unit sacks, insulated adult parkas"
            className="w-full rounded-lg border border-linen-300 bg-linen-50 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:border-forest-800 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-linen-200 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={submitting}>
            {submitting ? 'Saving...' : 'Add to Inventory'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
