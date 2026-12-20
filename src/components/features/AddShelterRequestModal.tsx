import { useState, type FormEvent } from 'react';
import type {
  AddShelterRequestInput,
  PriorityLevel,
} from '../../types/domain';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const DISTRICTS = ['Central', 'North', 'East', 'West', 'South'];
const PRIORITIES: PriorityLevel[] = ['Critical', 'High', 'Medium', 'Low'];

const inputClasses =
  'h-9 w-full rounded-lg border border-linen-300 bg-linen-50 px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-forest-800 focus:bg-white focus:outline-none';
const labelClasses = 'mb-1 block text-xs font-medium text-ink-700';

export function AddShelterRequestModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (
    input: AddShelterRequestInput,
  ) => Promise<{ ok: boolean; message: string }>;
}) {
  const [shelterName, setShelterName] = useState('');
  const [location, setLocation] = useState('');
  const [district, setDistrict] = useState('Central');
  const [requiredBlankets, setRequiredBlankets] = useState('30');
  const [requiredJackets, setRequiredJackets] = useState('20');
  const [priority, setPriority] = useState<PriorityLevel>('High');
  const [neededBy, setNeededBy] = useState('Tonight, 21:00');
  const [capacityGuests, setCapacityGuests] = useState('80');
  const [contactPerson, setContactPerson] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const blankets = Number.parseInt(requiredBlankets, 10) || 0;
    const jackets = Number.parseInt(requiredJackets, 10) || 0;
    if (blankets < 0 || jackets < 0) {
      setError('Required quantities cannot be negative.');
      return;
    }
    if (blankets === 0 && jackets === 0) {
      setError('Request at least one blanket or jacket.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await onSubmit({
        shelterName,
        location,
        district,
        requiredBlankets: blankets,
        requiredJackets: jackets,
        priority,
        neededBy,
        capacityGuests: Number.parseInt(capacityGuests, 10) || 50,
        contactPerson,
        notes,
      });

      if (!result.ok) {
        setError(result.message);
        return;
      }

      setError(null);
      setShelterName('');
      setLocation('');
      setContactPerson('');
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
      title="New Shelter Request"
      description="Register an incoming blanket or winter jacket request for dispatch planning."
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
          <label htmlFor="shelter-name" className={labelClasses}>
            Shelter Name
          </label>
          <input
            id="shelter-name"
            type="text"
            required
            value={shelterName}
            onChange={(e) => setShelterName(e.target.value)}
            placeholder="e.g., Oakwood Winter Refuge"
            className={inputClasses}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="shelter-location" className={labelClasses}>
              Address / Location
            </label>
            <input
              id="shelter-location"
              type="text"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="150 River St, Central"
              className={inputClasses}
            />
          </div>
          <div>
            <label htmlFor="shelter-district" className={labelClasses}>
              District
            </label>
            <select
              id="shelter-district"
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

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="req-blankets" className={labelClasses}>
              Required Blankets
            </label>
            <input
              id="req-blankets"
              type="number"
              min={0}
              value={requiredBlankets}
              onChange={(e) => setRequiredBlankets(e.target.value)}
              className={`${inputClasses} tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor="req-jackets" className={labelClasses}>
              Required Jackets
            </label>
            <input
              id="req-jackets"
              type="number"
              min={0}
              value={requiredJackets}
              onChange={(e) => setRequiredJackets(e.target.value)}
              className={`${inputClasses} tabular-nums`}
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="shelter-guests" className={labelClasses}>
              Guest Capacity
            </label>
            <input
              id="shelter-guests"
              type="number"
              min={1}
              value={capacityGuests}
              onChange={(e) => setCapacityGuests(e.target.value)}
              className={`${inputClasses} tabular-nums`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="shelter-priority" className={labelClasses}>
              Priority Level
            </label>
            <select
              id="shelter-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as PriorityLevel)}
              className={inputClasses}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="shelter-needed" className={labelClasses}>
              Needed By
            </label>
            <input
              id="shelter-needed"
              type="text"
              value={neededBy}
              onChange={(e) => setNeededBy(e.target.value)}
              placeholder="Tonight, 21:00"
              className={inputClasses}
            />
          </div>
        </div>

        <div>
          <label htmlFor="shelter-contact" className={labelClasses}>
            Site Contact Person
          </label>
          <input
            id="shelter-contact"
            type="text"
            value={contactPerson}
            onChange={(e) => setContactPerson(e.target.value)}
            placeholder="Name of evening desk coordinator"
            className={inputClasses}
          />
        </div>

        <div>
          <label htmlFor="shelter-notes" className={labelClasses}>
            Delivery Instructions (Optional)
          </label>
          <textarea
            id="shelter-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Dock access, size needs, or temperature notes"
            className="w-full rounded-lg border border-linen-300 bg-linen-50 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:border-forest-800 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-linen-200 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={submitting}>
            {submitting ? 'Submitting...' : 'Submit Request'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
