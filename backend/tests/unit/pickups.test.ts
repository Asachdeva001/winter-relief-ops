import { describe, expect, it } from 'vitest';
import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../../src/config/env.js';
import { AppError } from '../../src/lib/errors.js';
import { claimPickup, createPickup } from '../../src/services/pickupService.js';
import type {
  ActivityRecord,
  InventoryRecord,
  PickupMetaRecord,
  ShelterRecord,
  VolunteerRecord,
} from '../../src/types/domain.js';

const ENV: BackendEnvConfig = {
  environment: 'test',
  region: 'ap-south-1',
  inventoryTableName: 'BlanketRunInventory-test',
  sheltersTableName: 'BlanketRunShelters-test',
  pickupsTableName: 'BlanketRunPickups-test',
  volunteersTableName: 'BlanketRunVolunteers-test',
  activitiesTableName: 'BlanketRunActivities-test',
  maxVolunteerActiveAssignments: 2,
};

const FIXED_NOW = '2026-12-19T18:00:00.000Z';

type AnyRecord = Record<string, unknown>;

function keyFor(table: string, key: AnyRecord): string {
  if (table === ENV.inventoryTableName) {
    return `${String(key.hubId)}::${String(key.itemType)}`;
  }
  if (table === ENV.sheltersTableName) {
    return String(key.shelterId);
  }
  if (table === ENV.pickupsTableName) {
    return `${String(key.pickupId)}::${String(key.recordKey)}`;
  }
  if (table === ENV.volunteersTableName) {
    return String(key.volunteerId);
  }
  if (table === ENV.activitiesTableName) {
    return `${String(key.activityPartition)}::${String(key.activitySortKey)}`;
  }
  throw new Error(`Unknown table: ${table}`);
}

class InMemoryDynamoMock {
  tables = new Map<string, Map<string, AnyRecord>>([
    [ENV.inventoryTableName, new Map()],
    [ENV.sheltersTableName, new Map()],
    [ENV.pickupsTableName, new Map()],
    [ENV.volunteersTableName, new Map()],
    [ENV.activitiesTableName, new Map()],
  ]);

  failTransactionAtIndex: number | null = null;
  lastTransactItems: unknown[] = [];

  putSeed(table: string, item: AnyRecord) {
    this.tables.get(table)!.set(keyFor(table, item), structuredClone(item));
  }

  getItem(table: string, key: AnyRecord): AnyRecord | undefined {
    const found = this.tables.get(table)!.get(keyFor(table, key));
    return found ? structuredClone(found) : undefined;
  }

  listTable(table: string): AnyRecord[] {
    return Array.from(this.tables.get(table)!.values()).map((i) =>
      structuredClone(i),
    );
  }

