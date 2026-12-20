import { useState, type FormEvent } from 'react';
import { LogOut, UserCheck } from 'lucide-react';
import { Button } from '../components/ui/Button';
import type { OnboardVolunteerPayload } from '../services/api/types';

const VEHICLES: OnboardVolunteerPayload['vehicleType'][] = [
  'Sedan',
  'Hatchback',
  'SUV',
  'Cargo Van',
];

const inputClasses =
  'h-9 w-full rounded-lg border border-linen-300 bg-linen-50 px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-forest-800 focus:bg-white focus:outline-none';
const labelClasses = 'mb-1 block text-xs font-medium text-ink-700';

export function VolunteerOnboardingPage({
  email,
  onSubmit,
  onSignOut,
  submitting,
  errorMessage,
}: {
  email: string;
  onSubmit: (payload: OnboardVolunteerPayload) => Promise<void>;
  onSignOut: () => void;
  submitting: boolean;
  errorMessage: string | null;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [vehicleType, setVehicleType] =
    useState<OnboardVolunteerPayload['vehicleType']>('SUV');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await onSubmit({
      name: name.trim(),
      phone: phone.trim(),
      neighborhood: neighborhood.trim(),
      vehicleType,
    });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-linen-100 px-4 py-12 text-ink-900">
      <div className="w-full max-w-lg rounded-2xl border border-linen-300 bg-white p-8 shadow-[0_6px_24px_rgba(19,38,30,0.06)]">
        <div className="flex items-start justify-between gap-4 border-b border-linen-200 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-forest-100 text-forest-800">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-ink-900">
                Complete Volunteer Profile
              </h1>
              <p className="text-xs text-ink-500">
                Verified email: <span className="font-medium">{email}</span>
              </p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={onSignOut}>
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <p className="text-xs leading-relaxed text-ink-500">
            Your account starts in <strong>Off Duty</strong> status with zero
            active runs. Switch to <strong>Available</strong> once you are ready
            to claim blanket or jacket pickups.
          </p>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-lg border border-amber-alert-200 bg-amber-alert-50 px-3 py-2 text-xs font-medium text-amber-alert-700"
            >
              {errorMessage}
            </div>
          )}

          <div>
            <label htmlFor="onboard-name" className={labelClasses}>
              Full Name
            </label>
            <input
              id="onboard-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Maya Rao"
              className={inputClasses}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="onboard-phone" className={labelClasses}>
                Phone Number
              </label>
              <input
                id="onboard-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(555) 234-5678"
                className={inputClasses}
              />
            </div>
            <div>
              <label htmlFor="onboard-vehicle" className={labelClasses}>
                Vehicle Type
              </label>
              <select
                id="onboard-vehicle"
                value={vehicleType}
                onChange={(e) =>
                  setVehicleType(
                    e.target.value as OnboardVolunteerPayload['vehicleType'],
                  )
                }
                className={inputClasses}
              >
                {VEHICLES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="onboard-neighborhood" className={labelClasses}>
              Primary Neighborhood / District
            </label>
            <input
              id="onboard-neighborhood"
              type="text"
              required
              value={neighborhood}
              onChange={(e) => setNeighborhood(e.target.value)}
              placeholder="e.g., Central, Northside, East Harbor"
              className={inputClasses}
            />
          </div>

          <div className="flex justify-end border-t border-linen-200 pt-4">
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? 'Saving profile...' : 'Finish onboarding'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
