import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { appError, createTestDb } from './helpers/db';

const IT = 'david.okafor@acme.com';
const ALEX = 'alex.chen@acme.com';
const PRIYA = 'priya.sharma@acme.com';
const MARCUS = 'marcus.johnson@acme.com';

let cleanup: () => Promise<void>;
let dev: typeof import('../../src/lib/services/devices');
before(async () => {
  cleanup = await createTestDb();
  dev = await import('../../src/lib/services/devices');
  for (const [deviceType, count] of [['laptop', 2], ['monitor', 4], ['thinclient', 1]] as const) {
    for (let i = 1; i <= count; i++) await dev.registerAsset({ deviceType, serialNumber: `${deviceType}-${i}` });
  }
});
after(() => cleanup());

const open = (employeeEmail: string, ...items: [string, number][]) =>
  dev.createTicket({ employeeEmail, items: items.map(([deviceType, quantity]) => ({ deviceType, quantity })), actor: IT });
const by = { actor: IT };

test('normalizeDeviceType accepts aliases', () => {
  assert.deepEqual(['Case PC', 'thin-client', 'Notebook', 'screen'].map(dev.normalizeDeviceType), ['case_pc', 'thinclient', 'laptop', 'monitor']);
  assert.throws(() => dev.normalizeDeviceType('phone'), appError(400, /Invalid device type/));
});

test('serial numbers are unique regardless of case', () =>
  assert.rejects(dev.registerAsset({ deviceType: 'laptop', serialNumber: 'LAPTOP-1' }), appError(409, /already exists/)));

describe('provisioning workflow', () => {
  test('runs created → closed, moving the asset with it, and refuses skipped steps', async () => {
    const { ticketNo } = await open(ALEX, ['laptop', 1]);
    await assert.rejects(dev.approveTicket(ticketNo, by), appError(409, /must pass the check/));
    assert.equal((await dev.checkTicket(ticketNo, by)).status, 'checked');
    await assert.rejects(dev.assignAssets(ticketNo, by), appError(409, /must be approved/));
    assert.equal((await dev.approveTicket(ticketNo, by)).status, 'approved');
    assert.equal((await dev.assignAssets(ticketNo, { ...by, assetCodes: ['ACME-LT-0001'] })).status, 'assigned');
    assert.equal((await dev.getAsset('ACME-LT-0001')).status, 'reserved');
    assert.equal((await dev.provisionTicket(ticketNo, by)).status, 'provisioned');
    const asset = await dev.getAsset('ACME-LT-0001');
    assert.deepEqual([asset.status, asset.holderEmail], ['assigned', ALEX]);
    assert.equal((await dev.closeTicket(ticketNo, by)).status, 'closed');
    await assert.rejects(dev.cancelTicket(ticketNo, by), appError(409, /already closed/));
  });

  test('refuses a second laptop over quota', async () => {
    const { ticketNo } = await open(ALEX, ['laptop', 1]);
    await assert.rejects(dev.checkTicket(ticketNo, by), appError(409, /Check failed/));
    assert.equal((await dev.getTicket(ticketNo)).status, 'created');
    await dev.cancelTicket(ticketNo, by);
  });

  test('a ThinClient raises the monitor limit from 2 to 3, and cancelling restores stock', async () => {
    const without = await open(PRIYA, ['monitor', 3]);
    await assert.rejects(dev.checkTicket(without.ticketNo, by), appError(409, /Check failed/));
    await dev.cancelTicket(without.ticketNo, by);

    const { ticketNo } = await open(PRIYA, ['monitor', 3], ['thinclient', 1]);
    await dev.checkTicket(ticketNo, by);
    await dev.approveTicket(ticketNo, by);
    await dev.assignAssets(ticketNo, by);
    const inStock = async () => (await dev.listAssets({ status: 'in_stock', deviceType: 'monitor' })).length;
    assert.equal(await inStock(), 1);

    // Only one monitor is left, so another employee's request for two fails on stock, not quota.
    const other = await open(MARCUS, ['monitor', 2]);
    await assert.rejects(dev.checkTicket(other.ticketNo, by), appError(409, /stock/i));

    await dev.cancelTicket(ticketNo, by);
    assert.equal(await inStock(), 4);
    assert.deepEqual((await dev.employeeProfile(PRIYA)).quota.monitorLimit, 2);
  });
});
