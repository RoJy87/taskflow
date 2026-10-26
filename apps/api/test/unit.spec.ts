import { describe, expect, it } from 'vitest';
import { parseQuery } from '../src/search/query-parser';
import { can, permissionsFor } from '@taskflow/shared';
import { passwordProblem, hashPassword, verifyPassword } from '../src/auth/password.util';
import { assertDeliverableUrl, isPrivateIp } from '../src/webhooks/webhook-url.util';

describe('query parser', () => {
  it('extracts filters and free text', () => {
    const parsed = parseQuery('status:open assignee:me priority:high login page');
    expect(parsed.filters).toEqual([
      { field: 'status', value: 'open', negated: false, raw: 'status:open' },
      { field: 'assignee', value: 'me', negated: false, raw: 'assignee:me' },
      { field: 'priority', value: 'high', negated: false, raw: 'priority:high' },
    ]);
    expect(parsed.text).toBe('login page');
  });

  it('supports quoted values with spaces', () => {
    const parsed = parseQuery('label:"bug fix" status:done');
    expect(parsed.filters).toHaveLength(2);
    expect(parsed.filters[0]).toMatchObject({ field: 'label', value: 'bug fix' });
  });

  it('supports negation', () => {
    const parsed = parseQuery('-status:done -assignee:none');
    expect(parsed.filters.every((filter) => filter.negated)).toBe(true);
  });

  it('treats unknown fields as free text instead of failing', () => {
    const parsed = parseQuery('foo:bar hello');
    expect(parsed.filters).toHaveLength(0);
    expect(parsed.terms).toEqual(['foo:bar', 'hello']);
  });

  it('does not let SQL-ish input become a filter', () => {
    const parsed = parseQuery("status:'; DROP TABLE tasks;--");
    expect(parsed.filters[0].value).toBe("';");
    expect(parsed.text).toBe('DROP TABLE tasks;--');
  });
});

describe('permissions matrix', () => {
  it('owner can do everything', () => {
    expect(can('OWNER', 'org:delete')).toBe(true);
    expect(can('OWNER', 'org:transfer')).toBe(true);
    expect(can('OWNER', 'webhook:manage')).toBe(true);
  });

  it('admin cannot delete org or transfer ownership', () => {
    expect(can('ADMIN', 'org:delete')).toBe(false);
    expect(can('ADMIN', 'org:transfer')).toBe(false);
    expect(can('ADMIN', 'member:update_role')).toBe(true);
    expect(can('ADMIN', 'webhook:manage')).toBe(true);
  });

  it('member can work with tasks, comments, sprints and labels but not admin actions', () => {
    expect(can('MEMBER', 'task:create')).toBe(true);
    expect(can('MEMBER', 'comment:create')).toBe(true);
    expect(can('MEMBER', 'sprint:manage')).toBe(true);
    expect(can('MEMBER', 'label:manage')).toBe(true);
    expect(can('MEMBER', 'status:manage')).toBe(false);
    expect(can('MEMBER', 'member:invite')).toBe(false);
    expect(can('MEMBER', 'project:create')).toBe(false);
  });

  it('viewer is read-only', () => {
    expect(can('VIEWER', 'org:read')).toBe(true);
    expect(can('VIEWER', 'task:create')).toBe(false);
    expect(can('VIEWER', 'comment:create')).toBe(false);
    expect(can('VIEWER', 'attachment:upload')).toBe(false);
    expect(permissionsFor('VIEWER').every((permission) => permission.endsWith(':read') || permission === 'apikey:manage')).toBe(true);
  });

  it('no role grants unknown permission', () => {
    expect(can(null, 'org:read')).toBe(false);
  });
});

describe('password policy', () => {
  it('rejects short, letterless, digitless and common passwords', () => {
    expect(passwordProblem('short1')).toMatch(/at least 10/);
    expect(passwordProblem('1234567890')).toMatch(/letter/);
    expect(passwordProblem('abcdefghij')).toMatch(/digit/);
    expect(passwordProblem('password123')).toMatch(/common/);
  });

  it('accepts a strong password and verifies the hash', async () => {
    expect(passwordProblem('Str0ngPassword!')).toBeNull();
    const hash = await hashPassword('Str0ngPassword!');
    expect(hash).not.toContain('Str0ngPassword!');
    expect(await verifyPassword('Str0ngPassword!', hash)).toBe(true);
    expect(await verifyPassword('wrong', hash)).toBe(false);
  });
});

describe('webhook SSRF guard', () => {
  it('detects private ranges', () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('10.1.2.3')).toBe(true);
    expect(isPrivateIp('172.16.5.4')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('169.254.169.254')).toBe(true);
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('93.184.216.34')).toBe(false);
  });

  it('blocks localhost and metadata endpoints when private hosts are not allowed', async () => {
    const previous = process.env.ALLOW_PRIVATE_WEBHOOKS;
    process.env.ALLOW_PRIVATE_WEBHOOKS = 'false';
    await expect(assertDeliverableUrl('http://127.0.0.1:3000/hook')).rejects.toThrow(/private/);
    await expect(assertDeliverableUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/private/);
    await expect(assertDeliverableUrl('http://localhost:8080/hook')).rejects.toThrow(/private/);
    await expect(assertDeliverableUrl('file:///etc/passwd')).rejects.toThrow(/http/);
    process.env.ALLOW_PRIVATE_WEBHOOKS = previous;
  });

  it('allows public https urls', async () => {
    const previous = process.env.ALLOW_PRIVATE_WEBHOOKS;
    process.env.ALLOW_PRIVATE_WEBHOOKS = 'false';
    await expect(assertDeliverableUrl('https://93.184.216.34/hook')).resolves.toBeInstanceOf(URL);
    process.env.ALLOW_PRIVATE_WEBHOOKS = previous;
  });
});
