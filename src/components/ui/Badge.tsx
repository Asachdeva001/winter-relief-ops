import type { ReactNode } from 'react';
import type {
  ItemType,
  PickupStatus,
  PriorityLevel,
  ShelterRequestStatus,
  VolunteerAvailability,
} from '../../types/domain';

type BadgeVariant =
  | 'forest'
  | 'neutral'
  | 'orange'
  | 'urgent'
  | 'sage'
  | 'slate'
  | 'muted';

const VARIANT_STYLES: Record<BadgeVariant, string> = {
  forest: 'bg-forest-100 text-forest-800 border-forest-800/15',
  sage: 'bg-[#edf4f0] text-[#2a5c46] border-[#c7dbcf]',
  orange: 'bg-amber-alert-100 text-amber-alert-700 border-amber-alert-200',
  urgent: 'bg-[#fbe8dd] text-[#8f2d08] border-[#ebb79a]',
  slate: 'bg-[#eff1f0] text-[#3d4641] border-[#d3d9d5]',
  neutral: 'bg-linen-200/80 text-ink-700 border-linen-300',
  muted: 'bg-linen-100 text-ink-500 border-linen-300',
};

const DOT_STYLES: Record<BadgeVariant, string> = {
  forest: 'bg-forest-800',
  sage: 'bg-forest-600',
  orange: 'bg-amber-alert-500',
  urgent: 'bg-[#c2410c]',
  slate: 'bg-[#5c6861]',
  neutral: 'bg-ink-500',
  muted: 'bg-ink-400',
};

export function Badge({
  children,
  variant = 'neutral',
  dot = false,
  className = '',
}: {
  children: ReactNode;
  variant?: BadgeVariant;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium tracking-tight ${VARIANT_STYLES[variant]} ${className}`}
    >
      {dot && (
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_STYLES[variant]}`}
        />
      )}
      {children}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: PriorityLevel }) {
  const variant: BadgeVariant =
    priority === 'Critical'
      ? 'urgent'
      : priority === 'High'
        ? 'orange'
        : priority === 'Medium'
          ? 'slate'
          : 'muted';
  return (
    <Badge variant={variant} dot>
      {priority}
    </Badge>
  );
}

export function ItemTypeBadge({ itemType }: { itemType: ItemType }) {
  return (
    <Badge variant={itemType === 'Blanket' ? 'forest' : 'slate'}>
      {itemType}
    </Badge>
  );
}

export function ShelterStatusBadge({
  status,
}: {
  status: ShelterRequestStatus;
}) {
  const variant: BadgeVariant =
    status === 'Fulfilled'
      ? 'forest'
      : status === 'In Transit'
        ? 'sage'
        : status === 'Partially Fulfilled'
          ? 'orange'
          : 'neutral';
  return (
    <Badge variant={variant} dot>
      {status}
    </Badge>
  );
}

export function PickupStatusBadge({ status }: { status: PickupStatus }) {
  const variant: BadgeVariant =
    status === 'Delivered'
      ? 'forest'
      : status === 'In Transit'
        ? 'sage'
        : status === 'Claimed'
          ? 'slate'
          : status === 'Pending'
            ? 'orange'
            : 'muted';
  return (
    <Badge variant={variant} dot>
      {status}
    </Badge>
  );
}

export function AvailabilityBadge({
  availability,
}: {
  availability: VolunteerAvailability;
}) {
  const variant: BadgeVariant =
    availability === 'Available'
      ? 'forest'
      : availability === 'On Delivery'
        ? 'orange'
        : 'muted';
  return (
    <Badge variant={variant} dot>
      {availability}
    </Badge>
  );
}
