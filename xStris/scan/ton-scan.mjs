
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const CONFIG = {
  API: 'https://toncenter.com/api/v2',
  DEPOSIT_LIMIT: 50,
  PAGE_SIZE: 10,
  REQUEST_DELAY: 1100
};

const rl = readline.createInterface({
  input: stdin,
  output: stdout
});

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function formatNano(nano) {
  const n = BigInt(nano || 0);
  const whole = n / 1000000000n;
  const fraction = (n % 1000000000n)
    .toString()
    .padStart(9, '0')
    .replace(/0+$/, '');

  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function extractMemo(msg) {
  if (!msg) return '';

  if (typeof msg.message === 'string' && msg.message.trim()) {
    return msg.message.trim();
  }

  if (typeof msg.msg_data?.text === 'string') {
    return msg.msg_data.text.trim();
  }

  if (typeof msg.msg_data?.body === 'string') {
    try {
      const buffer = Buffer.from(msg.msg_data.body, 'base64');

      // Plain text body: opcode 0x00000000
      if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0) {
        return buffer.slice(4).toString('utf8')
          .replace(/\0/g, '')
          .trim();
      }
    } catch {
      // Memo unavailable
    }
  }

  return '';
}

function validAddress(address) {
  return (
    /^(EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}$/i.test(address) ||
    /^-?\d+:[a-fA-F0-9]{64}$/.test(address)
  );
}

async function getTransactions(address, cursor = null) {
  const url = new URL(`${CONFIG.API}/getTransactions`);

  url.searchParams.set('address', address);
  url.searchParams.set('limit', String(CONFIG.PAGE_SIZE));
  url.searchParams.set('archival', 'true');

  if (cursor) {
    url.searchParams.set('lt', cursor.lt);
    url.searchParams.set('hash', cursor.hash);
  }

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(30000)
  });

  if (!response.ok) {
    throw new Error(`TON Center HTTP ${response.status}`);
  }

  const data = await response.json();

  if (!data.ok) {
    throw new Error(data.error || 'TON Center API request failed');
  }

  return data.result || [];
}

function parseDeposit(tx) {
  const msg = tx.in_msg;

  if (!msg) return null;

  const value = BigInt(msg.value || '0');

  // Only positive incoming TON transfers
  if (value <= 0n) return null;

  return {
    asset: 'TON',
    amount: formatNano(value),
    from: msg.source || 'Unknown',
    to: msg.destination || 'Unknown',
    memo: extractMemo(msg) || '(No memo)',
    timestamp: Number(tx.utime || 0),
    hash: tx.transaction_id?.hash || '',
    lt: tx.transaction_id?.lt || ''
  };
}

async function scanWallet(address) {
  const deposits = [];
  const seenTransactions = new Set();

  let cursor = null;
  let page = 0;

  console.log('\n[TON] Starting wallet scan...');
  console.log('[TON] Fetching transaction history...');

  while (deposits.length < CONFIG.DEPOSIT_LIMIT) {
    page++;

    console.log(
      `[TON] Page ${page} | Deposits found: ${deposits.length}/${CONFIG.DEPOSIT_LIMIT}`
    );

    const transactions = await getTransactions(address, cursor);

    if (!transactions.length) break;

    let oldestTransaction = null;

    for (const tx of transactions) {
      const txId = tx.transaction_id;

      if (!txId?.lt || !txId?.hash) continue;

      const uniqueId = `${txId.lt}:${txId.hash}`;

      if (!seenTransactions.has(uniqueId)) {
        seenTransactions.add(uniqueId);

        const deposit = parseDeposit(tx);

        if (deposit) {
          deposits.push(deposit);
        }
      }

      oldestTransaction = tx;
    }

    if (!oldestTransaction) break;

    const nextCursor = {
      lt: String(oldestTransaction.transaction_id.lt),
      hash: oldestTransaction.transaction_id.hash
    };

    if (
      cursor &&
      cursor.lt === nextCursor.lt &&
      cursor.hash === nextCursor.hash
    ) {
      break;
    }

    cursor = nextCursor;

    if (deposits.length >= CONFIG.DEPOSIT_LIMIT) break;

    if (transactions.length < CONFIG.PAGE_SIZE) break;

    await sleep(CONFIG.REQUEST_DELAY);
  }

  return deposits.slice(0, CONFIG.DEPOSIT_LIMIT);
}

function displayDeposits(deposits, address) {
  console.log('\n' + '='.repeat(75));
  console.log('             TON LATEST 50 DEPOSITS');
  console.log('='.repeat(75));

  console.log(`Wallet    : ${address}`);
  console.log(`Deposits  : ${deposits.length}`);
  console.log(`Asset     : TON`);

  if (!deposits.length) {
    console.log('\nNo incoming TON deposits found.');
    return;
  }

  deposits.forEach((tx, index) => {
    console.log('\n' + '-'.repeat(75));
    console.log(`DEPOSIT #${index + 1}`);
    console.log('-'.repeat(75));

    console.log(`Amount    : ${tx.amount} TON`);
    console.log(`From      : ${tx.from}`);
    console.log(`To        : ${tx.to}`);
    console.log(`Memo      : ${tx.memo}`);
    console.log(
      `Date      : ${
        tx.timestamp
          ? new Date(tx.timestamp * 1000).toLocaleString()
          : 'Unknown'
      }`
    );
    console.log(`LT        : ${tx.lt}`);
    console.log(`Hash      : ${tx.hash}`);
    console.log(
      `Explorer  : https://tonviewer.com/transaction/${tx.hash}`
    );
  });

  console.log('\n' + '='.repeat(75));
  console.log(`TOTAL DEPOSITS: ${deposits.length}`);
  console.log('='.repeat(75));
}

async function main() {
  try {
    console.log('========================================');
    console.log('          TON DEPOSIT SCANNER');
    console.log('========================================');
    console.log('Network  : TON Mainnet');
    console.log('API Key  : Not required');
    console.log('Target   : Latest 50 incoming TON deposits');

    const address = (
      await rl.question('\nEnter TON wallet address: ')
    ).trim();

    if (!validAddress(address)) {
      throw new Error('Invalid TON wallet address.');
    }

    const deposits = await scanWallet(address);

    displayDeposits(deposits, address);

  } catch (error) {
    console.error('\n[SCAN ERROR]', error.message);
  } finally {
    rl.close();
  }
}

main();
