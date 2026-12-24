import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeStaffUsersWithRegistry,
  doesUserNeedCloudPush,
} from './syncMetadataCodec.ts';

test('mergeStaffUsersWithRegistry preserves registry password when app_users row lacks password', () => {
  const tableUsers = [
    {
      id: 'usr-1',
      email: 'Owner@Example.com',
      fullName: 'Owner Updated',
      role: 'owner',
      pinCode: '1234',
      password: undefined,
      updatedAt: '2026-11-25T10:00:00.000Z',
    },
  ];
  const registryUsers = [
    {
      id: 'usr-1',
      email: 'owner@example.com',
      fullName: 'Owner Old',
      role: 'owner',
      pinCode: '1234',
      password: 'secret-password',
      updatedAt: '2026-11-25T09:00:00.000Z',
    },
  ];

  const merged = mergeStaffUsersWithRegistry(tableUsers, registryUsers);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].fullName, 'Owner Updated');
  assert.equal(merged[0].password, 'secret-password');
  assert.equal(merged[0].pinCode, '1234');
});

test('mergeStaffUsersWithRegistry respects newer registry fields and keeps registry-only users', () => {
  const tableUsers = [
    {
      id: 'usr-1',
      email: 'staff1@example.com',
      fullName: 'Old Name',
      role: 'cashier',
      pinCode: '1111',
      password: undefined,
      updatedAt: '2026-11-25T08:00:00.000Z',
    },
  ];
  const registryUsers = [
    {
      id: 'usr-1-alt',
      email: 'staff1@example.com',
      fullName: 'New Name',
      role: 'manager',
      pinCode: '2222',
      password: 'pw-one',
      updatedAt: '2026-11-25T10:00:00.000Z',
    },
    {
      id: 'usr-2',
      email: 'staff2@example.com',
      fullName: 'Registry Only',
      role: 'cashier',
      pinCode: '3333',
      password: 'pw-two',
      updatedAt: '2026-11-25T10:00:00.000Z',
    },
  ];

  const merged = mergeStaffUsersWithRegistry(tableUsers, registryUsers);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].fullName, 'New Name');
  assert.equal(merged[0].role, 'manager');
  assert.equal(merged[0].pinCode, '2222');
  assert.equal(merged[0].password, 'pw-one');
  assert.equal(merged[1].id, 'usr-2');
  assert.equal(merged[1].password, 'pw-two');
});

test('mergeStaffUsersWithRegistry treats empty string password as missing', () => {
  const merged = mergeStaffUsersWithRegistry(
    [{ id: 'u1', email: 'a@b.com', password: '', updatedAt: '2026-11-25T10:00:00Z' }],
    [{ id: 'u1', email: 'a@b.com', password: 'saved-pw', updatedAt: '2026-11-25T10:00:00Z' }]
  );
  assert.equal(merged[0].password, 'saved-pw');
});

test('doesUserNeedCloudPush detects missing password even with identical updatedAt', () => {
  const sameTs = '2026-11-25T09:42:36.322+00:00';
  const localUser = { id: 'u1', email: 'a@b.com', pinCode: '1234', password: 'pw-123', updatedAt: sameTs };
  const remoteNoPw = { id: 'u1', email: 'a@b.com', pinCode: '1234', password: undefined, updatedAt: sameTs };
  const remoteSame = { id: 'u1', email: 'a@b.com', pinCode: '1234', password: 'pw-123', updatedAt: sameTs };

  assert.equal(doesUserNeedCloudPush(localUser, null), true);
  assert.equal(doesUserNeedCloudPush(localUser, remoteNoPw), true);
  assert.equal(doesUserNeedCloudPush(localUser, remoteSame), false);
});

test('doesUserNeedCloudPush returns false when local lacks password and remote has one, true on pin/ts diff', () => {
  const sameTs = '2026-11-25T09:42:36.322Z';
  const localNoPw = { id: 'u1', email: 'a@b.com', pinCode: '1234', password: undefined, updatedAt: sameTs };
  const remoteWithPw = { id: 'u1', email: 'a@b.com', pinCode: '1234', password: 'pw-123', updatedAt: sameTs };
  const remoteDiffPin = { id: 'u1', email: 'a@b.com', pinCode: '9999', password: 'pw-123', updatedAt: sameTs };
  const localNewer = { id: 'u1', email: 'a@b.com', pinCode: '1234', password: undefined, updatedAt: '2026-11-25T10:00:00.000Z' };

  assert.equal(doesUserNeedCloudPush(localNoPw, remoteWithPw), false);
  assert.equal(doesUserNeedCloudPush(localNoPw, remoteDiffPin), true);
  assert.equal(doesUserNeedCloudPush(localNewer, remoteWithPw), true);
});