  asClient(): DynamoDBDocumentClient {
    return {
      send: async (command: unknown) => {
        if (command instanceof GetCommand) {
          const table = command.input.TableName!;
          const item = this.getItem(table, command.input.Key as AnyRecord);
          return { Item: item };
        }

        if (command instanceof QueryCommand) {
          const table = command.input.TableName!;
          if (
            table === ENV.inventoryTableName &&
            command.input.IndexName === 'GSI-ByInventoryId'
          ) {
            const targetId = command.input.ExpressionAttributeValues?.[
              ':inventoryId'
            ] as string;
            const match = this.listTable(table).find(
              (item) => item.inventoryId === targetId,
            );
            return { Items: match ? [match] : [] };
          }
          throw new Error(`Unsupported query: ${table}/${command.input.IndexName}`);
        }

        if (command instanceof UpdateCommand) {
          const table = command.input.TableName!;
          const key = command.input.Key as AnyRecord;
          const k = keyFor(table, key);
          if (
            table === ENV.pickupsTableName &&
            key.pickupId === 'COUNTER#PICKUP'
          ) {
            const current = this.tables.get(table)!.get(k);
            const nextSeq = current ? Number(current.seq) + 1 : 2045;
            this.tables.get(table)!.set(k, { ...key, seq: nextSeq });
            return { Attributes: { seq: nextSeq } };
          }
          throw new Error(`Unsupported UpdateCommand: ${table}`);
        }

        if (command instanceof TransactWriteCommand) {
          const items = command.input.TransactItems ?? [];
          this.lastTransactItems = items;

          // Evaluate ALL conditions against a cloned staging snapshot first (all-or-nothing).
          const staged = new Map<string, Map<string, AnyRecord>>();
          for (const [name, map] of this.tables.entries()) {
            const copy = new Map<string, AnyRecord>();
            for (const [k, v] of map.entries()) copy.set(k, structuredClone(v));
            staged.set(name, copy);
          }

          const reasons = items.map(() => ({ Code: 'None' }));
          let canceled = false;

          if (this.failTransactionAtIndex !== null) {
            reasons[this.failTransactionAtIndex] = {
              Code: 'ConditionalCheckFailed',
            };
            canceled = true;
          } else {
            for (let idx = 0; idx < items.length; idx++) {
              const entry = items[idx]!;
              if (entry.Put) {
                const table = entry.Put.TableName!;
                const item = entry.Put.Item as AnyRecord;
                const k = keyFor(table, item);
                const exists = staged.get(table)!.has(k);
                if (
                  entry.Put.ConditionExpression?.includes(
                    'attribute_not_exists',
                  ) &&
                  exists
                ) {
                  reasons[idx] = { Code: 'ConditionalCheckFailed' };
                  canceled = true;
                  continue;
                }
                staged.get(table)!.set(k, structuredClone(item));
              }

              if (entry.Update) {
                const table = entry.Update.TableName!;
                const key = entry.Update.Key as AnyRecord;
                const k = keyFor(table, key);
                const current = staged.get(table)!.get(k);
                const values = (entry.Update.ExpressionAttributeValues ??
                  {}) as Record<string, unknown>;
                const names = (entry.Update.ExpressionAttributeNames ??
                  {}) as Record<string, string>;
                const cond = entry.Update.ConditionExpression ?? '';

                if (!current) {
                  reasons[idx] = { Code: 'ConditionalCheckFailed' };
                  canceled = true;
                  continue;
                }

                if (
                  table === ENV.inventoryTableName &&
                  cond.includes('availableQuantity >= :units')
                ) {
                  const units = Number(values[':units']);
                  const expectedVer = Number(values[':expectedVersion']);
                  if (
                    Number(current.availableQuantity) < units ||
                    Number(current.version) !== expectedVer
                  ) {
                    reasons[idx] = { Code: 'ConditionalCheckFailed' };
                    canceled = true;
                    continue;
                  }
                  current.availableQuantity =
                    Number(current.availableQuantity) - units;
                  current.reservedQuantity =
                    Number(current.reservedQuantity) + units;
                  current.updatedAt = values[':now'];
                  current.version = Number(current.version) + 1;
                } else if (
                  table === ENV.sheltersTableName &&
                  cond.includes('#outstanding >= :units')
                ) {
                  const outstandingKey = names['#outstanding']!;
                  const allocatedKey = names['#allocated']!;
                  const units = Number(values[':units']);
                  const expectedVer = Number(values[':expectedVersion']);
                  if (
                    current.status === values[':fulfilled'] ||
                    Number(current[outstandingKey]) < units ||
                    Number(current.version) !== expectedVer
                  ) {
                    reasons[idx] = { Code: 'ConditionalCheckFailed' };
                    canceled = true;
                    continue;
                  }
                  current[allocatedKey] = Number(current[allocatedKey]) + units;
                  current[outstandingKey] =
                    Number(current[outstandingKey]) - units;
                  current.updatedAt = values[':now'];
                  current.version = Number(current.version) + 1;
                } else if (
                  table === ENV.pickupsTableName &&
                  cond.includes('attribute_not_exists(assignedVolunteerId)')
                ) {
                  const expectedVer = Number(values[':expectedVersion']);
                  if (
                    current.status !== values[':pending'] ||
                    current.assignedVolunteerId !== undefined ||
                    Number(current.version) !== expectedVer
                  ) {
                    reasons[idx] = { Code: 'ConditionalCheckFailed' };
                    canceled = true;
                    continue;
                  }
                  current.status = values[':claimed'];
                  current.assignedVolunteerId = values[':volId'];
                  current.assignedVolunteerName = values[':volName'];
                  current.volunteerSortKey = values[':volSk'];
                  current.updatedAt = values[':now'];
                  current.version = Number(current.version) + 1;
                } else if (
                  table === ENV.volunteersTableName &&
                  cond.includes('availability = :available')
                ) {
                  const expectedActive = Number(values[':expectedActive']);
                  const maxAllowed = Number(values[':maxAllowed']);
                  const expectedVer = Number(values[':expectedVersion']);
                  if (
                    current.availability !== values[':available'] ||
                    Number(current.activeAssignments) >= maxAllowed ||
                    Number(current.activeAssignments) !== expectedActive ||
                    Number(current.version) !== expectedVer
                  ) {
                    reasons[idx] = { Code: 'ConditionalCheckFailed' };
                    canceled = true;
                    continue;
                  }
                  current.activeAssignments =
                    Number(current.activeAssignments) + 1;
                  current.workloadSortKey = values[':nextWorkloadSk'];
                  current.lastActive = values[':now'];
                  current.updatedAt = values[':now'];
                  current.version = Number(current.version) + 1;
                }
              }
            }
          }

          if (canceled) {
            const error = new Error('Transaction canceled') as Error & {
              name: string;
              CancellationReasons: Array<{ Code: string }>;
            };
            error.name = 'TransactionCanceledException';
            error.CancellationReasons = reasons;
            throw error;
          }

          this.tables = staged;
          return {};
        }

        throw new Error(`Unsupported command: ${String(command)}`);
      },
    } as unknown as DynamoDBDocumentClient;
  }
}

