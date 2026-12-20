import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, extractTraceId } from '../../src/lib/logger.js';

describe('Phase 3.3 — Logger Trace Correlation & Redaction', () => {
  it('extracts only the Root X-Ray trace ID safely', () => {
    expect(
      extractTraceId('Root=1-67654abc-1234567890abcdef12345678;Parent=abc;Sampled=1'),
    ).toBe('1-67654abc-1234567890abcdef12345678');
    expect(extractTraceId('Parent=abc;Sampled=0')).toBeUndefined();
    expect(extractTraceId(undefined)).toBeUndefined();
  });

  it('includes traceId and redacts sensitive fields including PII & tokens', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const logger = createLogger({
        service: 'obs-test',
        requestId: 'req-123',
        traceId: '1-67654abc-deadbeef',
      });
      logger.info('Audit event', {
        email: 'user@example.org',
        phone: '9999999999',
        cognitoSub: 'sub-secret',
        idToken: 'eyJ.secret.token',
        accessToken: 'eyJ.access',
        refreshToken: 'eyJ.refresh',
        authorization: 'Bearer secret',
        cookie: 'session=abc',
        password: 'Password!1',
        safeField: 'BR-2045',
      });

      expect(spy).toHaveBeenCalledOnce();
      const entry = JSON.parse(String(spy.mock.calls[0]?.[0])) as {
        requestId: string;
        traceId: string;
        meta: Record<string, unknown>;
      };
      expect(entry.requestId).toBe('req-123');
      expect(entry.traceId).toBe('1-67654abc-deadbeef');
      expect(entry.meta.email).toBe('[REDACTED]');
      expect(entry.meta.phone).toBe('[REDACTED]');
      expect(entry.meta.cognitoSub).toBe('[REDACTED]');
      expect(entry.meta.idToken).toBe('[REDACTED]');
      expect(entry.meta.accessToken).toBe('[REDACTED]');
      expect(entry.meta.refreshToken).toBe('[REDACTED]');
      expect(entry.meta.authorization).toBe('[REDACTED]');
      expect(entry.meta.cookie).toBe('[REDACTED]');
      expect(entry.meta.password).toBe('[REDACTED]');
      expect(entry.meta.safeField).toBe('BR-2045');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Phase 3.3 — Observability Template Hygiene', () => {
  it('defines dashboard JSON cleanly, excludes sensitive fields from access logs, and has no hardcoded emails', () => {
    const templatePath = resolve(process.cwd(), 'template.yaml');
    const budgetPath = resolve(process.cwd(), 'monitoring/budget-template.yaml');
    const template = readFileSync(templatePath, 'utf8');
    const budget = readFileSync(budgetPath, 'utf8');

    // Extract DashboardBody JSON block and verify strict JSON syntax + <= 50 metrics
    const match = template.match(/DashboardBody:\s*!Sub \|\r?\n([\s\S]*?)\r?\n\s*Outputs:/);
    expect(match?.[1]).toBeTruthy();
    const rawJson = match![1]!
      .split(/\r?\n/)
      .map((line) => line.replace(/^ {8}/, ''))
      .join('\n');
    const parsed = JSON.parse(rawJson) as {
      widgets: Array<{
        type: string;
        properties: { stat?: string; metrics?: unknown[][] };
      }>;
    };
    expect(parsed.widgets.length).toBeGreaterThanOrEqual(8);

    const uniqMetrics = new Set<string>();
    const uniqBase = new Set<string>();
    let totalMetricRefs = 0;
    const seenMetricNames = new Set<string>();

    for (const w of parsed.widgets) {
      if (w.type !== 'metric' || !w.properties.metrics) continue;
      let curNs = '';
      let curMet = '';
      let curDims: unknown[] = [];
      for (const arr of w.properties.metrics) {
        if (arr.length === 1 && typeof arr[0] === 'object' && arr[0] !== null && 'expression' in arr[0]) {
          continue;
        }
        const last = arr[arr.length - 1];
        const opts = typeof last === 'object' && last !== null ? (last as { stat?: string }) : null;
        const vals = opts ? arr.slice(0, -1) : arr;
        let resolved: unknown[];
        if (vals[0] === '...') {
          resolved = [curNs, curMet, ...curDims];
        } else {
          resolved = vals.map((v, idx) => {
            if (v === '.') {
              if (idx === 0) return curNs;
              if (idx === 1) return curMet;
              return curDims[idx - 2];
            }
            return v;
          });
          curNs = String(resolved[0]);
          curMet = String(resolved[1]);
          curDims = resolved.slice(2);
        }
        const stat = opts?.stat ?? w.properties.stat ?? 'Average';
        seenMetricNames.add(`${resolved[0]}:${resolved[1]}`);
        uniqMetrics.add(JSON.stringify([resolved[0], resolved[1], resolved.slice(2), stat]));
        uniqBase.add(JSON.stringify([resolved[0], resolved[1], resolved.slice(2)]));
        totalMetricRefs++;
      }
    }

    // AWS free-tier dashboard limit: <= 50 metrics per dashboard
    expect(totalMetricRefs).toBeLessThanOrEqual(50);
    expect(uniqMetrics.size).toBeLessThanOrEqual(50);
    expect(uniqBase.size).toBeLessThanOrEqual(50);

    // Required operational metrics remain present
    for (const req of [
      'AWS/ApiGateway:Count',
      'AWS/ApiGateway:4xx',
      'AWS/ApiGateway:5xx',
      'AWS/ApiGateway:Latency',
      'AWS/ApiGateway:IntegrationLatency',
      'AWS/Lambda:Invocations',
      'AWS/Lambda:Errors',
      'AWS/Lambda:Throttles',
      'AWS/Lambda:Duration',
      'AWS/DynamoDB:ConsumedReadCapacityUnits',
      'AWS/DynamoDB:ConsumedWriteCapacityUnits',
      'AWS/DynamoDB:ReadThrottleEvents',
      'AWS/DynamoDB:WriteThrottleEvents',
      'AWS/DynamoDB:SystemErrors',
    ]) {
      expect(seenMetricNames.has(req)).toBe(true);
    }

    // Verify CloudWatch alarms use <= 10 underlying standard-resolution metrics
    // and every alarm routes to !Ref AlertsTopic
    const alarmBlocks = template.match(/  [A-Za-z0-9]+Alarm:\r?\n[\s\S]*?(?=\r?\n  [A-Za-z0-9]+:|\r?\nOutputs:)/g) ?? [];
    expect(alarmBlocks.length).toBe(8);
    let underlyingAlarmMetrics = 0;
    for (const block of alarmBlocks) {
      expect(block).toContain('AlarmActions:\n        - !Ref AlertsTopic'.replace(/\n/g, block.includes('\r\n') ? '\r\n' : '\n'));
      expect(block).toContain('Period: 300');
      const count = (block.match(/MetricName:/g) ?? []).length;
      underlyingAlarmMetrics += count;
    }
    expect(underlyingAlarmMetrics).toBeLessThanOrEqual(10);

    // Ensure API Gateway access log format excludes sensitive headers/tokens/PII
    const logFormatMatch = template.match(/AccessLogSettings:\r?\n[\s\S]*?Format:\s*'([^']+)'/);
    expect(logFormatMatch?.[1]).toBeTruthy();
    const fmt = JSON.parse(logFormatMatch![1]!) as Record<string, string>;
    expect(fmt.requestId).toBe('$context.requestId');
    expect(fmt.routeKey).toBe('$context.routeKey');
    const serialized = logFormatMatch![1]!.toLowerCase();
    expect(serialized).not.toContain('authorization');
    expect(serialized).not.toContain('cookie');
    expect(serialized).not.toContain('sourceip');
    expect(serialized).not.toContain('useragent');
    expect(serialized).not.toContain('email');
    expect(serialized).not.toContain('body');
    expect(serialized).not.toContain('integrationerrormessage');

    // CloudWatch alarms cannot publish to alias/aws/sns-encrypted SNS topics
    expect(template).not.toContain('alias/aws/sns');

    // No hardcoded email addresses in either template; budget remains $5/month
    expect(template).not.toMatch(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    expect(budget).not.toMatch(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    expect(budget).toContain('AWS::Budgets::Budget');
    expect(budget).toContain('NoEcho: true');
    expect(budget).toMatch(/MonthlyLimitUsd:\r?\n\s+Type: Number\r?\n\s+Default: 5/);
  });
});
