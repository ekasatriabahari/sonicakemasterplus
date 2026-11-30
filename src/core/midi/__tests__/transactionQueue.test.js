import {TransactionQueue} from '../transactionQueue';

describe('TransactionQueue', () => {
  test('serializes commands in FIFO order', async () => {
    const queue = new TransactionQueue();
    const order = [];
    const first = queue.run(async () => {
      order.push('first:start');
      await Promise.resolve();
      order.push('first:end');
    });
    const second = queue.run(async () => {
      order.push('second:start');
      order.push('second:end');
    });
    await Promise.all([first, second]);
    expect(order).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  test('continues after a failed command', async () => {
    const queue = new TransactionQueue();
    await expect(queue.run(async () => { throw new Error('device timeout'); })).rejects.toThrow('device timeout');
    await expect(queue.run(async () => 'next')).resolves.toBe('next');
  });
});
