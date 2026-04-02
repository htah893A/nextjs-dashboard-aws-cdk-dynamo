import type { Handler } from 'aws-lambda';
import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { exception, Logger, getDocumentClient, TABLE_NAME } from '@dashboard-app/core';
import { ENTITY, gsiKeys, keys } from '@dashboard-app/types/dynamo';
import * as bcrypt from 'bcryptjs';

const logger = new Logger('SeedHandler');

if (!process.env.TABLE_NAME) {
  throw new exception.MissingEnvironmentVariable('TABLE_NAME');
}

const users = [
  {
    id: '410544b2-4001-4271-9855-fec4b6a6442a',
    name: 'User',
    email: 'user@nextmail.com',
    password: '123456',
  },
];

const customers = [
  {
    id: 'd6e15727-9fe1-4961-8c5b-ea44a9bd81aa',
    name: 'Evil Rabbit',
    email: 'evil@rabbit.com',
    image_url: '/customers/evil-rabbit.png',
  },
  {
    id: '3958dc9e-712f-4377-85e9-fec4b6a6442a',
    name: 'Delba de Oliveira',
    email: 'delba@oliveira.com',
    image_url: '/customers/delba-de-oliveira.png',
  },
  {
    id: '3958dc9e-742f-4377-85e9-fec4b6a6442a',
    name: 'Lee Robinson',
    email: 'lee@robinson.com',
    image_url: '/customers/lee-robinson.png',
  },
  {
    id: '76d65c26-f784-44a2-ac19-586678f7c2f2',
    name: 'Michael Novotny',
    email: 'michael@novotny.com',
    image_url: '/customers/michael-novotny.png',
  },
  {
    id: 'CC27C14A-0ACF-4F4A-A6C9-D45682C144B9',
    name: 'Amy Burns',
    email: 'amy@burns.com',
    image_url: '/customers/amy-burns.png',
  },
  {
    id: '13D07535-C59E-4157-A011-F8D2EF4E0CBB',
    name: 'Balazs Orban',
    email: 'balazs@orban.com',
    image_url: '/customers/balazs-orban.png',
  },
];

const invoiceIds = [
  'a1000000-0000-4000-8000-000000000001',
  'a1000000-0000-4000-8000-000000000002',
  'a1000000-0000-4000-8000-000000000003',
  'a1000000-0000-4000-8000-000000000004',
  'a1000000-0000-4000-8000-000000000005',
  'a1000000-0000-4000-8000-000000000006',
  'a1000000-0000-4000-8000-000000000007',
  'a1000000-0000-4000-8000-000000000008',
  'a1000000-0000-4000-8000-000000000009',
  'a1000000-0000-4000-8000-00000000000a',
  'a1000000-0000-4000-8000-00000000000b',
  'a1000000-0000-4000-8000-00000000000c',
  'a1000000-0000-4000-8000-00000000000d',
];

const invoices = [
  { customer_id: customers[0].id, amount: 15795, status: 'pending', date: '2022-12-06' },
  { customer_id: customers[1].id, amount: 20348, status: 'pending', date: '2022-11-14' },
  { customer_id: customers[4].id, amount: 3040, status: 'paid', date: '2022-10-29' },
  { customer_id: customers[3].id, amount: 44800, status: 'paid', date: '2023-09-10' },
  { customer_id: customers[5].id, amount: 34577, status: 'pending', date: '2023-08-05' },
  { customer_id: customers[2].id, amount: 54246, status: 'pending', date: '2023-07-16' },
  { customer_id: customers[0].id, amount: 666, status: 'pending', date: '2023-06-27' },
  { customer_id: customers[3].id, amount: 32545, status: 'paid', date: '2023-06-09' },
  { customer_id: customers[4].id, amount: 1250, status: 'paid', date: '2023-06-17' },
  { customer_id: customers[5].id, amount: 8546, status: 'paid', date: '2023-06-07' },
  { customer_id: customers[1].id, amount: 500, status: 'paid', date: '2023-08-19' },
  { customer_id: customers[5].id, amount: 8945, status: 'paid', date: '2023-06-03' },
  { customer_id: customers[2].id, amount: 1000, status: 'paid', date: '2022-06-05' },
];

