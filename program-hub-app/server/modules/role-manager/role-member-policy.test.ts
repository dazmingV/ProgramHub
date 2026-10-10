import assert from 'node:assert/strict';
import test from 'node:test';

import { hasRoleMemberAfterRemoval } from './role-member-policy';

test('rejects removing the only direct administrator', () => {
  assert.equal(
    hasRoleMemberAfterRemoval(
      { userList: [{ userID: 'user-1' }] },
      { userList: [{ userID: 'user-1' }] },
    ),
    false,
  );
});

test('allows removing one administrator when another direct member remains', () => {
  assert.equal(
    hasRoleMemberAfterRemoval(
      { userList: [{ userID: 'user-1' }, { userID: 'user-2' }] },
      { userList: [{ userID: 'user-1' }] },
    ),
    true,
  );
});

test('keeps the role available through a department or group member', () => {
  assert.equal(
    hasRoleMemberAfterRemoval(
      { departmentList: [{ id: 'department-1' }], groupChatList: [{ chatID: 'chat-1' }] },
      { departmentList: [{ id: 'department-1' }] },
    ),
    true,
  );
});

test('treats application developers as members until explicitly removed', () => {
  const current = { presetGroup: { isContainsAdmin: true } };
  assert.equal(hasRoleMemberAfterRemoval(current, {}), true);
  assert.equal(hasRoleMemberAfterRemoval(current, { isContainsAdmin: true }), false);
});
