import {
  QueryCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../config/env.js';
import type {
  DashboardSummaryResponse,
  HubInventorySummary,
  PickupStatus,
} from '../types/domain.js';
import { listActivities } from './activityService.js';
import { listInventory } from './inventoryService.js';
import { listShelters } from './shelterService.js';
import { listVolunteers } from './volunteerService.js';

async function countPickupsByStatus(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  status: PickupStatus,
): Promise<number> {
  let count = 0;
  let lastKey: Record<string, unknown> | undefined;

  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.pickupsTableName,
        IndexName: 'GSI-ByStatusPriority',
        KeyConditionExpression: '#status = :status',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':status': status },
        Select: 'COUNT',
        ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
      }),
    );
    count += res.Count ?? 0;
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);

  return count;
}

export async function getDashboardSummary(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  options?: { activityDate?: string },
): Promise<DashboardSummaryResponse> {
  const [
    inventory,
    shelters,
    pendingPickups,
    claimedPickups,
    inTransitPickups,
    completedDeliveries,
    availableVolunteers,
    recentActivityPage,
  ] = await Promise.all([
    listInventory(ddb, env, {}),
    listShelters(ddb, env, {}),
    countPickupsByStatus(ddb, env, 'Pending'),
    countPickupsByStatus(ddb, env, 'Claimed'),
    countPickupsByStatus(ddb, env, 'In Transit'),
    countPickupsByStatus(ddb, env, 'Delivered'),
    listVolunteers(ddb, env, 'Available'),
    listActivities(ddb, env, {
      date: options?.activityDate,
      limit: 10,
    }),
  ]);

  let availableBlankets = 0;
  let availableJackets = 0;
  let reservedBlankets = 0;
  let reservedJackets = 0;

  const hubMap = new Map<string, HubInventorySummary>();
  for (const item of inventory) {
    if (item.itemType === 'Blanket') {
      availableBlankets += item.availableQuantity;
      reservedBlankets += item.reservedQuantity;
    } else {
      availableJackets += item.availableQuantity;
      reservedJackets += item.reservedQuantity;
    }

    const existing = hubMap.get(item.hubId) ?? {
      hubId: item.hubId,
      collectionPointName: item.collectionPointName,
      location: item.location,
      district: item.district,
      blanketsAvailable: 0,
      blanketsReserved: 0,
      jacketsAvailable: 0,
      jacketsReserved: 0,
      totalAvailable: 0,
      totalReserved: 0,
    };

    if (item.itemType === 'Blanket') {
      existing.blanketsAvailable += item.availableQuantity;
      existing.blanketsReserved += item.reservedQuantity;
    } else {
      existing.jacketsAvailable += item.availableQuantity;
      existing.jacketsReserved += item.reservedQuantity;
    }
    existing.totalAvailable =
      existing.blanketsAvailable + existing.jacketsAvailable;
    existing.totalReserved =
      existing.blanketsReserved + existing.jacketsReserved;
    hubMap.set(item.hubId, existing);
  }

  const activeShelters = shelters.filter((s) => s.status !== 'Fulfilled');

  return {
    availableBlankets,
    availableJackets,
    reservedBlankets,
    reservedJackets,
    activeShelterRequests: activeShelters.length,
    criticalShelterRequests: activeShelters.filter(
      (s) => s.priority === 'Critical',
    ).length,
    pendingPickups,
    claimedPickups,
    inTransitPickups,
    completedDeliveries,
    availableVolunteers: availableVolunteers.length,
    hubSummaries: Array.from(hubMap.values()).sort(
      (a, b) => b.totalAvailable - a.totalAvailable,
    ),
    recentActivity: recentActivityPage.items,
  };
}