function seedBaseline(mock: InMemoryDynamoMock) {
  const inventory: InventoryRecord = {
    hubId: 'hub-st-mark',
    itemType: 'Blanket',
    inventoryId: 'inv-01',
    hubItemKey: 'hub-st-mark#Blanket',
    collectionPointName: 'St. Mark Community Hall',
    location: '412 Cedar Ave, Downtown',
    district: 'Central',
    availableQuantity: 100,
    reservedQuantity: 0,
    contactName: 'Hannah Patel',
    version: 1,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
  };
  const shelter: ShelterRecord = {
    shelterId: 'shl-01',
    shelterName: 'Mercy Haven Night Shelter',
    location: '214 Foundry St, Central',
    district: 'Central',
    requiredBlankets: 60,
    requiredJackets: 30,
    allocatedBlankets: 0,
    allocatedJackets: 0,
    fulfilledBlankets: 0,
    fulfilledJackets: 0,
    outstandingBlankets: 60,
    outstandingJackets: 30,
    priority: 'Critical',
    status: 'Open',
    prioritySortKey: '0#2026-12-19T20:00:00.000Z#shl-01',
    capacityGuests: 165,
    contactPerson: 'Miriam Alvarez',
    version: 1,
    requestedAt: FIXED_NOW,
    neededBy: '2026-12-19T20:00:00.000Z',
    updatedAt: FIXED_NOW,
  };
  const volAvailable: VolunteerRecord = {
    volunteerId: 'vol-01',
    name: 'Elena Rostova',
    email: 'elena@blanketrun.org',
    phone: '(555) 782-1190',
    neighborhood: 'East Harbor',
    vehicleType: 'Hatchback',
    availability: 'Available',
    workloadSortKey: '0000#vol-01',
    activeAssignments: 0,
    maxActiveAssignments: 2,
    completedDeliveries: 19,
    version: 1,
    createdAt: FIXED_NOW,
    lastActive: FIXED_NOW,
    updatedAt: FIXED_NOW,
  };
  const volOffDuty: VolunteerRecord = {
    ...volAvailable,
    volunteerId: 'vol-02',
    name: 'Lucas Meyer',
    availability: 'Off Duty',
    workloadSortKey: '0000#vol-02',
  };
  const volOnDelivery: VolunteerRecord = {
    ...volAvailable,
    volunteerId: 'vol-03',
    name: 'Marcus Bennett',
    availability: 'On Delivery',
    activeAssignments: 1,
    workloadSortKey: '0001#vol-03',
  };
  const volAtLimit: VolunteerRecord = {
    ...volAvailable,
    volunteerId: 'vol-04',
    name: 'Daniel Cho',
    availability: 'Available',
    activeAssignments: 2,
    workloadSortKey: '0002#vol-04',
  };

  mock.putSeed(ENV.inventoryTableName, inventory as unknown as AnyRecord);
  mock.putSeed(ENV.sheltersTableName, shelter as unknown as AnyRecord);
  mock.putSeed(ENV.volunteersTableName, volAvailable as unknown as AnyRecord);
  mock.putSeed(ENV.volunteersTableName, volOffDuty as unknown as AnyRecord);
  mock.putSeed(ENV.volunteersTableName, volOnDelivery as unknown as AnyRecord);
  mock.putSeed(ENV.volunteersTableName, volAtLimit as unknown as AnyRecord);
}

