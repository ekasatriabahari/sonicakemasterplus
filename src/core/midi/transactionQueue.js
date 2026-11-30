// Pocket Master replies do not carry a unique transaction id. Serialize all
// ACK-dependent writes so one command cannot consume another command's ACK.
export class TransactionQueue {
  constructor() {
    this.tail = Promise.resolve();
    this.closed = false;
  }

  run(task) {
    if (this.closed) return Promise.reject(new Error('Transaction queue is closed'));
    const result = this.tail.then(() => {
      if (this.closed) throw new Error('Transaction queue is closed');
      return task();
    });
    this.tail = result.catch(() => undefined);
    return result;
  }

  close() {
    this.closed = true;
  }

  reopen() {
    this.closed = false;
    this.tail = Promise.resolve();
  }
}

export function waitForMessage(inbound, send, selector, timeoutMs = 800) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let subscription;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (subscription) subscription.remove();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    subscription = inbound.addListener(message => {
      const selected = selector(message);
      if (selected !== undefined && selected !== null) finish(selected);
    });
    Promise.resolve().then(send).catch(error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (subscription) subscription.remove();
      reject(error);
    });
  });
}

export async function sendAndWaitForAck(queue, inbound, send, timeoutMs = 800) {
  return queue.run(async () => {
    const message = await waitForMessage(inbound, send, item => item.type === 'ACK' ? item : null, timeoutMs);
    return Boolean(message);
  });
}
