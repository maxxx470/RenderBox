import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { getTierAmount, withFailureReason } from './order-helpers';

describe('getTierAmount', () => {
  it('is the plan price in XOF', () => {
    expect(getTierAmount('decouverte')).toBe(6000);
    expect(getTierAmount('standard')).toBe(15000);
    expect(getTierAmount('pro')).toBe(36000);
  });
});

describe('withFailureReason', () => {
  it('adds the reason and keeps every key already there', () => {
    expect(withFailureReason({ tier: 'pro' }, 'chariow:failed')).toEqual({
      tier: 'pro',
      failureReason: 'chariow:failed',
    });
  });

  it('starts from an empty object when the metadata is not one', () => {
    expect(withFailureReason(null, 'chariow:abandoned')).toEqual({
      failureReason: 'chariow:abandoned',
    });
    expect(withFailureReason(['x'], 'chariow:abandoned')).toEqual({
      failureReason: 'chariow:abandoned',
    });
  });
});