describe('Phase 2B — Pickup Creation (unit)', () => {
  it('creates a Pending pickup, reserves inventory, updates shelter allocation/outstanding, and logs an activity atomically', async () => {
    const mock = new InMemoryDynamoMock();
    seedBaseline(mock);

    const result = await createPickup(
      mock.asClient(),
      ENV,
      {
        inventoryId: 'inv-01',
        shelterId: 'shl-01',
        itemType: 'Blanket',
        bundleQuantity: 3,
        unitCount: 30,
        priority: 'Critical',
        scheduledWindow: 'Today, 18:30 – 19:30',
        idempotencyKey: 'idem-create-0001',
      },
      { timestamp: FIXED_NOW },
    );

    expect(result.replayed).toBe(false);
    expect(result.pickup.status).toBe('Pending');
    expect(result.pickup.code).toBe('BR-2045');

    const inv = mock.getItem(ENV.inventoryTableName, {
      hubId: 'hub-st-mark',
      itemType: 'Blanket',
    }) as unknown as InventoryRecord;
    expect(inv.availableQuantity).toBe(70);
    expect(inv.reservedQuantity).toBe(30);
    expect(inv.version).toBe(2);

    const shelter = mock.getItem(ENV.sheltersTableName, {
      shelterId: 'shl-01',
    }) as unknown as ShelterRecord;
    expect(shelter.allocatedBlankets).toBe(30);
    expect(shelter.outstandingBlankets).toBe(30);
    expect(shelter.version).toBe(2);

    const activities = mock.listTable(
      ENV.activitiesTableName,
    ) as unknown as ActivityRecord[];
    expect(activities).toHaveLength(1);
    expect(activities[0]!.type).toBe('pickup_created');
    expect(activities[0]!.entityKey).toBe(`PICKUP#${result.pickup.pickupId}`);
  });

  it('rejects insufficient inventory without mutating shelter or activity tables', async () => {
    const mock = new InMemoryDynamoMock();
    seedBaseline(mock);
    const inv = mock.getItem(ENV.inventoryTableName, {
      hubId: 'hub-st-mark',
      itemType: 'Blanket',
    }) as unknown as InventoryRecord;
    inv.availableQuantity = 10;
    mock.putSeed(ENV.inventoryTableName, inv as unknown as AnyRecord);

    await expect(
      createPickup(mock.asClient(), ENV, {
        inventoryId: 'inv-01',
        shelterId: 'shl-01',
        bundleQuantity: 2,
        unitCount: 20,
        priority: 'Critical',
        scheduledWindow: 'Today',
        idempotencyKey: 'idem-low-stock-1',
      }),
    ).rejects.toMatchObject({
      code: 'INSUFFICIENT_INVENTORY',
      statusCode: 409,
    });

    const shelter = mock.getItem(ENV.sheltersTableName, {
      shelterId: 'shl-01',
    }) as unknown as ShelterRecord;
    expect(shelter.allocatedBlankets).toBe(0);
    expect(shelter.outstandingBlankets).toBe(60);
    expect(mock.listTable(ENV.activitiesTableName)).toHaveLength(0);
  });

  it('rejects insufficient shelter demand without mutating inventory or activity tables', async () => {
    const mock = new InMemoryDynamoMock();
    seedBaseline(mock);

    await expect(
      createPickup(mock.asClient(), ENV, {
        inventoryId: 'inv-01',
        shelterId: 'shl-01',
        bundleQuantity: 7,
        unitCount: 70, // shelter only needs 60
        priority: 'Critical',
        scheduledWindow: 'Today',
        idempotencyKey: 'idem-low-demand-1',
      }),
    ).rejects.toMatchObject({
      code: 'INSUFFICIENT_DEMAND',
      statusCode: 409,
    });

    const inv = mock.getItem(ENV.inventoryTableName, {
      hubId: 'hub-st-mark',
      itemType: 'Blanket',
    }) as unknown as InventoryRecord;
    expect(inv.availableQuantity).toBe(100);
    expect(inv.reservedQuantity).toBe(0);
    expect(mock.listTable(ENV.activitiesTableName)).toHaveLength(0);
  });

  it('replays identical duplicate idempotency key without double-reserving stock, and rejects payload mismatch', async () => {
    const mock = new InMemoryDynamoMock();
    seedBaseline(mock);

    const payload = {
      inventoryId: 'inv-01',
      shelterId: 'shl-01',
      bundleQuantity: 2,
      unitCount: 20,
      priority: 'High' as const,
      scheduledWindow: 'Today, 19:00 – 20:00',
      idempotencyKey: 'idem-retry-0001',
    };

    const first = await createPickup(mock.asClient(), ENV, payload, {
      timestamp: FIXED_NOW,
    });
    const replay = await createPickup(mock.asClient(), ENV, payload, {
      timestamp: FIXED_NOW,
    });

    expect(replay.replayed).toBe(true);
    expect(replay.pickup.pickupId).toBe(first.pickup.pickupId);

    const inv = mock.getItem(ENV.inventoryTableName, {
      hubId: 'hub-st-mark',
      itemType: 'Blanket',
    }) as unknown as InventoryRecord;
    expect(inv.availableQuantity).toBe(80);
    expect(inv.reservedQuantity).toBe(20);
    expect(mock.listTable(ENV.activitiesTableName)).toHaveLength(1);

    await expect(
      createPickup(mock.asClient(), ENV, { ...payload, unitCount: 25 }),
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
  });

  it('preserves inventory and shelter consistency when the DynamoDB transaction cancels', async () => {
    const mock = new InMemoryDynamoMock();
    seedBaseline(mock);
    mock.failTransactionAtIndex = 1; // simulate concurrent shelter conditional failure

    await expect(
      createPickup(mock.asClient(), ENV, {
        inventoryId: 'inv-01',
        shelterId: 'shl-01',
        bundleQuantity: 2,
        unitCount: 20,
        priority: 'High',
        scheduledWindow: 'Today',
        idempotencyKey: 'idem-tx-abort-01',
      }),
    ).rejects.toMatchObject({
      code: 'INSUFFICIENT_DEMAND',
      statusCode: 409,
    });

    const inv = mock.getItem(ENV.inventoryTableName, {
      hubId: 'hub-st-mark',
      itemType: 'Blanket',
    }) as unknown as InventoryRecord;
    const shelter = mock.getItem(ENV.sheltersTableName, {
      shelterId: 'shl-01',
    }) as unknown as ShelterRecord;
    expect(inv.availableQuantity).toBe(100);
    expect(inv.reservedQuantity).toBe(0);
    expect(shelter.allocatedBlankets).toBe(0);
    expect(shelter.outstandingBlankets).toBe(60);
    expect(mock.listTable(ENV.activitiesTableName)).toHaveLength(0);
  });
});

describe('Phase 2B — Pickup Claiming & Volunteer State (unit)', () => {
  async function createSeedPickup(mock: InMemoryDynamoMock): Promise<PickupMetaRecord> {
    seedBaseline(mock);
    const { pickup } = await createPickup(
      mock.asClient(),
      ENV,
      {
        inventoryId: 'inv-01',
        shelterId: 'shl-01',
        bundleQuantity: 2,
        unitCount: 20,
        priority: 'Critical',
        scheduledWindow: 'Today, 18:30 – 19:30',
        idempotencyKey: 'idem-seed-claim-1',
      },
      { timestamp: FIXED_NOW },
    );
    return pickup;
  }

  it('claims a Pending pickup, increments workload, logs audit event, and keeps volunteer Available (Decision A)', async () => {
    const mock = new InMemoryDynamoMock();
    const pickup = await createSeedPickup(mock);

    const { pickup: claimed } = await claimPickup(
      mock.asClient(),
      ENV,
      pickup.pickupId,
      { volunteerId: 'vol-01' },
      { timestamp: FIXED_NOW },
    );

    expect(claimed.status).toBe('Claimed');
    expect(claimed.assignedVolunteerId).toBe('vol-01');
    expect(claimed.version).toBe(2);

    const vol = mock.getItem(ENV.volunteersTableName, {
      volunteerId: 'vol-01',
    }) as unknown as VolunteerRecord;
    expect(vol.availability).toBe('Available'); // NOT auto-flipped to On Delivery
    expect(vol.activeAssignments).toBe(1);
    expect(vol.workloadSortKey).toBe('0001#vol-01');

    const activities = mock.listTable(ENV.activitiesTableName);
    expect(activities).toHaveLength(2);
  });

  it('rejects Off Duty, On Delivery, and at-limit volunteers', async () => {
    const mock = new InMemoryDynamoMock();
    const pickup = await createSeedPickup(mock);

    await expect(
      claimPickup(mock.asClient(), ENV, pickup.pickupId, {
        volunteerId: 'vol-02', // Off Duty
      }),
    ).rejects.toMatchObject({
      code: 'VOLUNTEER_UNAVAILABLE',
      statusCode: 409,
    });

    await expect(
      claimPickup(mock.asClient(), ENV, pickup.pickupId, {
        volunteerId: 'vol-03', // On Delivery
      }),
    ).rejects.toMatchObject({
      code: 'VOLUNTEER_UNAVAILABLE',
      statusCode: 409,
    });

    await expect(
      claimPickup(mock.asClient(), ENV, pickup.pickupId, {
        volunteerId: 'vol-04', // activeAssignments: 2 (at max)
      }),
    ).rejects.toMatchObject({
      code: 'ASSIGNMENT_LIMIT_EXCEEDED',
      statusCode: 409,
    });

    const unchangedVol2 = mock.getItem(ENV.volunteersTableName, {
      volunteerId: 'vol-02',
    }) as unknown as VolunteerRecord;
    expect(unchangedVol2.availability).toBe('Off Duty');
  });

  it('returns HTTP 409 AppError when a conditional check fails during claiming', async () => {
    const mock = new InMemoryDynamoMock();
    const pickup = await createSeedPickup(mock);
    mock.failTransactionAtIndex = 0;

    try {
      await claimPickup(mock.asClient(), ENV, pickup.pickupId, {
        volunteerId: 'vol-01',
      });
      expect.unreachable('Expected conflict error');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(409);
      expect((err as AppError).code).toBe('CONFLICT');
    }

    // Volunteer workload must remain untouched after aborted transaction.
    const vol = mock.getItem(ENV.volunteersTableName, {
      volunteerId: 'vol-01',
    }) as unknown as VolunteerRecord;
    expect(vol.activeAssignments).toBe(0);
  });
});
