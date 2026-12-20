import { useMemo, useState } from 'react';
import { ArrowRight, Car, MapPin, Package } from 'lucide-react';
import {
  MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
} from '../../services/logisticsLogic';
import type { Pickup, Volunteer } from '../../types/domain';
import { AvailabilityBadge, PriorityBadge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

function isVolunteerEligible(volunteer: Volunteer): boolean {
  return (
    volunteer.availability === 'Available' &&
    volunteer.activeAssignments < MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER
  );
}

export function ClaimPickupModal({
  pickup,
  volunteers,
  onClose,
  onConfirm,
}: {
  pickup: Pickup | null;
  volunteers: Volunteer[];
  onClose: () => void;
  onConfirm: (pickupId: string, volunteerId: string) => void;
}) {
  const sortedVolunteers = useMemo(() => {
    const rank = (v: Volunteer) =>
      v.availability === 'Available'
        ? 0
        : v.availability === 'On Delivery'
          ? 1
          : 2;
    return [...volunteers].sort((a, b) => {
      const r = rank(a) - rank(b);
      if (r !== 0) return r;
      return a.activeAssignments - b.activeAssignments;
    });
  }, [volunteers]);

  const [manualSelectedId, setManualSelectedId] = useState<string>('');

  const defaultSelectedId =
    sortedVolunteers.find((v) => isVolunteerEligible(v))?.id ?? '';

  const selectedId =
    manualSelectedId &&
    sortedVolunteers.some(
      (v) => v.id === manualSelectedId && isVolunteerEligible(v),
    )
      ? manualSelectedId
      : defaultSelectedId;

  const handleClose = () => {
    setManualSelectedId('');
    onClose();
  };

  if (!pickup) return null;

  return (
    <Modal
      open={Boolean(pickup)}
      onClose={handleClose}
      title={`Claim Pickup ${pickup.code}`}
      description="Assign a volunteer to take ownership of this supply run."
    >
      <div className="space-y-4">
        {/* Route summary */}
        <div className="rounded-lg border border-linen-300 bg-linen-50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-forest-800">
                {pickup.code}
              </span>
              <PriorityBadge priority={pickup.priority} />
            </div>
            <span className="text-xs text-ink-500">
              {pickup.scheduledWindow}
            </span>
          </div>

          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-500 uppercase">
                <MapPin className="h-3 w-3 text-forest-700" />
                Pickup
              </div>
              <div className="truncate text-sm font-medium text-ink-900">
                {pickup.pickupLocation}
              </div>
            </div>
            <ArrowRight className="hidden h-4 w-4 shrink-0 text-ink-400 sm:block" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-500 uppercase">
                <MapPin className="h-3 w-3 text-amber-alert-600" />
                Shelter
              </div>
              <div className="truncate text-sm font-medium text-ink-900">
                {pickup.destinationShelter}
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2 border-t border-linen-200 pt-2.5 text-xs text-ink-700">
            <Package className="h-3.5 w-3.5 text-forest-700" />
            <span className="font-medium tabular-nums">
              {pickup.bundleQuantity} bundles
            </span>
            <span className="text-ink-400">•</span>
            <span className="tabular-nums">
              {pickup.unitCount} {pickup.itemType.toLowerCase()}s total
            </span>
          </div>
        </div>

        {/* Volunteer picker */}
        <div>
          <div className="mb-2 text-xs font-medium text-ink-700">
            Select Volunteer
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {sortedVolunteers.map((volunteer) => {
              const eligible = isVolunteerEligible(volunteer);
              const selected = eligible && selectedId === volunteer.id;
              const disabledReason =
                volunteer.availability !== 'Available'
                  ? volunteer.availability
                  : volunteer.activeAssignments >=
                      MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER
                    ? `Limit reached (${volunteer.activeAssignments}/${MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER})`
                    : null;
              return (
                <button
                  key={volunteer.id}
                  type="button"
                  disabled={!eligible}
                  onClick={() => setManualSelectedId(volunteer.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    !eligible
                      ? 'cursor-not-allowed border-linen-200 bg-linen-100/70 opacity-60'
                      : selected
                        ? 'cursor-pointer border-forest-800 bg-forest-50 ring-1 ring-forest-800/20'
                        : 'cursor-pointer border-linen-300 bg-white hover:bg-linen-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink-900">
                        {volunteer.name}
                      </span>
                      <AvailabilityBadge availability={volunteer.availability} />
                      {disabledReason && (
                        <span className="text-[11px] font-medium text-amber-alert-700">
                          {disabledReason}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-500">
                      <span className="inline-flex items-center gap-1">
                        <Car className="h-3 w-3" />
                        {volunteer.vehicleType}
                      </span>
                      <span>{volunteer.neighborhood}</span>
                      <span className="tabular-nums">
                        {volunteer.activeAssignments}/
                        {MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER} active
                      </span>
                    </div>
                  </div>
                  <div
                    className={`h-4 w-4 shrink-0 rounded-full border-2 ${
                      selected
                        ? 'border-forest-800 bg-forest-800 shadow-[inset_0_0_0_2px_white]'
                        : 'border-linen-400 bg-white'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-linen-200 pt-4">
          <Button variant="secondary" onClick={handleClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!selectedId}
            onClick={() => {
              onConfirm(pickup.id, selectedId);
              handleClose();
            }}
          >
            Confirm Assignment
          </Button>
        </div>
      </div>
    </Modal>
  );
}
