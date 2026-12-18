
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const CONFIG = {
  RPC: 'https://api.mainnet.solana.com',
  DEPOSIT_LIMIT: 50,
  SIGNATURE_PAGE_SIZE: 1000,
  REQUEST_DELAY: 250
};

const rl = readline.createInterface({
  input: stdin,
  output: stdout
});

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function formatSOL(lamports) {
  const value = BigInt(lamports || 0);
  const whole = value / 1000000000n;
  const fraction = (value % 1000000000n)
    .toString()
    .padStart(9, '0')
    .replace(/0+$/, '');

  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function isValidAddress(address) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
}

let requestId = 0;

async function rpc(method, params) {
  const response = await fetch(CONFIG.RPC, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++requestId,
      method,
      params
    }),
    signal: AbortSignal.timeout(30000)
  });

  if (!response.ok) {
    throw new Error(`RPC HTTP ${response.status}`);
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(
      `${method}: ${data.error.message || JSON.stringify(data.error)}`
    );
  }

  return data.result;
}

function getAccountKeys(tx) {
  return (tx?.transaction?.message?.accountKeys || []).map(key =>
    typeof key === 'string' ? key : key.pubkey
  );
}

function getAllInstructions(tx) {
  const result = [];
  const instructions = tx?.transaction?.message?.instructions || [];

  result.push(...instructions);

  for (const group of tx?.meta?.innerInstructions || []) {
    result.push(...(group.instructions || []));
  }

  return result;
}

function extractMemo(tx, signatureInfo) {
  if (signatureInfo?.memo) {
    return String(signatureInfo.memo);
  }

  for (const instruction of getAllInstructions(tx)) {
    if (
      instruction.program === 'spl-memo' ||
      instruction.programId ===
        'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
    ) {
      if (typeof instruction.parsed === 'string') {
        return instruction.parsed;
      }

      if (typeof instruction.parsed?.info === 'string') {
        return instruction.parsed.info;
      }

      if (typeof instruction.parsed?.info?.memo === 'string') {
        return instruction.parsed.info.memo;
      }

      if (typeof instruction.data === 'string') {
        try {
          return Buffer.from(instruction.data, 'base64').toString('utf8');
        } catch {
          // Memo unavailable
        }
      }
    }
  }

  return '';
}

function findIncomingTransfers(tx, wallet) {
  const transfers = [];

  for (const instruction of getAllInstructions(tx)) {
    if (
      instruction.program !== 'system' ||
      instruction.parsed?.type !== 'transfer'
    ) {
      continue;
    }

    const info = instruction.parsed.info;

    if (info?.destination === wallet && info?.lamports) {
      transfers.push({
        from: info.source || 'Unknown',
        amount: BigInt(info.lamports)
      });
    }
  }

  return transfers;
}

function parseDeposit(tx, signatureInfo, wallet) {
  if (!tx?.meta || tx.meta.err !== null) {
    return null;
  }

  const keys = getAccountKeys(tx);
  const walletIndex = keys.indexOf(wallet);

  if (walletIndex === -1) {
    return null;
  }

  const pre = BigInt(tx.meta.preBalances?.[walletIndex] ?? 0);
  const post = BigInt(tx.meta.postBalances?.[walletIndex] ?? 0);

  // Only positive wallet balance changes
  const difference = post - pre;

  if (difference <= 0n) {
    return null;
  }

  const transfers = findIncomingTransfers(tx, wallet);

  const transferAmount = transfers.reduce(
    (sum, transfer) => sum + transfer.amount,
    0n
  );

  return {
    asset: 'SOL',
    amount: formatSOL(transferAmount > 0n ? transferAmount : difference),
    from: transfers.length
      ? [...new Set(transfers.map(t => t.from))].join(', ')
      : 'Unknown / Program credit',
    to: wallet,
    memo: extractMemo(tx, signatureInfo) || '(No memo)',
    timestamp: tx.blockTime || signatureInfo.blockTime || 0,
    slot: tx.slot,
    signature: signatureInfo.signature,
    balanceChange: formatSOL(difference)
  };
}

