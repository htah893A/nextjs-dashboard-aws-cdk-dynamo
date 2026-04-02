/** Single-table key helpers for DynamoDB access patterns. */

export const ENTITY = {
  INVOICE: 'INVOICE',
  INVOICE_REF: 'INVOICE_REF',
  CUSTOMER: 'CUSTOMER',
  USER: 'USER',
  REVENUE: 'REVENUE',
  STATS: 'STATS',
} as const;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const keys = {
  customer: {
    profile: (id: string) => ({ PK: `CUSTOMER#${id}`, SK: 'PROFILE' }),
    invoice: (customerId: string, date: string, invoiceId: string) => ({
      PK: `CUSTOMER#${customerId}`,
      SK: `INVOICE#${date}#${invoiceId}`,
    }),
  },
  invoice: {
    metadata: (id: string) => ({ PK: `INVOICE#${id}`, SK: 'METADATA' }),
  },
  user: {
    profile: (id: string) => ({ PK: `USER#${id}`, SK: 'PROFILE' }),
  },
  revenue: {
    month: (month: string) => ({ PK: 'REVENUE', SK: `MONTH#${month}` }),
  },
  stats: { PK: 'STATS', SK: 'GLOBAL' },
};

export const gsiKeys = {
  latestInvoices: (date: string, invoiceId: string) => ({
    GSI2PK: 'INVOICE',
    GSI2SK: `${date}#${invoiceId}`,
  }),
  byStatus: (status: string, date: string, invoiceId: string) => ({
    GSI1PK: `STATUS#${status}`,
    GSI1SK: `${date}#${invoiceId}`,
  }),
  email: (email: string, entity: 'USER' | 'CUSTOMER', id: string) => ({
    GSI3PK: `EMAIL#${normalizeEmail(email)}`,
    GSI3SK: `${entity}#${id}`,
  }),
};