const revenue = [
  { month: 'Jan', revenue: 2000 },
  { month: 'Feb', revenue: 1800 },
  { month: 'Mar', revenue: 2200 },
  { month: 'Apr', revenue: 2500 },
  { month: 'May', revenue: 2300 },
  { month: 'Jun', revenue: 3200 },
  { month: 'Jul', revenue: 3500 },
  { month: 'Aug', revenue: 3700 },
  { month: 'Sep', revenue: 2500 },
  { month: 'Oct', revenue: 2800 },
  { month: 'Nov', revenue: 3000 },
  { month: 'Dec', revenue: 4800 },
];

function customerById(id: string) {
  const c = customers.find((x) => x.id === id);
  if (!c) throw new Error(`Missing customer ${id}`);
  return c;
}

async function batchPutItems(items: Record<string, unknown>[]) {
  const db = getDocumentClient();
  const table = TABLE_NAME;
  const chunkSize = 25;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    await db.send(
      new BatchWriteCommand({
        RequestItems: {
          [table]: chunk.map((Item) => ({ PutRequest: { Item } })),
        },
      }),
    );
  }
}

export const handler: Handler = async () => {
  logger.info('Starting DynamoDB seed');

  let paidAmount = 0;
  let pendingAmount = 0;
  for (let i = 0; i < invoices.length; i++) {
    const inv = invoices[i];
    if (inv.status === 'paid') paidAmount += inv.amount;
    else pendingAmount += inv.amount;
  }

  const statsItem = {
    ...keys.stats,
    entityType: ENTITY.STATS,
    totalInvoices: invoices.length,
    totalCustomers: customers.length,
    paidAmount,
    pendingAmount,
  };

  const userItems: Record<string, unknown>[] = [];
  for (const u of users) {
    const hashedPassword = await bcrypt.hash(u.password, 10);
    userItems.push({
      ...keys.user.profile(u.id),
      ...gsiKeys.email(u.email, 'USER', u.id),
      id: u.id,
      name: u.name,
      email: u.email,
      password: hashedPassword,
      entityType: ENTITY.USER,
    });
  }

  const customerItems: Record<string, unknown>[] = [];
  for (const c of customers) {
    customerItems.push({
      ...keys.customer.profile(c.id),
      ...gsiKeys.email(c.email, 'CUSTOMER', c.id),
      id: c.id,
      name: c.name,
      email: c.email,
      image_url: c.image_url,
      entityType: ENTITY.CUSTOMER,
    });
  }

  const revenueItems = revenue.map((r) => ({
    ...keys.revenue.month(r.month),
    month: r.month,
    revenue: r.revenue,
    entityType: ENTITY.REVENUE,
  }));

  const invoiceItems: Record<string, unknown>[] = [];
  for (let i = 0; i < invoices.length; i++) {
    const inv = invoices[i];
    const id = invoiceIds[i];
    const cust = customerById(inv.customer_id);
    const status = inv.status as 'paid' | 'pending';
    invoiceItems.push(
      {
        ...keys.invoice.metadata(id),
        ...gsiKeys.latestInvoices(inv.date, id),
        ...gsiKeys.byStatus(status, inv.date, id),
        id,
        customer_id: inv.customer_id,
        date: inv.date,
        amount: inv.amount,
        status: inv.status,
        entityType: ENTITY.INVOICE,
        customerName: cust.name,
        customerEmail: cust.email,
        image_url: cust.image_url,
      },
      {
        ...keys.customer.invoice(inv.customer_id, inv.date, id),
        invoiceId: id,
        customerId: inv.customer_id,
        amount: inv.amount,
        status: inv.status,
        date: inv.date,
        entityType: ENTITY.INVOICE_REF,
      },
    );
  }

  const allItems = [statsItem, ...userItems, ...customerItems, ...revenueItems, ...invoiceItems];
  await batchPutItems(allItems);

  logger.info('DynamoDB seeded successfully');
  return { statusCode: 200, body: 'Database seeded successfully' };
};