async function scanWallet(wallet) {
  const deposits = [];
  const processed = new Set();

  let before = undefined;
  let page = 0;
  let totalTransactions = 0;

  console.log('\n[SOL] Connecting to Solana Mainnet...');

  await rpc('getSlot', [{ commitment: 'finalized' }]);

  console.log('[SOL] Connected successfully.');
  console.log('[SOL] Searching wallet history...\n');

  while (deposits.length < CONFIG.DEPOSIT_LIMIT) {
    page++;

    const options = {
      commitment: 'finalized',
      limit: CONFIG.SIGNATURE_PAGE_SIZE
    };

    if (before) {
      options.before = before;
    }

    const signatures = await rpc(
      'getSignaturesForAddress',
      [wallet, options]
    );

    if (!signatures.length) {
      break;
    }

    console.log(
      `[SOL] Page ${page} | Checked ${totalTransactions} | Deposits ${deposits.length}/50`
    );

    for (const item of signatures) {
      totalTransactions++;

      if (item.err || processed.has(item.signature)) {
        continue;
      }

      processed.add(item.signature);

      try {
        const tx = await rpc('getTransaction', [
          item.signature,
          {
            encoding: 'jsonParsed',
            commitment: 'finalized',
            maxSupportedTransactionVersion: 0
          }
        ]);

        if (tx) {
          const deposit = parseDeposit(tx, item, wallet);

          if (deposit) {
            deposits.push(deposit);

            console.log(
              `[SOL] Deposit ${deposits.length}/50: ${deposit.amount} SOL`
            );
          }
        }
      } catch (error) {
        console.log(
          `[SOL] Skipped ${item.signature.slice(0, 12)}... : ${error.message}`
        );
      }

      if (deposits.length >= CONFIG.DEPOSIT_LIMIT) {
        break;
      }

      await sleep(CONFIG.REQUEST_DELAY);
    }

    before = signatures[signatures.length - 1].signature;

    if (signatures.length < CONFIG.SIGNATURE_PAGE_SIZE) {
      break;
    }
  }

  return {
    deposits: deposits.slice(0, CONFIG.DEPOSIT_LIMIT),
    totalTransactions
  };
}

function displayResults(wallet, result) {
  const deposits = result.deposits;

  console.log('\n' + '='.repeat(75));
  console.log('               SOLANA LATEST 50 DEPOSITS');
  console.log('='.repeat(75));

  console.log(`Wallet       : ${wallet}`);
  console.log(`Network      : Solana Mainnet`);
  console.log(`Transactions : ${result.totalTransactions}`);
  console.log(`Deposits     : ${deposits.length}`);

  if (!deposits.length) {
    console.log('\nNo incoming SOL deposits found.');
    return;
  }

  deposits.forEach((tx, index) => {
    console.log('\n' + '-'.repeat(75));
    console.log(`DEPOSIT #${index + 1}`);
    console.log('-'.repeat(75));

    console.log(`Asset     : ${tx.asset}`);
    console.log(`Amount    : ${tx.amount} SOL`);
    console.log(`From      : ${tx.from}`);
    console.log(`To        : ${tx.to}`);
    console.log(`Memo      : ${tx.memo}`);

    console.log(
      `Timestamp : ${
        tx.timestamp
          ? new Date(tx.timestamp * 1000).toLocaleString()
          : 'Unknown'
      }`
    );

    console.log(`Slot      : ${tx.slot}`);
    console.log(`Signature : ${tx.signature}`);
    console.log(`Balance Δ : ${tx.balanceChange} SOL`);
    console.log(
      `Explorer  : https://solscan.io/tx/${tx.signature}`
    );
  });

  console.log('\n' + '='.repeat(75));
  console.log(`TOTAL DEPOSITS: ${deposits.length}`);
  console.log('='.repeat(75));
}

async function main() {
  try {
    console.log('========================================');
    console.log('          SOLANA DEPOSIT SCANNER');
    console.log('========================================');
    console.log('Network  : Solana Mainnet');
    console.log('API Key  : Not required');
    console.log('Target   : Latest 50 incoming SOL deposits');

    const wallet = (
      await rl.question('\nEnter Solana wallet address: ')
    ).trim();

    if (!isValidAddress(wallet)) {
      throw new Error('Invalid Solana wallet address.');
    }

    const result = await scanWallet(wallet);

    displayResults(wallet, result);

  } catch (error) {
    console.error('\n[SOL SCAN ERROR]', error.message);
  } finally {
    rl.close();
  }
}

main(); //ye sol ka scan kar deta hai par rate limit aata hai, isliye slow slow scan karo, aur fail hone par retray kar, aur latest sirf 5 deposit scan ho.
