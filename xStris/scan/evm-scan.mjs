
import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { nodeRealRpc, getNodeRealConfig } from './nodereal.mjs';

const CONFIG = {
  limit: 5,
  blockRange: 100000,
  maxScanBlocks: Number(process.env.SCAN_MAX_BLOCKS || 10000000),
  maxCount: 1000,
  categories: ['external', '20']
};

const rl = readline.createInterface({ input: stdin, output: stdout });

function toNumber(value) {
  if (value === undefined || value === null) return 0;
  return Number(BigInt(value));
}

function validAddress(address) {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

function formatAmount(raw, decimals) {
  const value = BigInt(raw);
  const divisor = 10n ** BigInt(decimals);
  const whole = value / divisor;
  const fraction = (value % divisor).toString()
    .padStart(decimals, '0')
    .replace(/0+$/, '');

  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

function normalize(tx, address) {
  if (!tx.from || !tx.to || !tx.hash) return null;

  if (tx.to.toLowerCase() !== address.toLowerCase()) {
    return null;
  }

  if (
    tx.receiptsStatus !== undefined &&
    toNumber(tx.receiptsStatus) !== 1
  ) {
    return null;
  }

  const raw = BigInt(tx.value || '0x0');
  if (raw <= 0n) return null;

  const decimals = tx.decimal == null
    ? (tx.category === 'external' ? 18 : null)
    : toNumber(tx.decimal);

  if (decimals !== null &&
      (!Number.isInteger(decimals) || decimals < 0 || decimals > 255)) {
    return null;
  }

  return {
    asset: tx.asset || 'Unknown',
    amount: decimals === null
      ? `${raw.toString()} (raw units)`
      : formatAmount(raw, decimals),
    from: tx.from,
    to: tx.to,
    block: toNumber(tx.blockNum),
    timestamp: toNumber(tx.blockTimestamp ?? tx.blockTimeStamp),
    hash: tx.hash,
    category: tx.category,
    contract: tx.contractAddress || 'Native',
    decimals
  };
}

async function fetchTransfers(address, fromBlock, toBlock) {
  const params = {
    category: CONFIG.categories,
    toAddress: address,
    fromBlock: `0x${fromBlock.toString(16)}`,
    toBlock: `0x${toBlock.toString(16)}`,
    order: 'desc',
    excludeZeroValue: true,
    maxCount: `0x${CONFIG.maxCount.toString(16)}`
  };

  const transfers = [];
  let pageKey = null;

  do {
    if (pageKey) {
      params.pageKey = pageKey;
    } else {
      delete params.pageKey;
    }

    const response = await nodeRealRpc(
      'nr_getAssetTransfers',
      [params]
    );

    const result = response?.result;

    if (!result || !Array.isArray(result.transfers)) {
      throw new Error(
        `Unexpected NodeReal response: ${JSON.stringify(response).slice(0, 1000)}`
      );
    }

    transfers.push(...result.transfers);

    pageKey = result.pageKey || result.PageKey || null;

  } while (pageKey);

  return transfers;
}

async function scan(address) {
  const latestResponse = await nodeRealRpc('eth_blockNumber', []);
  const latestBlock = toNumber(latestResponse.result);

  const minimumBlock = Math.max(
    0,
    latestBlock - CONFIG.maxScanBlocks + 1
  );

  console.log('\nLatest block:', latestBlock);
  console.log('Oldest block:', minimumBlock);
  console.log('Scanning historical deposits...\n');

  const deposits = new Map();
  let currentBlock = latestBlock;
  let requests = 0;

  while (
    currentBlock >= minimumBlock &&
    deposits.size < CONFIG.limit
  ) {
    const fromBlock = Math.max(
      minimumBlock,
      currentBlock - CONFIG.blockRange + 1
    );

    requests++;

    console.log(
      `[${requests}] Scanning blocks ${fromBlock} -> ${currentBlock}`
    );

    const transfers = await fetchTransfers(
      address,
      fromBlock,
      currentBlock
    );

    for (const tx of transfers) {
      const deposit = normalize(tx, address);
      if (!deposit) continue;

      const id = [
        deposit.hash,
        deposit.contract,
        tx.logIndex ?? tx.value
      ].join(':');

      if (!deposits.has(id)) {
        deposits.set(id, deposit);
      }
    }

    console.log(
      `    Transfers: ${transfers.length} | Deposits: ${deposits.size}`
    );

    currentBlock = fromBlock - 1;
  }

  return [...deposits.values()]
    .sort((a, b) => b.block - a.block)
    .slice(0, CONFIG.limit);
}

function display(deposits) {
  console.log('\n========================================');
  console.log('          LATEST 5 DEPOSITS');
  console.log('========================================');

  if (!deposits.length) {
    console.log('\nNo deposits found in the scanned block range.');
    return;
  }

  deposits.forEach((tx, i) => {
    console.log(`\nDEPOSIT #${i + 1}`);
    console.log('----------------------------------------');
    console.log(`Asset    : ${tx.asset}`);
    console.log(`Amount   : ${tx.amount}`);
    console.log(`From     : ${tx.from}`);
    console.log(`To       : ${tx.to}`);
    console.log(`Block    : ${tx.block}`);
    console.log(`Type     : ${tx.category}`);
    console.log(`Contract : ${tx.contract}`);
    console.log(`Date     : ${
      tx.timestamp
        ? new Date(tx.timestamp * 1000).toISOString()
        : 'Unknown'
    }`);
    console.log(`TX Hash  : ${tx.hash}`);
    console.log(`Explorer : https://bscscan.com/tx/${tx.hash}`);
  });

  console.log('\n========================================');
  console.log(`Total deposits: ${deposits.length}`);
}

async function main() {
  try {
    const config = getNodeRealConfig();

    if (config.chain !== 'BNB' || config.network !== 'mainnet') {
      throw new Error('This scanner supports BNB mainnet only.');
    }

    console.log('========================================');
    console.log('       NODEREAL DEPOSIT SCANNER');
    console.log('========================================');
    console.log(`Chain       : ${config.chain}`);
    console.log(`Network     : ${config.network}`);
    console.log(`Active APIs : ${config.activeApis}`);
    console.log(`History     : ${CONFIG.maxScanBlocks} blocks`);

    const address = (
      await rl.question('\nEnter wallet address: ')
    ).trim();

    if (!validAddress(address)) {
      throw new Error('Invalid wallet address.');
    }

    const deposits = await scan(address);
    display(deposits);

  } catch (error) {
    console.error('\n[SCAN ERROR]', error.message);
  } finally {
    rl.close();
  }
}

main();
