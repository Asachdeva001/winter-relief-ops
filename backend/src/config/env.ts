export interface BackendEnvConfig {
  environment: string;
  region: string;
  inventoryTableName: string;
  sheltersTableName: string;
  pickupsTableName: string;
  volunteersTableName: string;
  activitiesTableName: string;
  maxVolunteerActiveAssignments: number;
}

function readRequired(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Environment variable ${name} must be a positive integer.`);
  }
  return parsed;
}

export function loadEnvConfig(): BackendEnvConfig {
  return {
    environment: process.env.ENVIRONMENT?.trim() || 'dev',
    region: process.env.AWS_REGION?.trim() || 'ap-south-1',
    inventoryTableName: readRequired('INVENTORY_TABLE_NAME'),
    sheltersTableName: readRequired('SHELTERS_TABLE_NAME'),
    pickupsTableName: readRequired('PICKUPS_TABLE_NAME'),
    volunteersTableName: readRequired('VOLUNTEERS_TABLE_NAME'),
    activitiesTableName: readRequired('ACTIVITIES_TABLE_NAME'),
    maxVolunteerActiveAssignments: readPositiveInt(
      'MAX_VOLUNTEER_ACTIVE_ASSIGNMENTS',
      2,
    ),
  };
}
